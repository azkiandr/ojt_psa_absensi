import { Router, Response } from 'express';
import { authenticateToken, AuthenticatedRequest } from './auth.js';
import { getPool } from './db.js';

export const reportCardRouter = Router();

const dateOnly = (value: any) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const parsePayload = (value: any) => {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
};

const mapReportCard = (row: any) => ({
  id: String(row.id),
  traineeId: String(row.trainee_id),
  traineeName: String(row.trainee_name || ''),
  traineeNim: String(row.trainee_nim || ''),
  batchId: row.batch_id ? String(row.batch_id) : undefined,
  batchName: row.batch_name ? String(row.batch_name) : undefined,
  kejuruanId: row.kejuruan_id ? String(row.kejuruan_id) : undefined,
  kejuruanName: row.kejuruan_name ? String(row.kejuruan_name) : undefined,
  periodStart: dateOnly(row.period_start) || undefined,
  periodEnd: dateOnly(row.period_end) || undefined,
  totalWorkDays: Number(row.total_work_days || 0),
  presentDays: Number(row.present_days || 0),
  lateDays: Number(row.late_days || 0),
  leaveDays: Number(row.leave_days || 0),
  sickDays: Number(row.sick_days || 0),
  alphaDays: Number(row.alpha_days || 0),
  attendanceRate: Number(row.attendance_rate || 0),
  missionPoints: Number(row.mission_points || 0),
  latePenaltyPoints: Number(row.late_penalty_points || 0),
  absentPenaltyPoints: Number(row.absent_penalty_points || 0),
  finalPoints: Number(row.final_points || 0),
  batchRank: row.batch_rank ? Number(row.batch_rank) : null,
  batchSize: row.batch_size ? Number(row.batch_size) : null,
  grade: row.grade ? String(row.grade) : undefined,
  summary: row.summary ? String(row.summary) : '',
  payload: parsePayload(row.payload),
  published: Number(row.published) === 1,
  createdAt: row.created_at
    ? (row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at).replace(' ', 'T'))
    : undefined,
});

/**
 * Kejuruan mentor saat ini dari database (bukan snapshot token saat login),
 * agar scoping rapot selalu hanya peserta binaannya. Fallback ke nilai token
 * bila baris pengguna tidak ditemukan.
 */
const getMentorKejuruan = async (user: {
  id: string;
  kejuruanId?: string | null;
  kejuruanName?: string | null;
}): Promise<{ kejuruanId: string; kejuruanName: string }> => {
  try {
    const [rows] = await getPool().query<any[]>(
      'SELECT kejuruan_id, kejuruan_name FROM users WHERE id = ? LIMIT 1',
      [user.id]
    );
    const row = rows[0];
    return {
      kejuruanId: row?.kejuruan_id ? String(row.kejuruan_id) : (user.kejuruanId || ''),
      kejuruanName: row?.kejuruan_name ? String(row.kejuruan_name) : (user.kejuruanName || ''),
    };
  } catch {
    return { kejuruanId: user.kejuruanId || '', kejuruanName: user.kejuruanName || '' };
  }
};

reportCardRouter.get('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const clauses: string[] = [];
    const params: any[] = [];
    if (user.role === 'trainee') {
      clauses.push('rc.trainee_id = ?');
      clauses.push('rc.published = 1');
      params.push(user.id);
    } else if (user.role === 'mentor') {
      // Mentor hanya melihat rapot peserta binaannya (kejuruan yang dia pegang
      // saat ini di database). Fail-closed: tanpa kejuruan, tidak ada rapot.
      const { kejuruanId, kejuruanName } = await getMentorKejuruan(user);
      const scopes: string[] = [];
      if (kejuruanId) { scopes.push('rc.kejuruan_id = ?'); params.push(kejuruanId); }
      if (kejuruanName) { scopes.push('rc.kejuruan_name = ?'); params.push(kejuruanName); }
      clauses.push(scopes.length ? `(${scopes.join(' OR ')})` : '1 = 0');
    }
    const batchId = String(req.query.batchId || '').trim();
    const traineeId = String(req.query.traineeId || '').trim();
    if (batchId) {
      clauses.push('rc.batch_id = ?');
      params.push(batchId);
    }
    if (traineeId && user.role !== 'trainee') {
      clauses.push('rc.trainee_id = ?');
      params.push(traineeId);
    }

    const [rows] = await getPool().query<any[]>(
      `SELECT rc.* FROM trainee_report_cards rc
       ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
       ORDER BY rc.period_end DESC, rc.batch_rank ASC, rc.trainee_name ASC
       LIMIT 500`,
      params
    );
    return res.json({ success: true, reportCards: rows.map(mapReportCard) });
  } catch (error) {
    console.error('[Report Card] Gagal memuat rapot:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat rapot peserta.' });
  }
});

reportCardRouter.get('/:id', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const [rows] = await getPool().query<any[]>(
      'SELECT * FROM trainee_report_cards WHERE id = ? LIMIT 1',
      [req.params.id]
    );
    const row = rows[0];
    if (!row) {
      return res.status(404).json({ success: false, message: 'Rapot tidak ditemukan.' });
    }
    if (user.role === 'trainee' && (String(row.trainee_id) !== user.id || Number(row.published) !== 1)) {
      return res.status(403).json({ success: false, message: 'Anda tidak memiliki akses ke rapot ini.' });
    }
    if (user.role === 'mentor') {
      const { kejuruanId, kejuruanName } = await getMentorKejuruan(user);
      const isMentorKejuruan = (kejuruanId && String(row.kejuruan_id || '') === kejuruanId)
        || (kejuruanName && String(row.kejuruan_name || '') === kejuruanName);
      if (!isMentorKejuruan) {
        return res.status(403).json({ success: false, message: 'Anda tidak memiliki akses ke rapot ini.' });
      }
    }
    return res.json({ success: true, reportCard: mapReportCard(row) });
  } catch (error) {
    console.error('[Report Card] Gagal memuat detail rapot:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat detail rapot.' });
  }
});
