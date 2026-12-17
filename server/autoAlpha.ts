import type { Pool } from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import { getJakartaDateTime } from './attendanceAutoCheckout.js';
import { isWorkingDay } from '../src/utils/dateUtils.js';

export interface AutoAlphaResult {
  date: string;
  scannedDates: number;
  created: number;
  skipped: number;
}

function subtractCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - days));
  return dt.toISOString().slice(0, 10);
}

export async function runAutoAlpha(pool: Pool, throughDate?: string, lookbackDays = 14): Promise<AutoAlphaResult> {
  const now = getJakartaDateTime();
  const endDate = throughDate || now.date;
  const result: AutoAlphaResult = { date: endDate, scannedDates: 0, created: 0, skipped: 0 };

  // Load settings for work days and special days
  const [settingRows] = await pool.query<any[]>(
    'SELECT work_days, special_days FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
  );
  const setting = settingRows[0];
  let workDays: number[] = [1, 2, 3, 4, 5];
  let specialDays: any[] = [];
  if (setting?.work_days) {
    try {
      const parsed = typeof setting.work_days === 'string' ? JSON.parse(setting.work_days) : setting.work_days;
      if (Array.isArray(parsed)) workDays = parsed.map(Number).filter(n => n >= 0 && n <= 6);
    } catch { /* default */ }
  }
  if (setting?.special_days) {
    try {
      const parsed = typeof setting.special_days === 'string' ? JSON.parse(setting.special_days) : setting.special_days;
      if (Array.isArray(parsed)) specialDays = parsed;
    } catch { /* default */ }
  }

  // Active trainees with their latest enrollment attendance gate
  const [traineeRows] = await pool.query<any[]>(
    `SELECT u.id, u.name, u.nim, u.role, u.kejuruan_id, u.kejuruan_name,
            u.joined_date, u.attendance_start_date,
            be.status AS enrollment_status, be.attendance_enabled, b.status AS batch_status
     FROM users u
     LEFT JOIN (
       SELECT user_id, status, attendance_enabled, batch_id,
              ROW_NUMBER() OVER (
                PARTITION BY user_id
                ORDER BY start_date DESC, created_at DESC, id DESC
              ) AS rn
       FROM batch_enrollments
     ) be ON be.user_id = u.id AND be.rn = 1
     LEFT JOIN batches b ON b.id = be.batch_id
     WHERE u.role = 'trainee' AND u.status = 'active'`
  );
  if (traineeRows.length === 0) return result;

  // Build list of past workdays to check (exclude throughDate itself).
  // Batas awal alpha sepenuhnya mengikuti tanggal aktif/gabung tiap pengguna
  // (lihat attendance_start_date / joined_date di loop di bawah).
  const dates: string[] = [];
  for (let i = 1; i <= lookbackDays; i++) {
    const ds = subtractCalendarDays(endDate, i);
    if (isWorkingDay(ds, workDays, specialDays)) dates.push(ds);
  }
  result.scannedDates = dates.length;
  if (dates.length === 0) return result;

  const minDate = dates[dates.length - 1];
  const maxDate = dates[0];
  const traineeIds = traineeRows.map((t: any) => t.id);
  const placeholders = traineeIds.map(() => '?').join(',');

  // Existing attendance records in window
  const [attendanceRows] = await pool.query<any[]>(
    `SELECT user_id, attendance_date FROM attendance_records
     WHERE user_id IN (${placeholders}) AND attendance_date >= ? AND attendance_date <= ?`,
    [...traineeIds, minDate, maxDate]
  );
  const hasAttendance = new Set(attendanceRows.map((r: any) => `${r.user_id}|${String(r.attendance_date).slice(0, 10)}`));

  // Approved leaves covering window
  const [leaveRows] = await pool.query<any[]>(
    `SELECT user_id, start_date, end_date FROM leave_requests
     WHERE user_id IN (${placeholders}) AND status = 'approved' AND start_date <= ? AND end_date >= ?`,
    [...traineeIds, maxDate, minDate]
  );
  const isCoveredByApprovedLeave = (userId: string, dateStr: string) => leaveRows.some((l: any) => {
    if (String(l.user_id) !== String(userId)) return false;
    const start = String(l.start_date).slice(0, 10);
    const end = String(l.end_date).slice(0, 10);
    return dateStr >= start && dateStr <= end;
  });

  const nowTs = `${now.date} ${now.time}`;

  for (const t of traineeRows) {
    // Batch selesai/keluar otomatis mematikan presensi. Bila admin/mentor
    // mengaktifkan kembali per orang, alpha tetap berjalan untuk peserta itu.
    if (t.enrollment_status && Number(t.attendance_enabled) === 0) {
      result.skipped += dates.length;
      continue;
    }
    const joinedDate = String(t.attendance_start_date || t.joined_date || '').slice(0, 10);
    for (const ds of dates) {
      if (joinedDate && ds < joinedDate) { result.skipped++; continue; }
      const key = `${t.id}|${ds}`;
      if (hasAttendance.has(key)) { result.skipped++; continue; }
      if (isCoveredByApprovedLeave(t.id, ds)) { result.skipped++; continue; }

      const id = `att-alpha-${randomUUID()}`;
      try {
        const [res] = await pool.query<any>(
          `INSERT INTO attendance_records
            (id, user_id, user_name, user_nim, user_role, kejuruan_id, kejuruan_name, attendance_date,
             check_in_time, check_out_time, status, verification_status, verification_method, verified_by, verified_at, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'alpha', 'verified', 'system', 'Sistem', ?, 'Alpha otomatis: peserta belum melakukan presensi pada hari kerja ini.')
           ON DUPLICATE KEY UPDATE id = id`,
          [
            id, t.id, t.name || 'Peserta', t.nim || '-', t.role || 'trainee',
            t.kejuruan_id || null, t.kejuruan_name || 'Umum', ds, nowTs
          ]
        );
        if (res?.affectedRows === 1) {
          result.created++;
          hasAttendance.add(key);
        } else {
          result.skipped++;
        }
      } catch {
        result.skipped++;
      }
    }
  }

  return result;
}
