import { Router, Response } from 'express';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import { getPool } from './db.js';
import { sendPushToUser } from './push.js';
import { createInboxNotification } from './notifications.js';
import { getJakartaDateTime } from './attendanceAutoCheckout.js';
import { getAttendanceAccess } from './attendanceAccess.js';
import { getCompletedBatchLock } from './attendanceLock.js';
import { authenticateToken, AuthenticatedRequest } from './auth.js';
import { canonicalKejuruanCode } from './kejuruanCodes.js';
import { WORK_DAYS, mergeSpecialDaysWithNationalHolidays } from '../src/utils/dateUtils.js';
import { distanceInMeters } from '../src/utils/geoUtils.js';
import {
  computeLatePenalty,
  computeAbsentPenalty,
  isLateCheckIn,
  ABSENT_PENALTY_START_DATE,
  normalizeLatePointPenaltyPerMinute,
  normalizeAbsentPointPenaltyPerDay,
  todayWib,
  DEFAULT_LATE_POINT_PENALTY_PER_MINUTE,
  LatePenaltySettings,
} from './latePenalty.js';

export const appDataRouter = Router();

const dateValue = (value?: string) => value ? String(value).slice(0, 10) : null;
const dateTimeValue = (value?: string) => value ? String(value).replace('T', ' ').replace(/Z$/, '').slice(0, 19) : null;
const dateText = (value: any) => value instanceof Date ? value.toISOString().slice(0, 10) : value ? String(value).slice(0, 10) : '';
const dateTimeText = (value: any) => value instanceof Date ? value.toISOString() : value ? String(value).replace(' ', 'T') : undefined;
const normalizeSpecialDays = (value: unknown) => {
  const base = Array.isArray(value) ? value : [];
  return mergeSpecialDaysWithNationalHolidays(base as any) as Array<{ date: string; type: 'libur' | 'cuti-bersama' | 'tanpa-kegiatan'; name: string }>;
};
const parseSpecialDaysSetting = (value: unknown) => {
  if (typeof value === 'string') {
    try { return normalizeSpecialDays(JSON.parse(value)); } catch { return normalizeSpecialDays([]); }
  }
  return normalizeSpecialDays(value);
};
const ALL_WORK_MODES = ['WFO', 'WFH', 'WFA'] as const;
type WorkMode = typeof ALL_WORK_MODES[number];
const normalizeEnabledWorkModes = (value: unknown): WorkMode[] => {
  const raw = typeof value === 'string' ? (() => { try { return JSON.parse(value); } catch { return []; } })() : value;
  const items = Array.isArray(raw) ? raw : [];
  const filtered = ALL_WORK_MODES.filter(mode => items.includes(mode));
  return filtered.length > 0 ? filtered : [...ALL_WORK_MODES];
};

// Pengaturan penalti keterlambatan dari baris attendance_settings.
const penaltySettingsFromRow = (row: any): LatePenaltySettings => ({
  lateLimitTime: row?.late_limit_time ? String(row.late_limit_time) : '09:00',
  latePointPenaltyPerMinute: normalizeLatePointPenaltyPerMinute(row?.late_point_penalty_per_minute),
});

const loadPenaltySettings = async (executor: Pool | PoolConnection = getPool()): Promise<LatePenaltySettings> => {
  const [rows] = await executor.query<any[]>(
    'SELECT late_limit_time, late_point_penalty_per_minute FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
  );
  return penaltySettingsFromRow(rows[0]);
};

const DEFAULT_OFFICE_LOCATION = {
  lat: -6.921045982595817,
  lng: 107.67498836568335,
  radiusMeters: 100,
  name: 'Kantor',
};

// Lokasi kantor untuk validasi check-in WFO di server. Client sudah memvalidasi,
// tetapi server tetap menjadi sumber kebenaran agar koordinat tidak bisa dipalsukan.
const loadOfficeLocation = async (executor: Pool | PoolConnection = getPool()) => {
  const [rows] = await executor.query<any[]>(
    'SELECT office_location FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
  );
  const raw = rows[0]?.office_location;
  if (!raw) return DEFAULT_OFFICE_LOCATION;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const lat = Number(parsed?.lat);
    const lng = Number(parsed?.lng);
    const radiusMeters = Number(parsed?.radiusMeters);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
      return DEFAULT_OFFICE_LOCATION;
    }
    return {
      lat,
      lng,
      radiusMeters,
      name: String(parsed?.name || DEFAULT_OFFICE_LOCATION.name),
    };
  } catch {
    return DEFAULT_OFFICE_LOCATION;
  }
};

// Tanggal yang dikecualikan dari hitungan "tidak absen": hari dengan check-in
// dan hari yang tercakup izin/sakit yang sudah disetujui.
const buildExemptDates = async (startDate: string, endDate: string): Promise<Map<string, Set<string>>> => {
  const pool = getPool();
  const exemptByUser = new Map<string, Set<string>>();
  const add = (userId: string, date: string) => {
    if (!userId || !date) return;
    const set = exemptByUser.get(userId) || new Set<string>();
    set.add(date);
    exemptByUser.set(userId, set);
  };

  const [attendanceRows] = await pool.query<any[]>(
    `SELECT user_id, attendance_date FROM attendance_records
     WHERE check_in_time IS NOT NULL AND attendance_date >= ? AND attendance_date <= ?`,
    [startDate, endDate]
  );
  for (const row of attendanceRows) {
    add(String(row.user_id), dateText(row.attendance_date));
  }

  const [leaveRows] = await pool.query<any[]>(
    `SELECT user_id, start_date, end_date FROM leave_requests
     WHERE status = 'approved' AND end_date >= ? AND start_date <= ?`,
    [startDate, endDate]
  );
  for (const row of leaveRows) {
    const start = dateText(row.start_date);
    const end = dateText(row.end_date);
    if (!start || !end) continue;
    let timestamp = Math.max(Date.parse(`${start}T00:00:00Z`), Date.parse(`${startDate}T00:00:00Z`));
    const endTimestamp = Math.min(Date.parse(`${end}T00:00:00Z`), Date.parse(`${endDate}T00:00:00Z`));
    for (let guard = 0; timestamp <= endTimestamp && guard < 400; timestamp += 86_400_000, guard += 1) {
      add(String(row.user_id), new Date(timestamp).toISOString().slice(0, 10));
    }
  }
  return exemptByUser;
};

const deriveVerificationMethod = (
  method: unknown,
  verifiedBy: unknown,
  verificationStatus: unknown
): 'gps_auto' | 'admin' | 'mentor' | 'system' | undefined => {
  const normalized = String(method || '').trim().toLowerCase();
  if (normalized === 'gps_auto' || normalized === 'admin' || normalized === 'mentor' || normalized === 'system') {
    return normalized as 'gps_auto' | 'admin' | 'mentor' | 'system';
  }
  const by = String(verifiedBy || '').trim();
  if (!by) return undefined;
  if (/sistem \(wfo otomatis\)|sistem \(gps otomatis\)|otomatis \(gps\)/i.test(by)) return 'gps_auto';
  if (by === 'Sistem') return 'system';
  if (/\(Admin\)$/i.test(by) || by === 'Administrator') return 'admin';
  if (/\(Mentor\)$/i.test(by)) return 'mentor';
  if (String(verificationStatus || '') === 'verified' || String(verificationStatus || '') === 'rejected') return 'mentor';
  return undefined;
};

const mapAttendance = (r: any) => ({
  id: r.id, userId: r.user_id, userName: r.user_name, userNim: r.user_nim, userRole: r.user_role,
  kejuruanId: r.kejuruan_id || '', kejuruanName: r.kejuruan_name || '', date: dateText(r.attendance_date),
  checkInTime: r.check_in_time || undefined, checkOutTime: r.check_out_time || undefined,
  status: r.status, workMode: r.work_mode || undefined, verificationStatus: r.verification_status,
  verificationMethod: deriveVerificationMethod(r.verification_method, r.verified_by, r.verification_status),
  verifiedBy: r.verified_by || undefined,
  verifiedAt: dateTimeText(r.verified_at), location: r.location || undefined,
  coordinates: r.latitude == null || r.longitude == null ? undefined : { lat: Number(r.latitude), lng: Number(r.longitude) },
  notes: r.notes || undefined, photoUrl: r.photo_url || undefined, rejectionReason: r.rejection_reason || undefined,
  correctionReason: r.correction_reason || undefined,
  lateMinutes: Number(r.late_minutes || 0), latePenaltyPoints: Number(r.late_penalty_points || 0),
  earlyLeave: Boolean(r.early_leave),
  earlyLeaveReason: r.early_leave_reason || undefined,
});
const mapLeave = (r: any) => ({
  id: r.id, userId: r.user_id, userName: r.user_name, userNim: r.user_nim, kejuruanId: r.kejuruan_id || '',
  kejuruanName: r.kejuruan_name || '', type: r.request_type, startDate: dateText(r.start_date), endDate: dateText(r.end_date),
  daysCount: Number(r.days_count), reason: r.reason, attachmentName: r.attachment_name || undefined,
  attachmentUrl: r.attachment_url || undefined, attachmentPublicId: r.attachment_public_id || undefined,
  halfDay: Boolean(Number(r.half_day || 0)), halfDaySession: r.half_day_session || undefined,
  status: r.status, submittedAt: dateTimeText(r.submitted_at),
  reviewedBy: r.reviewed_by || undefined, reviewedAt: dateTimeText(r.reviewed_at), reviewNotes: r.review_notes || undefined,
});
const mapKejuruan = (r: any) => ({
  id: r.id, name: r.name, code: canonicalKejuruanCode(r.name, r.code), category: r.category, color: r.color,
  description: r.description || '', mentorId: r.mentor_id || undefined, mentorName: r.mentor_name || undefined,
});
const mapMission = (r: any) => ({
  id: r.id, title: r.title, description: r.description, kejuruanId: r.kejuruan_id, kejuruanName: r.kejuruan_name,
  mentorId: r.mentor_id, mentorName: r.mentor_name, points: r.points, difficulty: r.difficulty,
  dueDate: dateText(r.due_date), createdAt: dateText(r.created_at), status: r.status,
  category: r.category || undefined, submissionGuide: r.submission_guide || undefined,
});
const mapSubmission = (r: any) => ({
  id: r.id, missionId: r.mission_id, missionTitle: r.mission_title, traineeId: r.trainee_id,
  traineeName: r.trainee_name, traineeNim: r.trainee_nim, traineeAvatar: r.trainee_avatar || '',
  kejuruanId: r.kejuruan_id || '', kejuruanName: r.kejuruan_name || '', submissionLink: r.submission_link || undefined,
  notes: r.notes || '', points: r.points, submittedAt: dateTimeText(r.submitted_at), status: r.status,
  reviewedBy: r.reviewed_by || undefined, reviewedAt: dateTimeText(r.reviewed_at), feedback: r.feedback || undefined,
});
const mapReport = (r: any) => ({
  id: r.id, traineeId: r.trainee_id, traineeName: r.trainee_name, traineeNim: r.trainee_nim,
  traineeAvatar: r.trainee_avatar || '', kejuruanId: r.kejuruan_id || '', kejuruanName: r.kejuruan_name || '',
  date: dateText(r.report_date), description: r.description, photoUrl: r.photo_url || undefined,
  photoName: r.photo_name || undefined, submissionLink: r.submission_link || undefined, status: r.status,
  submittedAt: dateTimeText(r.submitted_at), reviewedBy: r.reviewed_by || undefined,
  reviewedAt: dateTimeText(r.reviewed_at), reviewNotes: r.review_notes || undefined,
});
const mapMentorReport = (r: any) => ({
  id: r.id, mentorId: r.mentor_id, mentorName: r.mentor_name, mentorNim: r.mentor_nim,
  kejuruanId: r.kejuruan_id || undefined, kejuruanName: r.kejuruan_name || undefined,
  date: dateText(r.report_date), activities: r.activities, achievements: r.achievements || '',
  obstacles: r.obstacles || '', nextPlan: r.next_plan || '',
  submittedAt: dateTimeText(r.submitted_at),
});
const timeText = (value: any) => value ? String(value).slice(0, 5) : '';
const mapSchedule = (r: any) => ({
  id: r.id,
  title: r.title,
  description: r.description || undefined,
  date: dateText(r.schedule_date),
  startTime: timeText(r.start_time),
  endTime: timeText(r.end_time) || undefined,
  location: r.location || undefined,
  category: r.category || 'kegiatan',
  audience: r.audience || 'peserta',
  kejuruanId: r.kejuruan_id || undefined,
  kejuruanName: r.kejuruan_name || undefined,
  createdBy: r.created_by,
  createdByName: r.created_by_name,
  createdAt: dateTimeText(r.created_at) || '',
  updatedAt: dateTimeText(r.updated_at),
});

const assignedProgramNames = (user: { kejuruanName?: string | null }) =>
  user.kejuruanName?.trim() ? [user.kejuruanName.trim().toLowerCase()] : [];

const normalizedNameClause = (column: string, names: string[]) => names.length
  ? `LOWER(TRIM(${column})) IN (${names.map(() => '?').join(',')})`
  : '';

