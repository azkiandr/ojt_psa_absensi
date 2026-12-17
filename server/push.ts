import 'dotenv/config';
import { Router, Response } from 'express';
import webpush from 'web-push';
import { randomUUID } from 'node:crypto';
import { getPool } from './db.js';
import { authenticateToken, AuthenticatedRequest } from './auth.js';

const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
const subject = (process.env.VAPID_SUBJECT || 'mailto:admin@pskakmal.sch.id').trim();

export const isPushConfigured = Boolean(publicKey && privateKey);

if (isPushConfigured) {
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch (error: any) {
    console.warn('[Push] VAPID key tidak valid:', error?.message || error);
  }
} else {
  console.warn('[Push] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY belum diatur. Web push dinonaktifkan.');
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Kirim notifikasi web push ke semua perangkat milik satu pengguna.
 * Fungsi ini tidak pernah melempar error agar tidak menggagalkan alur utama.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  if (!isPushConfigured || !userId) return;
  try {
    const pool = getPool();
    const [rows] = await pool.query<any[]>(
      'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?',
      [userId]
    );
    const subscriptions = rows as PushSubscriptionRow[];
    if (!subscriptions.length) return;

    const body = JSON.stringify(payload);
    const staleIds: string[] = [];

    await Promise.all(
      subscriptions.map(async (row) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: row.endpoint,
              keys: { p256dh: row.p256dh, auth: row.auth },
            },
            body,
            { TTL: 60 * 60 * 24 }
          );
        } catch (error: any) {
          const statusCode = Number(error?.statusCode || 0);
          if (statusCode === 404 || statusCode === 410) {
            staleIds.push(row.id);
          } else {
            console.warn(`[Push] Gagal mengirim ke ${row.endpoint.slice(0, 80)}...:`, error?.message || error);
          }
        }
      })
    );

    if (staleIds.length) {
      await pool.query(
        `DELETE FROM push_subscriptions WHERE id IN (${staleIds.map(() => '?').join(', ')})`,
        staleIds
      );
    }
  } catch (error: any) {
    console.warn('[Push] Gagal memproses pengiriman notifikasi:', error?.message || error);
  }
}

export const pushRouter = Router();

pushRouter.get('/public-key', (_req, res: Response) => {
  res.json({ success: true, enabled: isPushConfigured, publicKey: isPushConfigured ? publicKey : '' });
});

pushRouter.post('/subscribe', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (!isPushConfigured) {
    return res.status(503).json({ success: false, message: 'Notifikasi browser belum diaktifkan di server.' });
  }
  const subscription = req.body?.subscription;
  const endpoint = String(subscription?.endpoint || '').trim();
  const p256dh = String(subscription?.keys?.p256dh || '').trim();
  const auth = String(subscription?.keys?.auth || '').trim();

  if (!endpoint.startsWith('https://') || endpoint.length > 512 || !p256dh || !auth) {
    return res.status(400).json({ success: false, message: 'Data langganan notifikasi tidak valid.' });
  }
  if (p256dh.length > 255 || auth.length > 255) {
    return res.status(400).json({ success: false, message: 'Kunci langganan notifikasi tidak valid.' });
  }

  try {
    const pool = getPool();
    const userAgent = String(req.headers['user-agent'] || '').slice(0, 255) || null;
    await pool.query(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh),
         auth = VALUES(auth), user_agent = VALUES(user_agent), updated_at = CURRENT_TIMESTAMP`,
      [randomUUID(), req.user!.id, endpoint, p256dh, auth, userAgent]
    );
    return res.json({ success: true, message: 'Notifikasi browser berhasil diaktifkan.' });
  } catch (error: any) {
    console.error('[Push Subscribe Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal menyimpan langganan notifikasi.' });
  }
});

pushRouter.post('/unsubscribe', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const endpoint = String(req.body?.endpoint || '').trim();
  try {
    const pool = getPool();
    if (endpoint) {
      await pool.query('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', [req.user!.id, endpoint]);
    } else {
      await pool.query('DELETE FROM push_subscriptions WHERE user_id = ?', [req.user!.id]);
    }
    return res.json({ success: true, message: 'Notifikasi browser dinonaktifkan.' });
  } catch (error: any) {
    console.error('[Push Unsubscribe Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal menonaktifkan notifikasi browser.' });
  }
});

pushRouter.post('/test', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  if (!isPushConfigured) {
    return res.status(503).json({ success: false, message: 'Notifikasi browser belum diaktifkan di server.' });
  }
  try {
    const pool = getPool();
    const [rows] = await pool.query<any[]>(
      'SELECT id FROM push_subscriptions WHERE user_id = ? LIMIT 1',
      [req.user!.id]
    );
    if (!rows.length) {
      return res.status(400).json({ success: false, message: 'Aktifkan notifikasi browser terlebih dahulu.' });
    }
    await sendPushToUser(req.user!.id, {
      title: 'Notifikasi browser aktif',
      body: 'Hadirku akan mengirim pemberitahuan izin, laporan harian, dan misi ke perangkat ini.',
      url: '/',
      tag: 'hadirku-test',
    });
    return res.json({ success: true, message: 'Notifikasi uji coba dikirim.' });
  } catch (error: any) {
    console.error('[Push Test Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal mengirim notifikasi uji coba.' });
  }
});
