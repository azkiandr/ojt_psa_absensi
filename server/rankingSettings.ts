import type { Pool } from 'mysql2/promise';
import { Router, Response } from 'express';
import { authenticateToken, AuthenticatedRequest } from './auth.js';
import { getPool } from './db.js';

export const RANKING_CRITERIA = [
  'attendance',
  'mission_points',
  'completed_missions',
  'late_penalty',
  'absent_penalty',
  'hall_of_fame',
] as const;

export type RankingCriterion = (typeof RANKING_CRITERIA)[number];

/** Urutan default ini mereproduksi perilaku lama: poin misi dikurangi penalti,
 *  lalu kehadiran sebagai tie-break pertama. */
export const DEFAULT_RANKING_CRITERIA: RankingCriterion[] = [
  'attendance',
  'mission_points',
  'late_penalty',
  'absent_penalty',
];

export interface RankingSettings {
  criteria: RankingCriterion[];
  updatedBy?: string;
  updatedAt?: string;
}

const parseCriteria = (value: any): RankingCriterion[] | null => {
  if (!value) return null;
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const valid = parsed.filter((item): item is RankingCriterion =>
    RANKING_CRITERIA.includes(item as RankingCriterion)
  );
  return valid.length ? valid : null;
};

export async function getRankingSettings(pool?: Pool): Promise<RankingSettings> {
  const [rows] = await (pool || getPool()).query<any[]>(
    'SELECT criteria, updated_by, updated_at FROM batch_ranking_settings WHERE id = 1 LIMIT 1'
  );
  const row = rows[0];
  const criteria = parseCriteria(row?.criteria) || DEFAULT_RANKING_CRITERIA;
  return {
    criteria,
    updatedBy: row?.updated_by ? String(row.updated_by) : undefined,
    updatedAt: row?.updated_at
      ? (row.updated_at instanceof Date
          ? row.updated_at.toISOString()
          : String(row.updated_at).replace(' ', 'T'))
      : undefined,
  };
}

export const rankingSettingsRouter = Router();

rankingSettingsRouter.get('/', authenticateToken, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    return res.json({ success: true, settings: await getRankingSettings() });
  } catch (error) {
    console.error('[Ranking Settings] Gagal memuat pengaturan:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat pengaturan penilaian.' });
  }
});

rankingSettingsRouter.put('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Hanya admin yang dapat mengubah pengaturan penilaian.' });
  }
  const criteria = parseCriteria(req.body?.criteria);
  if (!criteria) {
    return res.status(400).json({
      success: false,
      message: `Pilih minimal satu kriteria penilaian yang valid: ${RANKING_CRITERIA.join(', ')}.`,
    });
  }
  try {
    await getPool().query(
      `INSERT INTO batch_ranking_settings (id, criteria, updated_by)
       VALUES (1, ?, ?)
       ON DUPLICATE KEY UPDATE criteria = VALUES(criteria), updated_by = VALUES(updated_by)`,
      [JSON.stringify(criteria), req.user!.id]
    );
    return res.json({ success: true, settings: { criteria }, message: 'Pengaturan penilaian disimpan.' });
  } catch (error) {
    console.error('[Ranking Settings] Gagal menyimpan pengaturan:', error);
    return res.status(500).json({ success: false, message: 'Gagal menyimpan pengaturan penilaian.' });
  }
});