async function loadAttendanceRows(
  pool: Pool,
  user: NonNullable<AuthenticatedRequest['user']>,
  programRows?: any[]
) {
  if (user.role === 'admin') {
    const [rows] = await pool.query<any[]>('SELECT * FROM attendance_records');
    return rows;
  }
  if (user.role === 'trainee') {
    const [rows] = await pool.query<any[]>(
      'SELECT * FROM attendance_records WHERE user_id = ?',
      [user.id]
    );
    return rows;
  }

  const programNames = assignedProgramNames(user);
  let assignedPrograms = programRows;
  if (!assignedPrograms) {
    const nameClause = normalizedNameClause('name', programNames);
    const [rows] = await pool.query<any[]>(
      `SELECT id FROM kejuruan
       WHERE id = ? OR mentor_id = ?${nameClause ? ` OR ${nameClause}` : ''}`,
      [user.kejuruanId || '', user.id, ...programNames]
    );
    assignedPrograms = rows;
  }

  const programIds = [...new Set([
    ...assignedPrograms.map((row: any) => String(row.id)),
    ...(user.kejuruanId ? [String(user.kejuruanId)] : []),
  ])];
  const clauses = ['a.user_id = ?'];
  const params: string[] = [user.id];
  if (programIds.length) {
    clauses.push(`a.kejuruan_id IN (${programIds.map(() => '?').join(',')})`);
    params.push(...programIds);
    clauses.push(`u.kejuruan_id IN (${programIds.map(() => '?').join(',')})`);
    params.push(...programIds);
  }
  for (const column of ['a.kejuruan_name', 'u.kejuruan_name']) {
    const nameClause = normalizedNameClause(column, programNames);
    if (nameClause) {
      clauses.push(nameClause);
      params.push(...programNames);
    }
  }
  const [rows] = await pool.query<any[]>(
    `SELECT DISTINCT a.* FROM attendance_records a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE ${clauses.map(clause => `(${clause})`).join(' OR ')}`,
    params
  );
  return rows;
}

async function loadScheduleRows(
  pool: Pool,
  user: NonNullable<AuthenticatedRequest['user']>,
  programRows?: any[]
) {
  if (user.role === 'admin') {
    const [rows] = await pool.query<any[]>(
      'SELECT * FROM activity_schedules ORDER BY schedule_date ASC, start_time ASC'
    );
    return rows;
  }

  if (user.role === 'trainee') {
    const names = assignedProgramNames(user);
    const nameClause = normalizedNameClause('kejuruan_name', names);
    const clauses = [`(kejuruan_id IS NULL OR kejuruan_id = '')`];
    const params: string[] = [];
    if (user.kejuruanId) {
      clauses.push('kejuruan_id = ?');
      params.push(String(user.kejuruanId));
    }
    if (nameClause) {
      clauses.push(nameClause);
      params.push(...names);
    }
    const [rows] = await pool.query<any[]>(
      `SELECT * FROM activity_schedules
       WHERE (audience IS NULL OR audience IN ('peserta', 'semua'))
         AND (${clauses.map(clause => `(${clause})`).join(' OR ')})
       ORDER BY schedule_date ASC, start_time ASC`,
      params
    );
    return rows;
  }

  const names = assignedProgramNames(user);
  const nameClause = normalizedNameClause('kejuruan_name', names);
  const programIds = [...new Set([
    ...(programRows || []).map((row: any) => String(row.id)),
    ...(user.kejuruanId ? [String(user.kejuruanId)] : []),
  ])];
  const clauses = [`(kejuruan_id IS NULL OR kejuruan_id = '')`, 'created_by = ?'];
  const params: string[] = [String(user.id)];
  if (programIds.length) {
    clauses.push(`kejuruan_id IN (${programIds.map(() => '?').join(',')})`);
    params.push(...programIds);
  }
  if (nameClause) {
    clauses.push(nameClause);
    params.push(...names);
  }
  const [rows] = await pool.query<any[]>(
    `SELECT * FROM activity_schedules
     WHERE ${clauses.map(clause => `(${clause})`).join(' OR ')}
     ORDER BY schedule_date ASC, start_time ASC`,
    params
  );
  return rows;
}

const SCHEDULE_CATEGORIES = ['pelatihan', 'kegiatan', 'evaluasi', 'libur', 'lainnya'];
const SCHEDULE_AUDIENCES = ['peserta', 'mentor', 'semua'];
const scheduleDateValue = (value: unknown) => {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parts = text.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] &&
    date.getUTCMonth() === parts[1] - 1 &&
    date.getUTCDate() === parts[2]
    ? text
    : null;
};
const scheduleTimeValue = (value: unknown) => {
  const text = String(value || '');
  if (!/^\d{2}:\d{2}$/.test(text)) return null;
  const [hours, minutes] = text.split(':').map(Number);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59 ? text : null;
};

appDataRouter.get('/attendance', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const rows = await loadAttendanceRows(getPool(), req.user!);
    return res.json({ success: true, attendanceRecords: rows.map(mapAttendance) });
  } catch (error: any) {
    console.error('[Attendance Refresh Error]', error);
    return res.status(500).json({ success: false, message: 'Data presensi gagal dimuat ulang.' });
  }
});

appDataRouter.get('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const pool = getPool();
    const scope = user.role === 'admin' ? null : user.role === 'mentor' ? user.kejuruanId || '' : user.id;
    const programNames = user.role === 'admin' ? [] : assignedProgramNames(user);
    const nameClause = normalizedNameClause('name', programNames);
    const [kejuruanRows] = await pool.query<any[]>(scope === null
      ? 'SELECT * FROM kejuruan ORDER BY name'
      : user.role === 'mentor'
        ? `SELECT * FROM kejuruan WHERE id = ? OR mentor_id = ?${nameClause ? ` OR ${nameClause}` : ''} ORDER BY name`
        : `SELECT * FROM kejuruan WHERE id = ?${nameClause ? ` OR ${nameClause}` : ''} ORDER BY name`,
    scope === null ? [] : user.role === 'mentor' ? [scope, user.id, ...programNames] : [user.kejuruanId || '', ...programNames]);

    const scopedQuery = async (table: string, field: string, value: string | null) => {
      const [rows] = await pool.query<any[]>(value === null ? `SELECT * FROM ${table}` : `SELECT * FROM ${table} WHERE ${field} = ?`, value === null ? [] : [value]);
      return rows;
    };
    const mentorKejuruanIds = user.role === 'mentor'
      ? [...new Set([
          ...kejuruanRows.map((row: any) => String(row.id)),
          ...(user.kejuruanId ? [String(user.kejuruanId)] : []),
        ])]
      : [];
    const scopedKejuruanQuery = async (table: string, field: string, ids: string[], names: string[], personalValue: string) => {
      if (user.role === 'admin') return scopedQuery(table, '', null);
      if (user.role === 'trainee' && table !== 'missions') return scopedQuery(table, field, personalValue);
      const clauses: string[] = [];
      const params: string[] = [];
      if (ids.length) {
        clauses.push(`kejuruan_id IN (${ids.map(() => '?').join(',')})`);
        params.push(...ids);
      }
      const programNameClause = normalizedNameClause('kejuruan_name', names);
      if (programNameClause) {
        clauses.push(programNameClause);
        params.push(...names);
      }
      if (user.role === 'trainee' && table === 'missions') {
        clauses.push('kejuruan_id = ?');
        params.push(personalValue);
      }
      if (!clauses.length) return [];
      const [rows] = await pool.query<any[]>(
        `SELECT * FROM ${table} WHERE ${clauses.join(' OR ')}`,
        params
      );
      return rows;
    };
    const [scopedAttendanceRows, leaveRows, missionRows, scopedSubmissionRows, reportRows, scheduleRows, settingRows] = await Promise.all([
      loadAttendanceRows(pool, user, kejuruanRows),
      scopedKejuruanQuery('leave_requests', user.role === 'trainee' ? 'user_id' : 'kejuruan_id', mentorKejuruanIds, programNames, user.id),
      scopedKejuruanQuery('missions', 'kejuruan_id', mentorKejuruanIds, programNames, user.kejuruanId || ''),
      user.role === 'mentor'
        ? (async () => {
            const clauses: string[] = [];
            const params: string[] = [];
            if (mentorKejuruanIds.length) {
              clauses.push(`s.kejuruan_id IN (${mentorKejuruanIds.map(() => '?').join(',')})`);
              params.push(...mentorKejuruanIds);
              clauses.push(`m.kejuruan_id IN (${mentorKejuruanIds.map(() => '?').join(',')})`);
              params.push(...mentorKejuruanIds);
            }
            const submissionNameClause = normalizedNameClause('s.kejuruan_name', programNames);
            const missionNameClause = normalizedNameClause('m.kejuruan_name', programNames);
            if (submissionNameClause) {
              clauses.push(submissionNameClause);
              params.push(...programNames);
            }
            if (missionNameClause) {
              clauses.push(missionNameClause);
              params.push(...programNames);
            }
            if (!clauses.length) return [];
            const [rows] = await pool.query<any[]>(
              `SELECT DISTINCT s.* FROM mission_submissions s LEFT JOIN missions m ON m.id = s.mission_id WHERE ${clauses.map(clause => `(${clause})`).join(' OR ')}`,
              params
            );
            return rows;
          })()
        : scopedKejuruanQuery('mission_submissions', 'trainee_id', [], [], user.id),
      scopedKejuruanQuery('daily_reports', user.role === 'trainee' ? 'trainee_id' : 'kejuruan_id', mentorKejuruanIds, programNames, user.id),
      loadScheduleRows(pool, user, kejuruanRows),
      pool.query<any[]>('SELECT * FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'),
    ]);
    const attendanceRows = scopedAttendanceRows;
    const submissionRows = scopedSubmissionRows;
    const setting = settingRows[0][0];
    const officeLocation = setting
      ? typeof setting.office_location === 'string' ? JSON.parse(setting.office_location) : setting.office_location
      : null;
    const legacyOfficePin = officeLocation?.lat === -6.921024681282541 && officeLocation?.lng === 107.6750205521894;
    return res.json({
      success: true,
      kejuruanList: kejuruanRows.map(mapKejuruan),
      attendanceRecords: attendanceRows.map(mapAttendance),
      leaveRequests: leaveRows.map(mapLeave),
      missions: missionRows.map(mapMission),
      missionSubmissions: submissionRows.map(mapSubmission),
      dailyReports: reportRows.map(mapReport),
      schedules: scheduleRows.map(mapSchedule),
      settings: setting ? {
        startTime: setting.start_time, lateLimitTime: setting.late_limit_time, endTime: setting.end_time,
        allowCheckoutStart: setting.allow_checkout_start,
        latePointPenaltyPerMinute: normalizeLatePointPenaltyPerMinute(
          setting.late_point_penalty_per_minute ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE
        ),
        absentPointPenaltyPerDay: normalizeAbsentPointPenaltyPerDay(
          setting.absent_point_penalty_per_day ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE
        ),
        maxLeaveDaysPerMonth: Number.isFinite(Number(setting.max_leave_days_per_month))
          ? Math.min(31, Math.max(0, Number(setting.max_leave_days_per_month)))
          : 3,
        signatureUrl: setting.signature_url || '',
        stampUrl: setting.stamp_url || '',
        workDays: [...WORK_DAYS],
        enabledWorkModes: normalizeEnabledWorkModes(setting.enabled_work_modes),
        specialDays: parseSpecialDaysSetting(setting.special_days),
        officeLocation: legacyOfficePin ? {
          ...officeLocation,
          lat: -6.921045982595817,
          lng: 107.67498836568335,
        } : officeLocation,
      } : null,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal memuat data aplikasi dari TiDB.', error: error.message });
  }
});

appDataRouter.get('/hall-of-fame/trainees', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'trainee') {
    return res.status(403).json({ success: false, message: 'Peringkat peserta hanya tersedia untuk akun peserta.' });
  }

  try {
    const pool = getPool();
    const [settingRows] = await pool.query<any[]>(
      'SELECT * FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
    );
    const setting = settingRows[0];
    const workDays = [...WORK_DAYS];
    const absentPointPenaltyPerDay = normalizeAbsentPointPenaltyPerDay(setting?.absent_point_penalty_per_day);
    const specialDayDates = parseSpecialDaysSetting(setting?.special_days).map(day => day.date);

    const [rows] = await pool.query<any[]>(`
        SELECT u.id, u.nim, u.name, u.avatar, u.kejuruan_id, u.kejuruan_name, u.joined_date, u.attendance_start_date,
               COALESCE(submission_stats.completed_missions_count, 0) AS completed_missions_count,
               COALESCE(submission_stats.total_points, 0) AS approved_points,
               COALESCE(late_penalties.total_penalty, 0) AS total_late_penalty
        FROM users u
        LEFT JOIN (
          SELECT trainee_id, COUNT(*) AS completed_missions_count, COALESCE(SUM(points), 0) AS total_points
          FROM mission_submissions
          WHERE status = 'approved'
          GROUP BY trainee_id
        ) submission_stats ON submission_stats.trainee_id = u.id
        LEFT JOIN (
          SELECT user_id, COALESCE(SUM(late_penalty_points), 0) AS total_penalty
          FROM attendance_records
          WHERE late_penalty_points > 0
            AND check_out_time IS NOT NULL
            AND (verification_status <> 'verified' OR verified_by LIKE 'Sistem%')
          GROUP BY user_id
        ) late_penalties ON late_penalties.user_id = u.id
        WHERE u.role = 'trainee'
      `);
    const today = todayWib();
    const exemptByUser = await buildExemptDates(ABSENT_PENALTY_START_DATE, today);

    const trainees = rows.map((row: any) => {
      const latePenaltyPoints = Number(row.total_late_penalty || 0);
      const absent = computeAbsentPenalty({
        workDays,
        absentPointPenaltyPerDay,
        today,
        joinedDate: row.joined_date,
        attendanceStartDate: row.attendance_start_date || null,
        attendedOrLeaveDates: exemptByUser.get(String(row.id)) || [],
        specialDayDates,
      });
      const approvedPoints = Number(row.approved_points || 0);
      return {
        id: row.id,
        nim: row.nim,
        name: row.name,
        avatar: row.avatar || '',
        kejuruanId: row.kejuruan_id || undefined,
        kejuruanName: row.kejuruan_name || undefined,
        totalPoints: Math.max(0, approvedPoints - latePenaltyPoints - absent.absentPenaltyPoints),
        latePenaltyPoints,
        absentPenaltyPoints: absent.absentPenaltyPoints,
        absentDays: absent.absentDays,
        completedMissionsCount: Number(row.completed_missions_count),
      };
    });

    trainees.sort((a, b) =>
      b.totalPoints - a.totalPoints ||
      b.completedMissionsCount - a.completedMissionsCount ||
      String(a.name).localeCompare(String(b.name))
    );

    return res.json({ success: true, trainees });
  } catch (error: any) {
    console.error('[Trainee Hall of Fame Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat peringkat peserta.' });
  }
});

