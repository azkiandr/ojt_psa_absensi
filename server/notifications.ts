import { Router, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { authenticateToken, type AuthenticatedRequest } from './auth.js';
import { getPool } from './db.js';

export interface InboxNotificationInput {
  userId: string;
  title: string;
  body: string;
  tone?: 'info' | 'warning' | 'danger' | 'success';
  tab?: string;
  payload?: unknown;
  /** ID deterministik dipakai scheduler agar notifikasi yang sama tidak dobel. */
  id?: string;
}

const REAL_HADIRKU_EMAILS = new Set(['admin@hadirku.id', 'admin2@hadirku.id']);

/** Email bawaan sistem bukan alamat nyata, sehingga perlu dipengingat untuk diisi. */
export const isPlaceholderEmail = (value: unknown): boolean => {
  const email = String(value || '').trim().toLowerCase();
  if (!email) return true;
  if (REAL_HADIRKU_EMAILS.has(email)) return false;
  return /@internal\.hadirku\.id$/.test(email) || /^\d{8}@hadirku\.id$/.test(email);
};

const dateTimeText = (value: any): string => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 19).replace('T', ' ');
  return String(value).replace('T', ' ').slice(0, 19);
};

/** Simpan notifikasi in-app. Gagal menulis tidak boleh menggagalkan aksi utama. */
export async function createInboxNotification(
  pool: Pool | undefined,
  input: InboxNotificationInput
): Promise<string | null> {
  const userId = String(input.userId || '').trim();
  if (!userId) return null;
  const id = input.id ? String(input.id).slice(0, 64) : `ntf-${randomUUID()}`;
  try {
    const p = pool || getPool();
    const [result] = await p.query<any>(
      `INSERT IGNORE INTO app_notifications
        (id, user_id, title, body, tone, tab, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        id,
        userId,
        String(input.title || 'Notifikasi').slice(0, 200),
        String(input.body || '').slice(0, 4000),
        ['info', 'warning', 'danger', 'success'].includes(input.tone || '')
          ? input.tone
          : 'info',
        String(input.tab || 'dashboard').slice(0, 64),
        input.payload == null ? null : JSON.stringify(input.payload),
      ]
    );
    // affectedRows = 0 berarti ID deterministik sudah ada (notifikasi tidak diulang).
    if (!Number(result.affectedRows || 0)) return null;
    return id;
  } catch (error) {
    console.warn('[Notifications] Gagal menyimpan notifikasi in-app:', error);
    return null;
  }
}

export const notificationsRouter = Router();
notificationsRouter.use(authenticateToken);

notificationsRouter.get('/', async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
  try {
    const pool = getPool();
    const [rows] = await pool.query<any[]>(
      `SELECT id, title, body, tone, tab, payload, read_at, created_at
         FROM app_notifications
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT ${limit}`,
      [user.id]
    );
    const [[countRow]] = await pool.query<any[]>(
      'SELECT COUNT(*) AS unread FROM app_notifications WHERE user_id = ? AND read_at IS NULL',
      [user.id]
    );
    const notifications = rows.map(row => {
      let payload: unknown = null;
      if (row.payload) {
        try {
          payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        } catch {
          payload = null;
        }
      }
      return {
        id: String(row.id),
        title: String(row.title || ''),
        body: String(row.body || ''),
        tone: String(row.tone || 'info'),
        tab: String(row.tab || 'dashboard'),
        payload,
        read: Boolean(row.read_at),
        readAt: dateTimeText(row.read_at),
        createdAt: dateTimeText(row.created_at),
      };
    });
    return res.json({ success: true, notifications, unread: Number(countRow?.unread || 0) });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal memuat notifikasi.', error: error.message });
  }
});

notificationsRouter.patch('/:id/read', async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  try {
    const pool = getPool();
    const [result] = await pool.query<any>(
      'UPDATE app_notifications SET read_at = NOW() WHERE id = ? AND user_id = ? AND read_at IS NULL',
      [req.params.id, user.id]
    );
    return res.json({ success: true, updated: Number(result.affectedRows || 0) });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal menandai notifikasi.', error: error.message });
  }
});

notificationsRouter.patch('/read-all', async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  try {
    const pool = getPool();
    const [result] = await pool.query<any>(
      'UPDATE app_notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL',
      [user.id]
    );
    return res.json({ success: true, updated: Number(result.affectedRows || 0) });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal menandai notifikasi.', error: error.message });
  }
});