appDataRouter.get('/hall-of-fame/mentors', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Tidak terautentikasi.' });
  }

  try {
    const pool = getPool();
    const [settingRows] = await pool.query<any[]>(
      'SELECT * FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
    );
    const setting = settingRows[0];
    const workDays = [...WORK_DAYS];
    const specialDayDates = parseSpecialDaysSetting(setting?.special_days).map(day => day.date);
    const today = todayWib();

    const [rows] = await pool.query<any[]>(`
      SELECT mentor.id, mentor.nim, mentor.name, mentor.avatar, mentor.kejuruan_name, mentor.joined_date,
             COUNT(DISTINCT CASE WHEN submission.status = 'approved' THEN submission.id END) AS completed_missions_count,
             COALESCE(SUM(
               CASE WHEN submission.status = 'approved'
                 THEN submission.points / COALESCE(NULLIF(trainee_counts.active_trainees, 0), 1)
                 ELSE 0
               END
             ), 0) AS total_mission_points
      FROM users mentor
      LEFT JOIN missions mission ON mission.mentor_id = mentor.id
      LEFT JOIN mission_submissions submission ON submission.mission_id = mission.id
      LEFT JOIN (
        SELECT kejuruan_id, COUNT(*) AS active_trainees
        FROM users
        WHERE role = 'trainee' AND status = 'active'
        GROUP BY kejuruan_id
      ) trainee_counts ON trainee_counts.kejuruan_id = mission.kejuruan_id
      WHERE mentor.role = 'mentor'
      GROUP BY mentor.id, mentor.nim, mentor.name, mentor.avatar, mentor.kejuruan_name, mentor.joined_date
    `);

    const [historyRows] = await pool.query<any[]>(`
      SELECT submission.id, submission.mission_id, submission.mission_title, submission.trainee_name,
             submission.points, submission.reviewed_at, submission.submitted_at, submission.status,
             mission.mentor_id, mission.kejuruan_id
      FROM mission_submissions submission
      INNER JOIN missions mission ON mission.id = submission.mission_id
      WHERE submission.status IN ('approved', 'rejected')
        AND submission.reviewed_at IS NOT NULL
      ORDER BY submission.reviewed_at DESC
    `);

    const [activeTraineeRows] = await pool.query<any[]>(`
      SELECT kejuruan_id, COUNT(*) AS active_trainees
      FROM users
      WHERE role = 'trainee' AND status = 'active'
      GROUP BY kejuruan_id
    `);
    const activeTraineesByKejuruan = new Map<string, number>();
    for (const row of activeTraineeRows) {
      activeTraineesByKejuruan.set(String(row.kejuruan_id || ''), Math.max(1, Number(row.active_trainees || 0)));
    }

    const allowedWorkDays = new Set<number>(workDays.filter((day) => Number.isInteger(day) && day >= 1 && day <= 5));
    const specialDaySet = new Set(specialDayDates);

    // Precompute attendance check-in days and approved leave days for mentors.
    const mentorIds = rows.map((row: any) => String(row.id));
    const checkInByMentor = new Map<string, Set<string>>();
    const approvedLeaveByMentor = new Map<string, Set<string>>();
    if (mentorIds.length) {
      const placeholders = mentorIds.map(() => '?').join(',');
      const [checkInRows] = await pool.query<any[]>(
        `SELECT user_id, attendance_date FROM attendance_records
         WHERE user_id IN (${placeholders}) AND check_in_time IS NOT NULL
           AND attendance_date >= ? AND attendance_date <= ?`,
        [...mentorIds, ABSENT_PENALTY_START_DATE, today]
      );
      for (const row of checkInRows) {
        const userId = String(row.user_id);
        const date = dateText(row.attendance_date);
        const set = checkInByMentor.get(userId) || new Set<string>();
        set.add(date);
        checkInByMentor.set(userId, set);
      }

      const [leaveRows] = await pool.query<any[]>(
        `SELECT user_id, start_date, end_date FROM leave_requests
         WHERE user_id IN (${placeholders}) AND status = 'approved'
           AND end_date >= ? AND start_date <= ?`,
        [...mentorIds, ABSENT_PENALTY_START_DATE, today]
      );
      for (const row of leaveRows) {
        const userId = String(row.user_id);
        const start = dateText(row.start_date);
        const endDate = dateText(row.end_date);
        if (!start || !endDate) continue;
        let timestamp = Math.max(Date.parse(`${start}T00:00:00Z`), Date.parse(`${ABSENT_PENALTY_START_DATE}T00:00:00Z`));
        const endTimestamp = Math.min(Date.parse(`${endDate}T00:00:00Z`), Date.parse(`${today}T00:00:00Z`));
        const set = approvedLeaveByMentor.get(userId) || new Set<string>();
        for (let guard = 0; timestamp <= endTimestamp && guard < 400; timestamp += 86_400_000, guard += 1) {
          set.add(new Date(timestamp).toISOString().slice(0, 10));
        }
        approvedLeaveByMentor.set(userId, set);
      }
    }

    const computeMentorAttendance = (mentorId: string, joinedDateValue: unknown) => {
      const joinedDate = dateText(joinedDateValue);
      const startDate = joinedDate && joinedDate > ABSENT_PENALTY_START_DATE ? joinedDate : ABSENT_PENALTY_START_DATE;
      const start = Date.parse(`${startDate}T00:00:00Z`);
      const end = Date.parse(`${today}T00:00:00Z`);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || !allowedWorkDays.size) {
        return { presentDays: 0, totalWorkDays: 0, attendanceRate: 100 };
      }
      const checkIns = checkInByMentor.get(String(mentorId)) || new Set<string>();
      const leaves = approvedLeaveByMentor.get(String(mentorId)) || new Set<string>();
      let totalWorkDaysCount = 0;
      let presentDays = 0;
      for (let timestamp = start; timestamp <= end && totalWorkDaysCount < 2000; timestamp += 86_400_000) {
        const date = new Date(timestamp).toISOString().slice(0, 10);
        if (!allowedWorkDays.has(new Date(timestamp).getUTCDay())) continue;
        if (specialDaySet.has(date)) continue;
        if (leaves.has(date)) continue;
        totalWorkDaysCount += 1;
        if (checkIns.has(date)) presentDays += 1;
      }
      const attendanceRate = totalWorkDaysCount > 0 ? (presentDays / totalWorkDaysCount) * 100 : 100;
      return { presentDays, totalWorkDays: totalWorkDaysCount, attendanceRate };
    };

    const mentorsBase = rows.map((row: any) => {
      const missionPoints = Number(Number(row.total_mission_points || 0).toFixed(1));
      const attendance = computeMentorAttendance(String(row.id), row.joined_date);
      const missionScore = 0;
      const attendanceScore = Number((attendance.attendanceRate * 0.3).toFixed(1));
      return {
        id: String(row.id),
        nim: String(row.nim || ''),
        name: String(row.name || ''),
        avatar: row.avatar || undefined,
        kejuruanName: row.kejuruan_name || undefined,
        missionPoints,
        missionScore,
        attendanceRate: Number(attendance.attendanceRate.toFixed(1)),
        attendanceScore,
        presentDays: attendance.presentDays,
        totalWorkDays: attendance.totalWorkDays,
        completedMissionsCount: Number(row.completed_missions_count || 0),
        totalPoints: 0,
        pointHistory: [] as Array<{ id: string; kind: 'mission_approved' | 'mission_reversed'; title: string; detail: string; points: number; date: string }>,
      };
    });

    const maxMissionPoints = Math.max(0, ...mentorsBase.map(mentor => mentor.missionPoints));
    for (const mentor of mentorsBase) {
      const missionNormalized = maxMissionPoints > 0 ? (mentor.missionPoints / maxMissionPoints) * 100 : 0;
      mentor.missionScore = Number((missionNormalized * 0.7).toFixed(1));
      mentor.totalPoints = Number((mentor.missionScore + mentor.attendanceScore).toFixed(1));
    }

    const historyByMentor = new Map<string, typeof mentorsBase[number]['pointHistory']>();
    for (const row of historyRows) {
      const mentorId = String(row.mentor_id || '');
      if (!mentorId) continue;
      const activeTrainees = activeTraineesByKejuruan.get(String(row.kejuruan_id || '')) || 1;
      const rawPoints = Number(row.points || 0);
      const contribution = Number((rawPoints / activeTrainees).toFixed(1));
      const kind = row.status === 'approved' ? 'mission_approved' : 'mission_reversed';
      const entry = {
        id: String(row.id),
        kind: kind as 'mission_approved' | 'mission_reversed',
        title: String(row.mission_title || 'Misi'),
        detail: row.status === 'approved'
          ? `${row.trainee_name || 'Peserta'} disetujui (+${contribution} poin misi)`
          : `${row.trainee_name || 'Peserta'} tidak disetujui/dibatalkan`,
        points: row.status === 'approved' ? contribution : 0,
        date: dateTimeText(row.reviewed_at) || dateTimeText(row.submitted_at) || '',
      };
      const list = historyByMentor.get(mentorId) || [];
      if (list.length < 10) list.push(entry);
      historyByMentor.set(mentorId, list);
    }

    for (const mentor of mentorsBase) {
      mentor.pointHistory = historyByMentor.get(mentor.id) || [];
    }

    mentorsBase.sort((a, b) =>
      b.totalPoints - a.totalPoints ||
      b.missionPoints - a.missionPoints ||
      b.attendanceRate - a.attendanceRate ||
      b.completedMissionsCount - a.completedMissionsCount ||
      String(a.name).localeCompare(String(b.name))
    );

    return res.json({
      success: true,
      mentors: mentorsBase,
    });
  } catch (error: any) {
    console.error('[Mentor Hall of Fame Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat peringkat mentor.' });
  }
});

appDataRouter.post('/hall-of-fame/reset-trainee-points', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Hanya admin yang dapat mereset poin Hall of Fame peserta.' });
  }

  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.query(
      `DELETE ledger FROM point_ledger ledger
       INNER JOIN mission_submissions submission ON submission.id = ledger.reference_id`
    );
    const [result]: any = await connection.query('UPDATE mission_submissions SET points = 0 WHERE points <> 0');
    const count = Number(result?.affectedRows || 0);
    await connection.commit();
    return res.json({
      success: true,
      count,
      message: `Poin HOF peserta berhasil direset untuk ${count} submission. Riwayat submission tetap tersimpan.`,
    });
  } catch (error: any) {
    await connection.rollback();
    console.error('[Reset Trainee HOF Points Error]', error);
    return res.status(500).json({ success: false, count: 0, message: 'Gagal mereset poin HOF peserta.' });
  } finally {
    connection.release();
  }
});

appDataRouter.post('/missions/reset', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, missions: 0, submissions: 0, message: 'Hanya mentor yang dapat mereset data misi.' });
  }

  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [missions] = await connection.query<any[]>('SELECT id FROM missions WHERE mentor_id = ?', [req.user.id]);
    const missionIds = missions.map((mission: any) => String(mission.id));
    let submissionCount = 0;
    if (missionIds.length) {
      const placeholders = missionIds.map(() => '?').join(',');
      await connection.query(
        `DELETE ledger FROM point_ledger ledger
         INNER JOIN mission_submissions submission ON submission.id = ledger.reference_id
         WHERE submission.mission_id IN (${placeholders})`,
        missionIds
      );
      const [result]: any = await connection.query(`DELETE FROM mission_submissions WHERE mission_id IN (${placeholders})`, missionIds);
      submissionCount = Number(result?.affectedRows || 0);
    }
    const [missionResult]: any = await connection.query('DELETE FROM missions WHERE mentor_id = ?', [req.user.id]);
    const missionCount = Number(missionResult?.affectedRows || 0);
    await connection.commit();
    return res.json({
      success: true,
      missions: missionCount,
      submissions: submissionCount,
      message: `Data misi berhasil dibersihkan: ${missionCount} misi dan ${submissionCount} tugas/review dihapus beserta poinnya.`,
    });
  } catch (error: any) {
    await connection.rollback();
    console.error('[Reset Mission Submission Points Error]', error);
    return res.status(500).json({ success: false, missions: 0, submissions: 0, message: 'Gagal membersihkan data misi.' });
  } finally {
    connection.release();
  }
});

appDataRouter.put('/settings', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Hanya admin yang dapat mengubah pengaturan lokasi presensi.' });
  }

  const settings = req.body || {};
  const location = settings.officeLocation || {};
  const lat = Number(location.lat);
  const lng = Number(location.lng);
  const radiusMeters = Number(location.radiusMeters);
  const latePointPenaltyPerMinute = Number(settings.latePointPenaltyPerMinute);
  const absentPointPenaltyPerDay = Number(settings.absentPointPenaltyPerDay);
  if (
    typeof settings.startTime !== 'string' || !settings.startTime ||
    typeof settings.lateLimitTime !== 'string' || !settings.lateLimitTime ||
    typeof settings.endTime !== 'string' || !settings.endTime ||
    typeof settings.allowCheckoutStart !== 'string' || !settings.allowCheckoutStart ||
    !Array.isArray(settings.workDays) || typeof location.name !== 'string' || !location.name.trim() ||
    !Number.isFinite(lat) || lat < -90 || lat > 90 ||
    !Number.isFinite(lng) || lng < -180 || lng > 180 ||
    !Number.isFinite(radiusMeters) || radiusMeters < 10 || radiusMeters > 5000
  ) {
    return res.status(400).json({ success: false, message: 'Pengaturan jam atau koordinat lokasi tidak valid.' });
  }
  if (!Number.isInteger(latePointPenaltyPerMinute) || latePointPenaltyPerMinute < 0 || latePointPenaltyPerMinute > 500) {
    return res.status(400).json({ success: false, message: 'Poin pengurangan per menit keterlambatan harus bilangan bulat 0-500.' });
  }
  if (!Number.isInteger(absentPointPenaltyPerDay) || absentPointPenaltyPerDay < 0 || absentPointPenaltyPerDay > 500) {
    return res.status(400).json({ success: false, message: 'Poin pengurangan per hari tidak absen harus bilangan bulat 0-500.' });
  }
  const maxLeaveDaysPerMonth = settings.maxLeaveDaysPerMonth === undefined || settings.maxLeaveDaysPerMonth === null
    ? 3
    : Number(settings.maxLeaveDaysPerMonth);
  if (!Number.isInteger(maxLeaveDaysPerMonth) || maxLeaveDaysPerMonth < 0 || maxLeaveDaysPerMonth > 31) {
    return res.status(400).json({ success: false, message: 'Batas maksimal izin per bulan harus bilangan bulat 0-31 hari.' });
  }
  const signatureUrl = typeof settings.signatureUrl === 'string' ? settings.signatureUrl.trim() : '';
  const stampUrl = typeof settings.stampUrl === 'string' ? settings.stampUrl.trim() : '';
  const specialDays = normalizeSpecialDays(settings.specialDays);
  const enabledWorkModes = normalizeEnabledWorkModes(settings.enabledWorkModes);
  const isHttpUrl = (value: string) => /^https?:\/\/\S+$/i.test(value);
  if (signatureUrl.length > 2000 || stampUrl.length > 2000) {
    return res.status(400).json({ success: false, message: 'URL tanda tangan atau cap digital terlalu panjang.' });
  }
  if ((signatureUrl && !isHttpUrl(signatureUrl)) || (stampUrl && !isHttpUrl(stampUrl))) {
    return res.status(400).json({ success: false, message: 'URL tanda tangan atau cap digital tidak valid.' });
  }

  try {
    await getPool().query(
      `INSERT INTO attendance_settings (id,start_time,late_limit_time,end_time,allow_checkout_start,work_days,office_location,late_point_penalty_per_minute,absent_point_penalty_per_day,max_leave_days_per_month,signature_url,stamp_url,special_days,enabled_work_modes,updated_by)
       VALUES ('global',?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE start_time=VALUES(start_time),late_limit_time=VALUES(late_limit_time),
       end_time=VALUES(end_time),allow_checkout_start=VALUES(allow_checkout_start),work_days=VALUES(work_days),
       office_location=VALUES(office_location),late_point_penalty_per_minute=VALUES(late_point_penalty_per_minute),
       absent_point_penalty_per_day=VALUES(absent_point_penalty_per_day),
       max_leave_days_per_month=VALUES(max_leave_days_per_month),
       signature_url=VALUES(signature_url),stamp_url=VALUES(stamp_url),
       special_days=VALUES(special_days),
       enabled_work_modes=VALUES(enabled_work_modes),
       updated_by=VALUES(updated_by)`,
      [settings.startTime, settings.lateLimitTime, settings.endTime, settings.allowCheckoutStart,
        JSON.stringify([...WORK_DAYS]), JSON.stringify({ ...location, lat, lng, radiusMeters }),
        latePointPenaltyPerMinute, absentPointPenaltyPerDay, maxLeaveDaysPerMonth, signatureUrl || null, stampUrl || null, JSON.stringify(specialDays), JSON.stringify(enabledWorkModes), req.user.id]
    );
    return res.json({ success: true, message: 'Pengaturan lokasi presensi berhasil disimpan.' });
  } catch (error: any) {
    console.error('[Attendance Settings Save Error]', error);
    return res.status(500).json({ success: false, message: 'Pengaturan lokasi presensi gagal disimpan ke database.' });
  }
});

appDataRouter.put('/attendance', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const input = req.body || {};
  const date = String(input.date || '');
  const timePattern = /^\d{2}:\d{2}(:\d{2})?$/;
  const checkInTime = input.checkInTime ? String(input.checkInTime) : null;
  const checkOutTime = input.checkOutTime ? String(input.checkOutTime) : null;
  const earlyLeave = input.earlyLeave === true || input.earlyLeave === 1 || input.earlyLeave === '1';
  const earlyLeaveReason = typeof input.earlyLeaveReason === 'string' ? input.earlyLeaveReason.trim().slice(0, 500) : '';
  const validStatuses = ['hadir', 'terlambat', 'izin', 'sakit', 'alpha'];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      (checkInTime && !timePattern.test(checkInTime)) ||
      (checkOutTime && !timePattern.test(checkOutTime)) ||
      !validStatuses.includes(input.status)) {
    return res.status(400).json({ success: false, message: 'Data presensi tidak valid.' });
  }

  let connection: PoolConnection | undefined;
  try {
    const targetUserId = user.role === 'trainee' ? user.id : String(input.userId || user.id);
    if (user.role === 'trainee' && !['hadir', 'terlambat'].includes(input.status)) {
      return res.status(403).json({ success: false, message: 'Peserta hanya dapat mencatat check-in dan check-out sendiri.' });
    }
    const pool = getPool();
    const [targetRows] = await pool.query<any[]>(
      'SELECT id,name,nim,role,kejuruan_id,kejuruan_name FROM users WHERE id = ? LIMIT 1',
      [targetUserId]
    );
    const target = targetRows[0];
    if (!target) return res.status(404).json({ success: false, message: 'Akun untuk record presensi tidak ditemukan.' });

    if (user.role === 'mentor' && target.id !== user.id) {
      const names = assignedProgramNames(user);
      const nameClause = normalizedNameClause('name', names);
      const [programRows] = await pool.query<any[]>(
        `SELECT id FROM kejuruan WHERE id = ? OR mentor_id = ?${nameClause ? ` OR ${nameClause}` : ''}`,
        [user.kejuruanId || '', user.id, ...names]
      );
      const programIds = new Set<string>([
        ...programRows.map((row: any) => String(row.id)),
        ...(user.kejuruanId ? [String(user.kejuruanId)] : []),
      ]);
      const belongsById = programIds.has(String(target.kejuruan_id || ''));
      const belongsByName = names.includes(String(target.kejuruan_name || '').trim().toLowerCase());
      if (target.role !== 'trainee' || (!belongsById && !belongsByName)) {
        return res.status(403).json({ success: false, message: 'Mentor tidak dapat mengubah presensi peserta di luar kejuruan binaannya.' });
      }
      // Batch selesai dibekukan untuk mentor; admin tetap boleh mengoreksi.
      const lock = await getCompletedBatchLock(pool, targetUserId, date);
      if (lock) return res.status(403).json({ success: false, message: lock.reason });
    }

    // Sesi presensi peserta dibatasi tanggal mulai absen dan saklar presensi
    // batch. Admin/mentor tetap dapat mengoreksi presensi historis.
    if (target.id === user.id) {
      const access = await getAttendanceAccess(pool, target.id, date);
      if (!access.allowed) {
        return res.status(403).json({ success: false, message: access.reason || 'Sesi presensi Anda sedang tidak aktif.' });
      }
    }
    connection = await pool.getConnection();
    await connection.beginTransaction();
    await connection.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [target.id]);
    const isReview = user.role === 'admin' || (user.role === 'mentor' && target.id !== user.id);
    const requestedVerification = ['verified', 'rejected'].includes(input.verificationStatus)
      ? input.verificationStatus
      : 'pending';
    const requestedMethod = String(input.verificationMethod || '').trim().toLowerCase();
    const isSystemGenerated = requestedMethod === 'system' || String(input.verifiedBy || '').trim() === 'Sistem';
    let verificationStatus = isReview ? requestedVerification : 'pending';
    let verificationMethod: 'gps_auto' | 'admin' | 'mentor' | 'system' | null = isReview && verificationStatus !== 'pending'
      ? (user.role === 'admin' ? 'admin' : 'mentor')
      : null;
    let verifiedBy = isReview && verificationStatus !== 'pending'
      ? `${user.name} (${user.role === 'admin' ? 'Admin' : 'Mentor'})`
      : null;
    let verifiedAt = verifiedBy ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;
    if (isSystemGenerated && isReview && verificationStatus === 'verified') {
      verificationMethod = 'system';
      verifiedBy = 'Sistem';
      verifiedAt = verifiedAt || `${getJakartaDateTime().date} ${getJakartaDateTime().time}`;
    }
    const coordinates = input.coordinates || {};
    const workMode = input.workMode === 'WFH' ? 'WFH' : input.workMode === 'WFA' ? 'WFA' : input.workMode === 'WFO' ? 'WFO' : null;
    const [existingRows] = await connection.query<any[]>(
      'SELECT * FROM attendance_records WHERE user_id = ? AND attendance_date = ? ORDER BY created_at ASC LIMIT 1',
      [target.id, date]
    );
    const existingRecord = existingRows[0];
    const { date: todayWib, time: currentTimeWib } = getJakartaDateTime();
    const requestedDay = new Date(`${date}T00:00:00Z`).getUTCDay();
    const currentDay = new Date(`${todayWib}T00:00:00Z`).getUTCDay();
    const [settingRows] = await connection.query<any[]>('SELECT special_days, enabled_work_modes FROM attendance_settings ORDER BY updated_at DESC LIMIT 1');
    const enabledWorkModes = normalizeEnabledWorkModes(settingRows[0]?.enabled_work_modes);
    const specialDay = parseSpecialDaysSetting(settingRows[0]?.special_days).find(day => day.date === date);
    if (specialDay && target.id === user.id && (checkInTime || checkOutTime) && !isReview) {
      await connection.rollback();
      const label = specialDay.type === 'libur' ? 'libur' : specialDay.type === 'cuti-bersama' ? 'cuti bersama' : 'tanpa kegiatan';
      return res.status(403).json({
        success: false,
        message: `Tanggal ini ditetapkan sebagai ${label}${specialDay.name ? ` (${specialDay.name})` : ''}. Presensi tidak diperlukan.`,
      });
    }
    if (target.id === user.id && checkInTime && !checkOutTime && !isReview && workMode && !enabledWorkModes.includes(workMode)) {
      await connection.rollback();
      return res.status(403).json({
        success: false,
        message: `Mode kerja ${workMode} tidak diaktifkan oleh admin. Pilih mode kerja yang tersedia.`,
      });
    }
    if (checkInTime && (requestedDay === 0 || requestedDay === 6) && !existingRecord?.check_in_time) {
      await connection.rollback();
      return res.status(403).json({
        success: false,
        message: 'Hari Sabtu dan Minggu merupakan hari libur. Presensi hanya dilakukan Senin sampai Jumat.',
      });
    }
    if (target.id === user.id && checkOutTime &&
        (requestedDay === 0 || requestedDay === 6 || currentDay === 0 || currentDay === 6)) {
      await connection.rollback();
      return res.status(403).json({
        success: false,
        message: 'Hari Sabtu dan Minggu merupakan hari libur. Presensi hanya dilakukan Senin sampai Jumat.',
      });
    }
    if (target.id === user.id && checkOutTime && !existingRecord?.check_in_time && !checkInTime) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Check-out tidak dapat dicatat sebelum check-in.' });
    }
    if (target.id === user.id && checkInTime) {
      if (date === todayWib && (currentDay === 0 || currentDay === 6)) {
        await connection.rollback();
        return res.status(403).json({
          success: false,
          message: 'Hari Sabtu dan Minggu merupakan hari libur. Presensi hanya dilakukan Senin sampai Jumat.',
        });
      }
      if (date !== todayWib && !existingRecord?.check_in_time) {
        await connection.rollback();
        return res.status(403).json({
          success: false,
          message: 'Check-in hanya dapat dicatat untuk tanggal hari ini.',
        });
      }
      if (date === todayWib && currentTimeWib >= '19:00:00' && !existingRecord?.check_in_time) {
        await connection.rollback();
        return res.status(403).json({
          success: false,
          message: 'Batas check-in hari ini sudah berakhir pukul 19.00 WIB.',
        });
      }
    }
    // Izin setengah hari yang disetujui memengaruhi sesi check-in: sesi pagi
    // berarti peserta baru boleh hadir siang (dan tidak dihitung terlambat),
    // sedangkan sesi siang berarti peserta harus hadir pada sesi pagi.
    const [halfDayLeaveRows] = await connection.query<any[]>(
      `SELECT half_day_session FROM leave_requests
       WHERE user_id = ? AND status = 'approved' AND half_day = 1
         AND start_date <= ? AND end_date >= ? LIMIT 1`,
      [target.id, date, date]
    );
    const halfDayLeaveSession = halfDayLeaveRows[0]?.half_day_session || null;
    if (target.id === user.id && checkInTime && !existingRecord?.check_in_time && halfDayLeaveSession) {
      if (halfDayLeaveSession === 'pagi' && currentTimeWib < '12:00:00') {
        await connection.rollback();
        return res.status(403).json({
          success: false,
          message: 'Anda memiliki izin sesi pagi. Check-in dapat dilakukan mulai sesi siang (12.00 WIB).',
        });
      }
      if (halfDayLeaveSession === 'siang' && currentTimeWib >= '12:00:00') {
        await connection.rollback();
        return res.status(403).json({
          success: false,
          message: 'Anda memiliki izin sesi siang. Check-in hanya dapat dilakukan pada sesi pagi.',
        });
      }
    }
    const halfDayLateExempted = target.id === user.id && halfDayLeaveSession === 'pagi';

    // Penalti keterlambatan memakai check-in efektif (request ini atau yang sudah
    // tersimpan) supaya retry tidak menghitung poin dua kali.
    const penaltySettings = await loadPenaltySettings(connection);
    const isSelfCheckIn = target.id === user.id && !!checkInTime && !checkOutTime && !existingRecord?.check_in_time;
    // WFO dengan koordinat di dalam radius kantor langsung terverifikasi.
    // WFH dan WFO di luar radius tetap mengikuti verifikasi manual mentor/admin.
    if (isSelfCheckIn && !isReview && workMode === 'WFO') {
      const lat = Number(coordinates.lat);
      const lng = Number(coordinates.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: 'Koordinat lokasi WFO tidak valid. Aktifkan GPS lalu coba check-in kembali.',
        });
      }
      const officeLocation = await loadOfficeLocation(connection);
      const distance = distanceInMeters({ lat, lng }, officeLocation);
      if (distance > officeLocation.radiusMeters) {
        await connection.rollback();
        return res.status(403).json({
          success: false,
          message: `Lokasi Anda sekitar ${Math.round(distance)} m dari ${officeLocation.name}. Presensi WFO hanya dapat dilakukan dalam radius ${officeLocation.radiusMeters} m.`,
        });
      }
      verificationStatus = 'verified';
      verificationMethod = 'gps_auto';
      verifiedBy = 'Sistem (GPS otomatis)';
      verifiedAt = `${todayWib} ${currentTimeWib}`;
    }
    const isSelfCheckOut = target.id === user.id && !!checkOutTime;
    const effectiveCheckInTime = isSelfCheckIn ? currentTimeWib : checkInTime;
    const effectiveCheckOutTime = isSelfCheckOut ? currentTimeWib : checkOutTime;
    const effectiveEarlyLeave = isSelfCheckOut
      ? (effectiveCheckOutTime || '').slice(0, 8) < '15:00:00'
      : earlyLeave;
    const effectiveEarlyLeaveReason = isSelfCheckOut
      ? (effectiveEarlyLeave ? earlyLeaveReason : '')
      : earlyLeaveReason;
    if (isSelfCheckOut && !isReview && effectiveEarlyLeave && !effectiveEarlyLeaveReason) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: 'Alasan pulang lebih awal wajib diisi untuk check-out sebelum pukul 15.00 WIB.',
      });
    }
    const effectiveStatus = isSelfCheckIn
      ? (halfDayLateExempted || !isLateCheckIn(penaltySettings.lateLimitTime, effectiveCheckInTime) ? 'hadir' : 'terlambat')
      : input.status;
    const latePenalty = computeLatePenalty(penaltySettings, {
      role: target.role,
      status: effectiveStatus,
      checkInTime: effectiveCheckInTime || existingRecord?.check_in_time || null,
    });
    // A retry or stale browser state must never replace the original check-in
    // time or agenda. Return the persisted row as the source of truth.
    if (existingRecord && target.id === user.id && checkInTime && !checkOutTime && existingRecord.check_in_time) {
      await connection.rollback();
      return res.json({
        success: true,
        duplicate: true,
        message: 'Check-in hari ini sudah tercatat.',
        attendanceRecord: mapAttendance(existingRecord),
      });
    }
    // Old deterministic IDs (`att-<user>-<date>`) can collide with legacy
    // records. The database's UNIQUE(user_id, attendance_date) is the proper
    // idempotency key; use an unrelated random primary key for new rows.
    const id = existingRecord?.id || `att-${randomUUID()}`;
    const canWriteReview = isReview ? 1 : 0;
    // Baris lama tanpa check-in (mis. record izin/alpha) juga perlu di-upgrade
    // menjadi terverifikasi saat check-in WFO di dalam radius kantor.
    const canWriteAutoVerification = isSelfCheckIn && verificationStatus === 'verified' && (verificationMethod === 'gps_auto' || Boolean(verifiedBy?.startsWith('Sistem'))) ? 1 : 0;
    const canWriteVerification = canWriteReview || canWriteAutoVerification;
    const protectExistingCheckIn = target.id === user.id && !!checkInTime && !checkOutTime;
    const correctionReasonValue = isReview && typeof input.correctionReason === 'string' && input.correctionReason.trim()
      ? input.correctionReason.trim().slice(0, 500)
      : null;
    const [writeResult] = await connection.query<any>(
      `INSERT INTO attendance_records (
        id,user_id,user_name,user_nim,user_role,kejuruan_id,kejuruan_name,attendance_date,
        check_in_time,check_out_time,status,verification_status,verification_method,verified_by,verified_at,
        location,latitude,longitude,notes,photo_url,rejection_reason,correction_reason,work_mode,late_minutes,late_penalty_points,
        early_leave,early_leave_reason
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE
        notes=${protectExistingCheckIn ? 'IF(check_in_time IS NULL,VALUES(notes),notes)' : 'VALUES(notes)'},
        work_mode=${protectExistingCheckIn ? 'IF(check_in_time IS NULL,COALESCE(VALUES(work_mode),work_mode),COALESCE(work_mode,VALUES(work_mode)))' : 'COALESCE(VALUES(work_mode),work_mode)'},
        check_in_time=COALESCE(VALUES(check_in_time),check_in_time),
        check_out_time=COALESCE(VALUES(check_out_time),check_out_time),
        status=VALUES(status),location=VALUES(location),latitude=VALUES(latitude),
        longitude=VALUES(longitude),photo_url=VALUES(photo_url),
        late_minutes=VALUES(late_minutes),late_penalty_points=VALUES(late_penalty_points),
        early_leave=IF(VALUES(check_out_time) IS NOT NULL, VALUES(early_leave), early_leave),
        early_leave_reason=IF(VALUES(check_out_time) IS NOT NULL, VALUES(early_leave_reason), early_leave_reason),
        verification_status=IF(?,VALUES(verification_status),verification_status),
        verification_method=IF(?,VALUES(verification_method),verification_method),
        verified_by=IF(?,VALUES(verified_by),verified_by),verified_at=IF(?,VALUES(verified_at),verified_at),
        rejection_reason=IF(?,VALUES(rejection_reason),rejection_reason),
        correction_reason=IF(?,VALUES(correction_reason),correction_reason)`,
      [
        id,target.id,target.name,target.nim,target.role,target.kejuruan_id || null,target.kejuruan_name || 'Umum',date,
        effectiveCheckInTime,effectiveCheckOutTime,effectiveStatus,verificationStatus,verificationMethod,verifiedBy,verifiedAt,
        input.location || null,coordinates.lat ?? null,coordinates.lng ?? null,input.notes || null,input.photoUrl || null,
        isReview ? input.rejectionReason || null : null,correctionReasonValue,workMode,
        latePenalty.lateMinutes, latePenalty.latePenaltyPoints,
        effectiveEarlyLeave ? 1 : 0, effectiveEarlyLeaveReason || null,
        canWriteVerification,canWriteVerification,canWriteVerification,canWriteVerification,canWriteReview,canWriteReview,
      ]
    );
    // Read back by primary key first so the response identifies the exact row
    // affected by INSERT/ON DUPLICATE KEY, even when an older row uses a
    // non-canonical ID. Fall back to the natural key for concurrent upserts.
    let [savedRows] = await connection.query<any[]>('SELECT * FROM attendance_records WHERE id = ? LIMIT 1', [id]);
    if (!savedRows[0]) {
      [savedRows] = await connection.query<any[]>(
        'SELECT * FROM attendance_records WHERE user_id = ? AND attendance_date = ? LIMIT 1',
        [target.id, date]
      );
    }
    if (!savedRows[0]) {
      const affectedRows = writeResult?.affectedRows ?? 'unknown';
      throw new Error(`Presensi tidak ditemukan setelah simpan (user=${target.id}, date=${date}, id=${id}, affectedRows=${affectedRows}).`);
    }
    if (String(savedRows[0].user_id) !== String(target.id) || dateText(savedRows[0].attendance_date) !== date) {
      throw new Error(`Record hasil simpan tidak cocok dengan pemilik/tanggal request (user=${target.id}, date=${date}, id=${id}).`);
    }
    const saved = savedRows[0];
    const auditBefore = existingRecord ? {
      status: existingRecord.status,
      verificationStatus: existingRecord.verification_status,
      verificationMethod: existingRecord.verification_method,
      checkInTime: existingRecord.check_in_time || null,
      checkOutTime: existingRecord.check_out_time || null,
      workMode: existingRecord.work_mode || null,
      notes: existingRecord.notes || null,
      earlyLeave: Boolean(existingRecord.early_leave),
      earlyLeaveReason: existingRecord.early_leave_reason || null,
      rejectionReason: existingRecord.rejection_reason || null,
      correctionReason: existingRecord.correction_reason || null,
      verifiedBy: existingRecord.verified_by || null,
    } : null;
    const auditAfter = {
      status: saved.status,
      verificationStatus: saved.verification_status,
      verificationMethod: saved.verification_method,
      checkInTime: saved.check_in_time || null,
      checkOutTime: saved.check_out_time || null,
      workMode: saved.work_mode || null,
      notes: saved.notes || null,
      earlyLeave: Boolean(saved.early_leave),
      earlyLeaveReason: saved.early_leave_reason || null,
      rejectionReason: saved.rejection_reason || null,
      correctionReason: saved.correction_reason || null,
      verifiedBy: saved.verified_by || null,
    };
    const auditAction = !existingRecord
      ? (isSelfCheckIn ? 'check_in' : 'create')
      : isReview
        ? 'review'
        : isSelfCheckOut
          ? 'check_out'
          : isSelfCheckIn
            ? 'check_in'
            : 'correction';
    const auditReason = typeof input.correctionReason === 'string' && input.correctionReason.trim()
      ? input.correctionReason.trim().slice(0, 500)
      : typeof input.rejectionReason === 'string' && input.rejectionReason.trim()
        ? input.rejectionReason.trim().slice(0, 500)
        : null;
    try {
      await connection.query(
        `INSERT INTO attendance_audit_logs
          (id, attendance_record_id, user_id, attendance_date, actor_id, actor_name, actor_role, action, before_json, after_json, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `alog-${randomUUID()}`,
          String(saved.id),
          String(saved.user_id),
          date,
          user.id,
          user.name,
          user.role,
          auditAction,
          auditBefore ? JSON.stringify(auditBefore) : null,
          JSON.stringify(auditAfter),
          auditReason,
          new Date().toISOString(),
        ]
      );
    } catch (auditError) {
      console.warn('[Attendance Audit] Gagal mencatat audit log:', auditError);
    }
    await connection.commit();
    return res.json({
      success: true,
      message: 'Presensi berhasil disimpan.',
      attendanceRecord: mapAttendance(saved),
    });
  } catch (error: any) {
    if (connection) await connection.rollback();
    console.error('[Attendance Save Error]', error);
    return res.status(500).json({ success: false, message: 'Presensi gagal disimpan ke database.', error: error.message });
  } finally {
    connection?.release();
  }
});

appDataRouter.get('/attendance/:id/audits', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const attendanceId = String(req.params.id || '').trim();
  if (!attendanceId) return res.status(400).json({ success: false, message: 'ID presensi tidak valid.' });
  try {
    const pool = getPool();
    const [recordRows] = await pool.query<any[]>('SELECT * FROM attendance_records WHERE id = ? LIMIT 1', [attendanceId]);
    const record = recordRows[0];
    if (!record) return res.status(404).json({ success: false, message: 'Data presensi tidak ditemukan.' });
    if (user.role === 'trainee' && String(record.user_id) !== String(user.id)) {
      return res.status(403).json({ success: false, message: 'Anda tidak memiliki akses ke riwayat presensi ini.' });
    }
    if (user.role === 'mentor' && String(record.kejuruan_id || '') !== String(user.kejuruanId || '')) {
      return res.status(403).json({ success: false, message: 'Anda tidak memiliki akses ke riwayat presensi ini.' });
    }
    const [rows] = await pool.query<any[]>(
      'SELECT * FROM attendance_audit_logs WHERE attendance_record_id = ? ORDER BY created_at DESC LIMIT 100',
      [attendanceId]
    );
    const audits = rows.map((row: any) => {
      let beforeJson = row.before_json;
      let afterJson = row.after_json;
      try { if (typeof beforeJson === 'string') beforeJson = JSON.parse(beforeJson); } catch { /* keep as-is */ }
      try { if (typeof afterJson === 'string') afterJson = JSON.parse(afterJson); } catch { /* keep as-is */ }
      return {
        id: row.id,
        attendanceRecordId: row.attendance_record_id,
        userId: row.user_id,
        attendanceDate: dateText(row.attendance_date),
        actorId: row.actor_id || undefined,
        actorName: row.actor_name || undefined,
        actorRole: row.actor_role || undefined,
        action: row.action,
        before: beforeJson || undefined,
        after: afterJson || undefined,
        reason: row.reason || undefined,
        createdAt: dateTimeText(row.created_at),
      };
    });
    return res.json({ success: true, audits });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal memuat riwayat audit presensi.', error: error.message });
  }
});

appDataRouter.patch('/attendance/:id/cancel-approval', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Hanya admin yang dapat membatalkan persetujuan presensi.' });
  }
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if (!reason) return res.status(400).json({ success: false, message: 'Alasan pembatalan persetujuan wajib diisi.' });

  let connection: PoolConnection | undefined;
  try {
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query<any[]>('SELECT * FROM attendance_records WHERE id = ? LIMIT 1 FOR UPDATE', [req.params.id]);
    const record = rows[0];
    if (!record) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Data presensi tidak ditemukan.' });
    }
    const beforeStatus = String(record.verification_status || 'pending');
    if (!['verified', 'rejected'].includes(beforeStatus)) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Hanya presensi yang sudah disetujui/ditolak yang dapat dibatalkan persetujuannya.' });
    }

    const note = `[Persetujuan dibatalkan admin] ${reason}`;
    await connection.query(
      `UPDATE attendance_records
       SET verification_status = 'pending',
           verification_method = NULL,
           verified_by = NULL,
           verified_at = NULL,
           rejection_reason = NULL,
           correction_reason = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [note, record.id]
    );
    const [updatedRows] = await connection.query<any[]>('SELECT * FROM attendance_records WHERE id = ? LIMIT 1', [record.id]);
    const updated = updatedRows[0];

    try {
      await connection.query(
        `INSERT INTO attendance_audit_logs
          (id, attendance_record_id, user_id, attendance_date, actor_id, actor_name, actor_role, action, before_json, after_json, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `alog-${randomUUID()}`,
          String(record.id),
          String(record.user_id),
          dateText(record.attendance_date),
          user.id,
          user.name,
          user.role,
          'cancel_approval',
          JSON.stringify({ verification_status: record.verification_status, verification_method: record.verification_method, verified_by: record.verified_by, verified_at: record.verified_at, status: record.status }),
          JSON.stringify({ verification_status: updated.verification_status, verification_method: updated.verification_method, verified_by: updated.verified_by, verified_at: updated.verified_at, status: updated.status }),
          reason,
          new Date().toISOString(),
        ]
      );
    } catch (auditError) {
      console.warn('[Attendance Audit] Gagal mencatat audit pembatalan persetujuan:', auditError);
    }

    await connection.commit();

    // Best-effort: simpan notifikasi in-app supaya aksi terlihat di aplikasi juga,
    // lalu kirim push hanya bila notifikasi berhasil tersimpan.
    let attendanceCancelNotificationSaved = false;
    try {
      const saved2 = await createInboxNotification(getPool(), {
        id: `attendance-${record.id}-cancel-approval`,
        userId: String(record.user_id),
        title: 'Persetujuan presensi dibatalkan',
        body: `Persetujuan presensi tanggal ${dateText(record.attendance_date)} dibatalkan oleh ${user.name}. Alasan: ${reason}`,
        tone: 'warning',
        tab: 'rekap',
        payload: { attendanceRecordId: String(record.id), reason },
      });
      attendanceCancelNotificationSaved = Boolean(saved2);
    } catch (notifyError) {
      console.warn('[Attendance] Gagal menyimpan notifikasi cancel-approval presensi:', notifyError);
    }
    if (attendanceCancelNotificationSaved) {
      await sendPushToUser(String(record.user_id), {
        title: 'Persetujuan presensi dibatalkan',
        body: `Persetujuan presensi tanggal ${dateText(record.attendance_date)} dibatalkan oleh ${user.name}. Alasan: ${reason}`,
        url: '/?tab=rekap',
        tag: `attendance-${record.id}-cancel-approval`,
      }).catch((pushError) => console.warn('[Attendance] Push cancel-approval gagal:', pushError));
    }

    return res.json({ success: true, message: 'Persetujuan presensi berhasil dibatalkan.', attendanceRecord: mapAttendance(updated) });
  } catch (error: any) {
    if (connection) await connection.rollback();
    return res.status(500).json({ success: false, message: 'Gagal membatalkan persetujuan presensi.', error: error.message });
  } finally {
    connection?.release();
  }
});

appDataRouter.patch('/daily-reports/:id/review', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (!['mentor', 'admin'].includes(user.role)) {
    return res.status(403).json({ success: false, message: 'Hanya mentor atau admin yang dapat meninjau laporan.' });
  }
  const { status, reviewNotes } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ success: false, message: 'Status review tidak valid.' });
  }
  try {
    const pool = getPool();
    const [rows] = await pool.query<any[]>('SELECT * FROM daily_reports WHERE id = ? LIMIT 1', [req.params.id]);
    const report = rows[0];
    if (!report) return res.status(404).json({ success: false, message: 'Laporan harian tidak ditemukan.' });
    if (user.role === 'mentor') {
      const programNames = assignedProgramNames(user);
      const matchesProgram = String(report.kejuruan_id || '') === String(user.kejuruanId || '') ||
        programNames.includes(String(report.kejuruan_name || '').trim().toLowerCase());
      if (!matchesProgram) return res.status(403).json({ success: false, message: 'Review hanya dapat dilakukan untuk laporan pada kejuruan Anda.' });
    }
    const notes = String(reviewNotes || '').trim().slice(0, 2000);
    await pool.query(
      'UPDATE daily_reports SET status = ?, reviewed_by = ?, reviewed_at = NOW(), review_notes = ? WHERE id = ?',
      [status, String(user.name || 'Mentor').slice(0, 64), notes, req.params.id]
    );
    const [savedRows] = await pool.query<any[]>('SELECT * FROM daily_reports WHERE id = ? LIMIT 1', [req.params.id]);
    const saved = savedRows[0];
    if (!saved) return res.status(500).json({ success: false, message: 'Review tersimpan tetapi hasilnya gagal dibaca ulang.' });
    const reportDateLabel = String(saved.report_date || '').slice(0, 10);
    // Best-effort: simpan notifikasi in-app supaya hasil review terlihat di aplikasi juga.
    let dailyReportReviewNotificationSaved = false;
    try {
      const saved2 = await createInboxNotification(getPool(), {
        id: `report-${saved.id}`,
        userId: String(saved.trainee_id || ''),
        title: status === 'approved' ? 'Laporan harian disetujui' : 'Laporan harian ditolak',
        body: status === 'approved'
          ? `Laporan tanggal ${reportDateLabel} disetujui oleh ${user.name || 'mentor'}.`
          : `Laporan tanggal ${reportDateLabel} ditolak.${notes ? ` Catatan: ${notes}` : ''}`,
        tone: status === 'approved' ? 'success' : 'warning',
        tab: 'laporan-harian',
        payload: { reportId: String(saved.id), status, notes },
      });
      dailyReportReviewNotificationSaved = Boolean(saved2);
    } catch (notifyError) {
      console.warn('[Daily Report] Gagal menyimpan notifikasi review laporan harian:', notifyError);
    }
    if (dailyReportReviewNotificationSaved) {
      await sendPushToUser(String(saved.trainee_id || ''), {
        title: status === 'approved' ? 'Laporan harian disetujui' : 'Laporan harian ditolak',
        body: status === 'approved'
          ? `Laporan tanggal ${reportDateLabel} disetujui oleh ${user.name || 'mentor'}.`
          : `Laporan tanggal ${reportDateLabel} ditolak.${notes ? ` Catatan: ${notes}` : ''}`,
        url: '/?tab=laporan-harian',
        tag: `report-${saved.id}`,
      });
    }
    return res.json({ success: true, message: 'Review laporan harian berhasil disimpan.', report: mapReport(saved) });
  } catch (error: any) {
    console.error('[Daily Report Review Error]', error);
    return res.status(500).json({ success: false, message: 'Review laporan harian gagal disimpan ke TiDB.' });
  }
});

appDataRouter.post('/daily-reports', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (user.role !== 'trainee') return res.status(403).json({ success: false, message: 'Hanya peserta yang dapat mengirim laporan.' });
  const report = req.body || {};
  const reportDate = dateValue(report.date);
  const description = String(report.description || '').trim();
  if (!reportDate || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || !description) {
    return res.status(400).json({ success: false, message: 'Tanggal dan catatan laporan wajib diisi.' });
  }
  try {
    const pool = getPool();
    const [existingRows] = await pool.query<any[]>(
      'SELECT * FROM daily_reports WHERE trainee_id = ? AND report_date = ? LIMIT 1', [user.id, reportDate]
    );
    const existing = existingRows[0];
    if (existing && existing.status !== 'rejected') {
      return res.status(409).json({ success: false, message: 'Kamu sudah mengumpulkan laporan untuk tanggal ini.' });
    }
    const submittedAt = new Date().toISOString();
    if (existing) {
      await pool.query(
        `UPDATE daily_reports SET description = ?, photo_url = ?, photo_name = ?, submission_link = ?, status = 'pending', submitted_at = ?, reviewed_by = NULL, reviewed_at = NULL, review_notes = NULL WHERE id = ? AND trainee_id = ? AND status = 'rejected'`,
        [description, report.photoUrl || null, report.photoName || null, report.submissionLink || null, dateTimeValue(submittedAt), existing.id, user.id]
      );
    } else {
      await pool.query(
        `INSERT INTO daily_reports (id,trainee_id,trainee_name,trainee_nim,trainee_avatar,kejuruan_id,kejuruan_name,report_date,description,photo_url,photo_name,submission_link,status,submitted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'pending',?)`,
        [String(report.id || randomUUID()), user.id, user.name, user.nim || '', user.avatar || null, user.kejuruanId || null, user.kejuruanName || null, reportDate, description, report.photoUrl || null, report.photoName || null, report.submissionLink || null, dateTimeValue(submittedAt)]
      );
    }
    const [savedRows] = await pool.query<any[]>(
      'SELECT * FROM daily_reports WHERE trainee_id = ? AND report_date = ? LIMIT 1', [user.id, reportDate]
    );
    const saved = savedRows[0];
    if (!saved) return res.status(500).json({ success: false, message: 'Laporan tersimpan tetapi gagal dibaca ulang.' });
    return res.json({ success: true, message: existing ? 'Laporan berhasil diperbarui dan dikirim kembali ke mentor.' : 'Laporan harian berhasil dikirim ke mentor!', report: mapReport(saved) });
  } catch (error: any) {
    console.error('[Daily Report Submit Error]', error);
    return res.status(500).json({ success: false, message: 'Laporan harian gagal disimpan ke TiDB.' });
  }
});

appDataRouter.get('/mentor-daily-reports', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (!['mentor', 'admin'].includes(req.user!.role)) {
    return res.status(403).json({ success: false, message: 'Hanya admin dan mentor yang dapat melihat laporan mentor.' });
  }
  try {
    const [rows] = await getPool().query<any[]>(
      'SELECT * FROM mentor_daily_reports ORDER BY report_date DESC, submitted_at DESC'
    );
    return res.json({ success: true, reports: rows.map(mapMentorReport) });
  } catch (error: any) {
    console.error('[Mentor Daily Reports Load Error]', error);
    return res.status(500).json({ success: false, message: 'Laporan harian mentor gagal dimuat.' });
  }
});

appDataRouter.post('/mentor-daily-reports', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (user.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor yang dapat mengirim laporan harian.' });
  }

  const input = req.body || {};
  const reportDate = String(input.date || '');
  const activities = String(input.activities || '').trim();
  const achievements = String(input.achievements || '').trim();
  const obstacles = String(input.obstacles || '').trim();
  const nextPlan = String(input.nextPlan || '').trim();
  const dateParts = reportDate.split('-').map(Number);
  const parsedDate = dateParts.length === 3 ? new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])) : null;
  const isValidDate = /^\d{4}-\d{2}-\d{2}$/.test(reportDate) && parsedDate !== null &&
    parsedDate.getUTCFullYear() === dateParts[0] &&
    parsedDate.getUTCMonth() === dateParts[1] - 1 &&
    parsedDate.getUTCDate() === dateParts[2];

  if (!isValidDate || reportDate > getJakartaDateTime().date || !activities ||
      [activities, achievements, obstacles, nextPlan].some(value => value.length > 10000)) {
    return res.status(400).json({ success: false, message: 'Tanggal laporan harus valid dan tidak di masa depan; kegiatan wajib diisi (maksimal 10.000 karakter per bagian).' });
  }

  const submittedAt = new Date().toISOString();
  const reportId = randomUUID();
  try {
    await getPool().query(
      `INSERT INTO mentor_daily_reports
       (id, mentor_id, mentor_name, mentor_nim, kejuruan_id, kejuruan_name, report_date, activities, achievements, obstacles, next_plan, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [reportId, user.id, user.name, user.nim || '', user.kejuruanId || null, user.kejuruanName || null,
        reportDate, activities, achievements, obstacles, nextPlan, dateTimeValue(submittedAt)]
    );
    const [rows] = await getPool().query<any[]>(
      'SELECT * FROM mentor_daily_reports WHERE mentor_id = ? AND report_date = ? LIMIT 1',
      [user.id, reportDate]
    );
    const saved = rows[0];
    if (!saved) return res.status(500).json({ success: false, message: 'Laporan tersimpan tetapi gagal dibaca ulang.' });
    return res.json({ success: true, message: 'Laporan harian mentor berhasil disimpan.', report: mapMentorReport(saved) });
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Laporan untuk tanggal ini sudah ada. Gunakan tombol Edit untuk memperbaruinya.' });
    }
    console.error('[Mentor Daily Report Save Error]', error);
    return res.status(500).json({ success: false, message: 'Laporan harian mentor gagal disimpan.' });
  }
});

appDataRouter.patch('/mentor-daily-reports/:id', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (user.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor yang dapat mengubah laporan miliknya.' });
  }

  const input = req.body || {};
  const reportDate = String(input.date || '');
  const activities = String(input.activities || '').trim();
  const achievements = String(input.achievements || '').trim();
  const obstacles = String(input.obstacles || '').trim();
  const nextPlan = String(input.nextPlan || '').trim();
  const dateParts = reportDate.split('-').map(Number);
  const parsedDate = dateParts.length === 3 ? new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])) : null;
  const isValidDate = /^\d{4}-\d{2}-\d{2}$/.test(reportDate) && parsedDate !== null &&
    parsedDate.getUTCFullYear() === dateParts[0] &&
    parsedDate.getUTCMonth() === dateParts[1] - 1 &&
    parsedDate.getUTCDate() === dateParts[2];

  if (!isValidDate || reportDate > getJakartaDateTime().date || !activities ||
      [activities, achievements, obstacles, nextPlan].some(value => value.length > 10000)) {
    return res.status(400).json({ success: false, message: 'Tanggal laporan harus valid dan tidak di masa depan; kegiatan wajib diisi (maksimal 10.000 karakter per bagian).' });
  }

  try {
    const [result]: any = await getPool().query(
      `UPDATE mentor_daily_reports
       SET report_date = ?, activities = ?, achievements = ?, obstacles = ?, next_plan = ?, submitted_at = ?
       WHERE id = ? AND mentor_id = ?`,
      [reportDate, activities, achievements, obstacles, nextPlan, dateTimeValue(new Date().toISOString()), req.params.id, user.id]
    );
    if (!result.affectedRows) {
      const [rows] = await getPool().query<any[]>(
        'SELECT id FROM mentor_daily_reports WHERE id = ? AND mentor_id = ? LIMIT 1',
        [req.params.id, user.id]
      );
      if (!rows.length) return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan atau bukan milik Anda.' });
    }
    const [savedRows] = await getPool().query<any[]>(
      'SELECT * FROM mentor_daily_reports WHERE id = ? AND mentor_id = ? LIMIT 1',
      [req.params.id, user.id]
    );
    const saved = savedRows[0];
    if (!saved) return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan atau bukan milik Anda.' });
    return res.json({ success: true, message: 'Laporan harian mentor berhasil diperbarui.', report: mapMentorReport(saved) });
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Anda sudah memiliki laporan untuk tanggal tersebut.' });
    }
    console.error('[Mentor Daily Report Update Error]', error);
    return res.status(500).json({ success: false, message: 'Laporan harian mentor gagal diperbarui.' });
  }
});

appDataRouter.delete('/mentor-daily-reports/:id', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (user.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor yang dapat menghapus laporan miliknya.' });
  }
  try {
    const [result]: any = await getPool().query(
      'DELETE FROM mentor_daily_reports WHERE id = ? AND mentor_id = ?',
      [req.params.id, user.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: 'Laporan tidak ditemukan atau bukan milik Anda.' });
    }
    return res.json({ success: true, message: 'Laporan harian berhasil dihapus.' });
  } catch (error: any) {
    console.error('[Mentor Daily Report Delete Error]', error);
    return res.status(500).json({ success: false, message: 'Laporan harian mentor gagal dihapus.' });
  }
});

appDataRouter.post('/schedules', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (!['admin', 'mentor'].includes(user.role)) {
    return res.status(403).json({ success: false, message: 'Hanya admin dan mentor yang dapat membuat jadwal kegiatan.' });
  }

  const input = req.body || {};
  const title = String(input.title || '').trim();
  const description = String(input.description || '').trim();
  const location = String(input.location || '').trim();
  const category = String(input.category || 'kegiatan');
  const audience = String(input.audience || 'peserta');
  const date = scheduleDateValue(input.date);
  const startTime = scheduleTimeValue(input.startTime);
  const endTime = input.endTime ? scheduleTimeValue(input.endTime) : null;
  const today = getJakartaDateTime().date;

  if (!title || title.length > 200 || description.length > 5000 || location.length > 255 ||
      !SCHEDULE_CATEGORIES.includes(category) || !SCHEDULE_AUDIENCES.includes(audience) ||
      !date || date < today ||
      !startTime || (input.endTime && !endTime) || (endTime && endTime < startTime)) {
    return res.status(400).json({
      success: false,
      message: 'Judul, tanggal, dan jam mulai wajib valid; tanggal tidak boleh di masa lalu dan jam selesai tidak boleh sebelum jam mulai.',
    });
  }

  let kejuruanId = String(input.kejuruanId || '').trim();
  if (user.role === 'mentor') {
    if (!user.kejuruanId) {
      return res.status(403).json({ success: false, message: 'Akun mentor belum memiliki kejuruan binaan.' });
    }
    if (kejuruanId && kejuruanId !== String(user.kejuruanId)) {
      return res.status(403).json({ success: false, message: 'Mentor hanya dapat membuat jadwal untuk kejuruan yang ditugaskan.' });
    }
    kejuruanId = String(user.kejuruanId);
  }

  try {
    const pool = getPool();
    let kejuruanName: string | null = null;
    if (kejuruanId) {
      const [programRows] = await pool.query<any[]>('SELECT name FROM kejuruan WHERE id = ? LIMIT 1', [kejuruanId]);
      if (!programRows[0]) {
        return res.status(400).json({ success: false, message: 'Kejuruan untuk jadwal ini tidak ditemukan.' });
      }
      kejuruanName = String(programRows[0].name);
    }

    const id = `sch-${randomUUID()}`;
    const createdAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
    await pool.query(
      `INSERT INTO activity_schedules
       (id, title, description, schedule_date, start_time, end_time, location, category,
        audience, kejuruan_id, kejuruan_name, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, title, description || null, date, `${startTime}:00`, endTime ? `${endTime}:00` : null,
        location || null, category, audience, kejuruanId || null, kejuruanName, user.id, user.name, createdAt]
    );
    const [savedRows] = await pool.query<any[]>('SELECT * FROM activity_schedules WHERE id = ? LIMIT 1', [id]);
    const saved = savedRows[0];
    if (!saved) return res.status(500).json({ success: false, message: 'Jadwal tersimpan tetapi gagal dibaca ulang.' });
    return res.status(201).json({ success: true, message: 'Jadwal kegiatan berhasil ditambahkan.', schedule: mapSchedule(saved) });
  } catch (error: any) {
    console.error('[Schedule Create Error]', error);
    return res.status(500).json({ success: false, message: 'Jadwal kegiatan gagal disimpan ke database.' });
  }
});

appDataRouter.patch('/schedules/:id', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (!['admin', 'mentor'].includes(user.role)) {
    return res.status(403).json({ success: false, message: 'Hanya admin dan mentor yang dapat mengubah jadwal kegiatan.' });
  }

  try {
    const pool = getPool();
    const [rows] = await pool.query<any[]>('SELECT * FROM activity_schedules WHERE id = ? LIMIT 1', [req.params.id]);
    const existing = rows[0];
    if (!existing) return res.status(404).json({ success: false, message: 'Jadwal kegiatan tidak ditemukan.' });
    if (user.role === 'mentor' &&
        String(existing.created_by) !== String(user.id) &&
        String(existing.kejuruan_id || '') !== String(user.kejuruanId || '')) {
      return res.status(403).json({ success: false, message: 'Anda tidak dapat mengubah jadwal di luar kejuruan binaan.' });
    }

    const input = req.body || {};
    const title = input.title === undefined ? String(existing.title) : String(input.title || '').trim();
    const description = input.description === undefined ? String(existing.description || '') : String(input.description || '').trim();
    const location = input.location === undefined ? String(existing.location || '') : String(input.location || '').trim();
    const category = input.category === undefined ? String(existing.category) : String(input.category || 'kegiatan');
    const audience = input.audience === undefined
      ? String(existing.audience || 'peserta')
      : String(input.audience || 'peserta');
    const date = scheduleDateValue(input.date === undefined ? dateText(existing.schedule_date) : input.date);
    const startTime = scheduleTimeValue(input.startTime === undefined ? timeText(existing.start_time) : input.startTime);
    const endTime = input.endTime === undefined
      ? (timeText(existing.end_time) || null)
      : input.endTime ? scheduleTimeValue(input.endTime) : null;
    let kejuruanId = input.kejuruanId === undefined
      ? String(existing.kejuruan_id || '')
      : String(input.kejuruanId || '').trim();

    if (user.role === 'mentor') {
      if (!user.kejuruanId) {
        return res.status(403).json({ success: false, message: 'Akun mentor belum memiliki kejuruan binaan.' });
      }
      if (kejuruanId && kejuruanId !== String(user.kejuruanId)) {
        return res.status(403).json({ success: false, message: 'Mentor hanya dapat mengatur jadwal untuk kejuruan yang ditugaskan.' });
      }
      kejuruanId = String(user.kejuruanId);
    }

    if (!title || title.length > 200 || description.length > 5000 || location.length > 255 ||
        !SCHEDULE_CATEGORIES.includes(category) || !SCHEDULE_AUDIENCES.includes(audience) ||
        !date || !startTime ||
        (input.endTime && !endTime) || (endTime && endTime < startTime)) {
      return res.status(400).json({
        success: false,
        message: 'Judul, tanggal, dan jam mulai wajib valid; jam selesai tidak boleh sebelum jam mulai.',
      });
    }

    let kejuruanName: string | null = null;
    if (kejuruanId) {
      const [programRows] = await pool.query<any[]>('SELECT name FROM kejuruan WHERE id = ? LIMIT 1', [kejuruanId]);
      if (!programRows[0]) {
        return res.status(400).json({ success: false, message: 'Kejuruan untuk jadwal ini tidak ditemukan.' });
      }
      kejuruanName = String(programRows[0].name);
    }

    await pool.query(
      `UPDATE activity_schedules
       SET title = ?, description = ?, schedule_date = ?, start_time = ?, end_time = ?, location = ?,
           category = ?, audience = ?, kejuruan_id = ?, kejuruan_name = ?
       WHERE id = ?`,
      [title, description || null, date, `${startTime}:00`, endTime ? `${endTime}:00` : null,
        location || null, category, audience, kejuruanId || null, kejuruanName, req.params.id]
    );
    const [savedRows] = await pool.query<any[]>('SELECT * FROM activity_schedules WHERE id = ? LIMIT 1', [req.params.id]);
    const saved = savedRows[0];
    if (!saved) return res.status(500).json({ success: false, message: 'Jadwal tersimpan tetapi gagal dibaca ulang.' });
    return res.json({ success: true, message: 'Jadwal kegiatan berhasil diperbarui.', schedule: mapSchedule(saved) });
  } catch (error: any) {
    console.error('[Schedule Update Error]', error);
    return res.status(500).json({ success: false, message: 'Jadwal kegiatan gagal diperbarui.' });
  }
});

appDataRouter.delete('/schedules/:id', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (!['admin', 'mentor'].includes(user.role)) {
    return res.status(403).json({ success: false, message: 'Hanya admin dan mentor yang dapat menghapus jadwal kegiatan.' });
  }

  try {
    const pool = getPool();
    const [rows] = await pool.query<any[]>('SELECT * FROM activity_schedules WHERE id = ? LIMIT 1', [req.params.id]);
    const schedule = rows[0];
    if (!schedule) return res.json({ success: true, message: 'Jadwal kegiatan sudah dihapus.' });
    if (user.role === 'mentor' &&
        String(schedule.created_by) !== String(user.id) &&
        String(schedule.kejuruan_id || '') !== String(user.kejuruanId || '')) {
      return res.status(403).json({ success: false, message: 'Anda tidak dapat menghapus jadwal di luar kejuruan binaan.' });
    }
    await pool.query('DELETE FROM activity_schedules WHERE id = ?', [req.params.id]);
    return res.json({ success: true, message: 'Jadwal kegiatan berhasil dihapus.' });
  } catch (error: any) {
    console.error('[Schedule Delete Error]', error);
    return res.status(500).json({ success: false, message: 'Jadwal kegiatan gagal dihapus.' });
  }
});

appDataRouter.put('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const body = req.body || {};
  const collections = ['kejuruanList', 'attendanceRecords', 'leaveRequests', 'missions', 'missionSubmissions', 'dailyReports'] as const;
  const lists: Record<string, any[]> = {};
  for (const key of collections) lists[key] = Array.isArray(body[key]) ? body[key] : [];

  const pool = getPool();
  const programNames = user.role === 'mentor' ? assignedProgramNames(user) : [];
  const programNameClause = normalizedNameClause('name', programNames);
  const mentorProgramRows = user.role === 'mentor'
    ? (await pool.query<any[]>(
        `SELECT id FROM kejuruan WHERE id = ? OR mentor_id = ?${programNameClause ? ` OR ${programNameClause}` : ''}`,
        [user.kejuruanId || '', user.id, ...programNames]
      ))[0]
    : [];
  const mentorKejuruanIds = [...new Set([
    ...mentorProgramRows.map((row: any) => String(row.id)),
    ...(user.role === 'mentor' && user.kejuruanId ? [String(user.kejuruanId)] : []),
  ])];
  const own = (row: any) => row && (row.userId === user.id || row.traineeId === user.id);
  const inKejuruan = (row: any) => row && (
    mentorKejuruanIds.includes(String(row.kejuruanId || '')) ||
    programNames.includes(String(row.kejuruanName || '').trim().toLowerCase())
  );
  if (user.role === 'trainee') {
    if (lists.kejuruanList.length || body.settings) {
      return res.status(403).json({ success: false, message: 'Peserta tidak diizinkan mengubah data master.' });
    }
    for (const key of ['attendanceRecords', 'leaveRequests', 'missionSubmissions', 'dailyReports']) {
      if (lists[key].some(row => !own(row))) return res.status(403).json({ success: false, message: 'Perubahan hanya boleh dilakukan pada data akun sendiri.' });
    }
  } else if (user.role === 'mentor') {
    if (lists.kejuruanList.length || body.settings) return res.status(403).json({ success: false, message: 'Mentor tidak diizinkan mengubah data master.' });
    for (const key of collections.filter(k => k !== 'kejuruanList' && k !== 'missions')) {
      if (lists[key].some(row => !inKejuruan(row))) return res.status(403).json({ success: false, message: 'Mentor hanya dapat mengelola data kejuruan sendiri.' });
    }
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const upsert = async (sql: string, params: any[]) => connection.query(sql, params);
    for (const r of lists.kejuruanList) await upsert(
      `INSERT INTO kejuruan (id,name,code,category,color,description,mentor_id,mentor_name) VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),code=VALUES(code),category=VALUES(category),color=VALUES(color),description=VALUES(description),mentor_id=VALUES(mentor_id),mentor_name=VALUES(mentor_name)`,
      [r.id,r.name,canonicalKejuruanCode(r.name, r.code),r.category,r.color,r.description || '',r.mentorId || null,r.mentorName || null]);

    const penaltySettings = await loadPenaltySettings(connection);
    for (const r of lists.attendanceRecords) {
      if (user.role === 'trainee' && !own(r)) continue;
      await connection.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [r.userId]);
      const reviewUpdate = user.role === 'trainee'
        ? 'user_name=VALUES(user_name),user_nim=VALUES(user_nim),check_in_time=VALUES(check_in_time),check_out_time=VALUES(check_out_time),work_mode=COALESCE(VALUES(work_mode),work_mode),status=VALUES(status),location=VALUES(location),latitude=VALUES(latitude),longitude=VALUES(longitude),notes=VALUES(notes),photo_url=VALUES(photo_url),late_minutes=VALUES(late_minutes),late_penalty_points=VALUES(late_penalty_points),early_leave=IF(VALUES(check_out_time) IS NOT NULL,VALUES(early_leave),early_leave),early_leave_reason=IF(VALUES(check_out_time) IS NOT NULL,VALUES(early_leave_reason),early_leave_reason)'
        : 'user_name=VALUES(user_name),user_nim=VALUES(user_nim),user_role=VALUES(user_role),kejuruan_id=VALUES(kejuruan_id),kejuruan_name=VALUES(kejuruan_name),attendance_date=VALUES(attendance_date),check_in_time=VALUES(check_in_time),check_out_time=VALUES(check_out_time),work_mode=COALESCE(VALUES(work_mode),work_mode),status=VALUES(status),verification_status=VALUES(verification_status),verification_method=VALUES(verification_method),verified_by=VALUES(verified_by),verified_at=VALUES(verified_at),location=VALUES(location),latitude=VALUES(latitude),longitude=VALUES(longitude),notes=VALUES(notes),photo_url=VALUES(photo_url),rejection_reason=VALUES(rejection_reason),correction_reason=VALUES(correction_reason),late_minutes=VALUES(late_minutes),late_penalty_points=VALUES(late_penalty_points),early_leave=VALUES(early_leave),early_leave_reason=VALUES(early_leave_reason)';
      // Selalu hitung ulang penalti di server dari status + jam check-in yang
      // tersimpan, sehingga tarif terbaru dari admin langsung berlaku.
      const latePenalty = computeLatePenalty(penaltySettings, {
        role: r.userRole || 'trainee',
        status: r.status,
        checkInTime: r.checkInTime || null,
      });
      const syncVerificationMethod = user.role === 'trainee'
        ? null
        : (deriveVerificationMethod(r.verificationMethod, r.verifiedBy, r.verificationStatus) || null);
      await upsert(`INSERT INTO attendance_records (id,user_id,user_name,user_nim,user_role,kejuruan_id,kejuruan_name,attendance_date,check_in_time,check_out_time,status,verification_status,verification_method,verified_by,verified_at,location,latitude,longitude,notes,photo_url,rejection_reason,correction_reason,work_mode,late_minutes,late_penalty_points,early_leave,early_leave_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE ${reviewUpdate}`,
      [r.id,r.userId,r.userName,r.userNim,r.userRole || 'trainee',r.kejuruanId || null,r.kejuruanName || null,dateValue(r.date),r.checkInTime || null,r.checkOutTime || null,r.status,user.role === 'trainee' ? 'pending' : r.verificationStatus,syncVerificationMethod,user.role === 'trainee' ? null : r.verifiedBy || null,user.role === 'trainee' ? null : dateTimeValue(r.verifiedAt),r.location || null,r.coordinates?.lat ?? null,r.coordinates?.lng ?? null,r.notes || null,r.photoUrl || null,user.role === 'trainee' ? null : r.rejectionReason || null,user.role === 'trainee' ? null : r.correctionReason || null,(r.workMode === 'WFH' ? 'WFH' : r.workMode === 'WFA' ? 'WFA' : r.workMode === 'WFO' ? 'WFO' : null),latePenalty.lateMinutes,latePenalty.latePenaltyPoints,r.earlyLeave ? 1 : 0,r.earlyLeaveReason || null]);
    }

    for (const r of lists.leaveRequests) {
      if (user.role === 'trainee' && !own(r)) continue;
      await connection.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [r.userId]);

      if (user.role === 'trainee') {
        const [existingRows] = await connection.query<any[]>(
          'SELECT * FROM leave_requests WHERE id = ? LIMIT 1 FOR UPDATE',
          [r.id]
        );
        const existing = existingRows[0];
        if (existing && String(existing.user_id) !== user.id) continue;
        if (existing && String(existing.status) !== 'pending') continue;

        const startDate = dateValue(r.startDate) || '';
        const endDate = dateValue(r.endDate || r.startDate) || '';
        const isHalfDay = Boolean(r.halfDay);
        const halfDaySession = isHalfDay ? (r.halfDaySession === 'siang' ? 'siang' : 'pagi') : null;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate) continue;
        if (isHalfDay && startDate !== endDate) continue;

        const [conflictRows] = await connection.query<any[]>(
          `SELECT id, request_type, start_date, end_date, status, reason
           FROM leave_requests
           WHERE user_id = ? AND id <> ? AND status IN ('pending','approved')
             AND NOT (end_date < ? OR start_date > ?)`,
          [user.id, r.id, startDate, endDate]
        );
        if (conflictRows.length > 0) continue;

        const [activePendingRows] = await connection.query<any[]>(
          `SELECT id FROM leave_requests WHERE user_id = ? AND id <> ? AND status = 'pending' LIMIT 1`,
          [user.id, r.id]
        );
        // 1-ticket rule: do not allow a second active pending request.
        if (activePendingRows.length > 0) continue;

        const reviewUpdate = 'reason=VALUES(reason),attachment_name=VALUES(attachment_name),attachment_url=VALUES(attachment_url),attachment_public_id=VALUES(attachment_public_id),half_day=VALUES(half_day),half_day_session=VALUES(half_day_session),days_count=VALUES(days_count)';
        await upsert(
          `INSERT INTO leave_requests (id,user_id,user_name,user_nim,kejuruan_id,kejuruan_name,request_type,start_date,end_date,days_count,reason,attachment_name,attachment_url,attachment_public_id,half_day,half_day_session,status,submitted_at,reviewed_by,reviewed_at,review_notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE ${reviewUpdate}`,
          [r.id, r.userId, r.userName, r.userNim, r.kejuruanId || null, r.kejuruanName || null, r.type, startDate, endDate, Number(r.daysCount) || 1, r.reason, r.attachmentName || null, r.attachmentUrl || null, r.attachmentPublicId || null, isHalfDay ? 1 : 0, halfDaySession, 'pending', dateTimeValue(r.submittedAt) || dateTimeValue(new Date().toISOString()), null, null, null]
        );

        if (!existing) {
          const logId = `llog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          await connection.query(
            `INSERT INTO leave_request_logs (id, leave_request_id, actor_id, actor_name, actor_role, action, from_status, to_status, details, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [logId, r.id, user.id, user.name, user.role, 'created', null, 'pending', JSON.stringify({ type: r.type, startDate, endDate, daysCount: Number(r.daysCount) || 1, source: 'app-data-sync' }), new Date().toISOString()]
          );
        } else {
          const before = {
            type: existing.request_type,
            startDate: dateText(existing.start_date),
            endDate: dateText(existing.end_date),
            daysCount: Number(existing.days_count),
            reason: existing.reason,
            attachmentName: existing.attachment_name || null,
            halfDay: Boolean(Number(existing.half_day || 0)),
            halfDaySession: existing.half_day_session || null,
          };
          const after = {
            type: r.type,
            startDate,
            endDate,
            daysCount: Number(r.daysCount) || 1,
            reason: r.reason,
            attachmentName: r.attachmentName || null,
            halfDay: isHalfDay,
            halfDaySession,
          };
          if (JSON.stringify(before) !== JSON.stringify(after)) {
            const logId = `llog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            await connection.query(
              `INSERT INTO leave_request_logs (id, leave_request_id, actor_id, actor_name, actor_role, action, from_status, to_status, details, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [logId, r.id, user.id, user.name, user.role, 'updated', 'pending', 'pending', JSON.stringify({ before, after, source: 'app-data-sync' }), new Date().toISOString()]
            );
          }
        }
        continue;
      }

      const reviewUpdate = 'status=VALUES(status),reviewed_by=VALUES(reviewed_by),reviewed_at=VALUES(reviewed_at),review_notes=VALUES(review_notes),reason=VALUES(reason),attachment_name=VALUES(attachment_name),attachment_url=VALUES(attachment_url),attachment_public_id=VALUES(attachment_public_id),half_day=VALUES(half_day),half_day_session=VALUES(half_day_session),days_count=VALUES(days_count)';
      await upsert(`INSERT INTO leave_requests (id,user_id,user_name,user_nim,kejuruan_id,kejuruan_name,request_type,start_date,end_date,days_count,reason,attachment_name,attachment_url,attachment_public_id,half_day,half_day_session,status,submitted_at,reviewed_by,reviewed_at,review_notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE ${reviewUpdate}`,
      [r.id,r.userId,r.userName,r.userNim,r.kejuruanId || null,r.kejuruanName || null,r.type,dateValue(r.startDate),dateValue(r.endDate),Number(r.daysCount) || 1,r.reason,r.attachmentName || null,r.attachmentUrl || null,r.attachmentPublicId || null,r.halfDay ? 1 : 0,r.halfDay ? (r.halfDaySession === 'siang' ? 'siang' : 'pagi') : null,r.status,dateTimeValue(r.submittedAt),r.reviewedBy || null,dateTimeValue(r.reviewedAt),r.reviewNotes || null]);
    }

    // Mission CRUD uses the dedicated /api/missions endpoints. Never upsert
    // missions from this whole-app snapshot: another tab may hold stale data.

    if (user.role === 'trainee') {
      const currentWibDate = getJakartaDateTime().date;
      for (const r of lists.missionSubmissions) {
        if (!own(r)) continue;
        const [missionRows] = await connection.query<any[]>(
          'SELECT id, status, due_date, points FROM missions WHERE id = ? LIMIT 1 FOR UPDATE',
          [r.missionId]
        );
        const mission = missionRows[0];
        if (!mission || mission.status !== 'active' || dateText(mission.due_date) < currentWibDate) {
          console.warn(`[Mission] Pengumpulan stale/terlambat diabaikan untuk misi ${r.missionId}, peserta ${user.id}.`);
          continue;
        }
        // Reviews are authoritative only through the dedicated review endpoint.
        await upsert(
          `INSERT INTO mission_submissions (id,mission_id,mission_title,trainee_id,trainee_name,trainee_nim,trainee_avatar,kejuruan_id,kejuruan_name,submission_link,notes,points,submitted_at,status,reviewed_by,reviewed_at,feedback) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE mission_title=VALUES(mission_title),submission_link=VALUES(submission_link),notes=VALUES(notes),submitted_at=VALUES(submitted_at)`,
          [r.id,r.missionId,r.missionTitle,r.traineeId,r.traineeName,r.traineeNim,r.traineeAvatar || null,r.kejuruanId || null,r.kejuruanName || null,r.submissionLink || null,r.notes || '',Number(mission.points),dateTimeValue(r.submittedAt),'pending',null,null,null]
        );
      }
    }

    // Daily reports are written only through the single-report submit/review
    // endpoints so stale whole-app snapshots cannot reset mentor decisions.

    await connection.commit();
    return res.json({ success: true, message: 'Data aplikasi tersimpan di TiDB.' });
  } catch (error: any) {
    await connection.rollback();
    return res.status(500).json({ success: false, message: 'Gagal menyimpan data aplikasi ke TiDB.', error: error.message });
  } finally {
    connection.release();
  }
});

appDataRouter.delete('/:collection/:id', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const { collection, id } = req.params;
  const user = req.user!;
  const allowedTables: Record<string, { table: string; scopeColumn?: string }> = {
    kejuruanList: { table: 'kejuruan' },
    attendanceRecords: { table: 'attendance_records', scopeColumn: user.role === 'trainee' ? 'user_id' : 'kejuruan_id' },
    leaveRequests: { table: 'leave_requests', scopeColumn: user.role === 'trainee' ? 'user_id' : 'kejuruan_id' },
    missions: { table: 'missions', scopeColumn: 'kejuruan_id' },
    missionSubmissions: { table: 'mission_submissions', scopeColumn: user.role === 'trainee' ? 'trainee_id' : 'kejuruan_id' },
    dailyReports: { table: 'daily_reports', scopeColumn: user.role === 'trainee' ? 'trainee_id' : 'kejuruan_id' },
  };
  const target = allowedTables[collection];
  if (!target || (collection === 'kejuruanList' && user.role !== 'admin')) {
    return res.status(403).json({ success: false, message: 'Tidak diizinkan menghapus data ini.' });
  }
  try {
    const pool = getPool();
    if (user.role === 'admin') {
      await pool.query(`DELETE FROM ${target.table} WHERE id = ?`, [id]);
    } else if (user.role === 'mentor') {
      const programNames = assignedProgramNames(user);
      const nameClause = normalizedNameClause('name', programNames);
      const [programRows] = await pool.query<any[]>(
        `SELECT id FROM kejuruan WHERE id = ? OR mentor_id = ?${nameClause ? ` OR ${nameClause}` : ''}`,
        [user.kejuruanId || '', user.id, ...programNames]
      );
      const programIds = [...new Set([
        ...programRows.map((row: any) => String(row.id)),
        ...(user.kejuruanId ? [String(user.kejuruanId)] : []),
      ])];
      const conditions: string[] = [];
      const params: string[] = [id];
      if (programIds.length) {
        conditions.push(`${target.scopeColumn} IN (${programIds.map(() => '?').join(',')})`);
        params.push(...programIds);
      }
      const dataNameClause = normalizedNameClause('kejuruan_name', programNames);
      if (dataNameClause) {
        conditions.push(dataNameClause);
        params.push(...programNames);
      }
      if (!conditions.length) {
        return res.status(403).json({ success: false, message: 'Mentor tidak memiliki program kejuruan yang dapat dikelola.' });
      }
      await pool.query(
        `DELETE FROM ${target.table} WHERE id = ? AND (${conditions.join(' OR ')})`,
        params
      );
    } else {
      const scopeValue = user.id;
      await pool.query(`DELETE FROM ${target.table} WHERE id = ? AND ${target.scopeColumn} = ?`, [id, scopeValue]);
    }
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal menghapus data dari TiDB.', error: error.message });
  }
});
