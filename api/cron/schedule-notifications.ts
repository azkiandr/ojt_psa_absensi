import { timingSafeEqual } from 'node:crypto';
import { getPool } from '../../server/db.js';
import { notifySchedules } from '../../server/scheduleNotifications.js';

export const config = { maxDuration: 30 };

export default async function scheduleNotifications(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, message: 'Metode request tidak diizinkan.' });
  }
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return res.status(503).json({ success: false, message: 'CRON_SECRET belum dikonfigurasi.' });
  }
  const authorization = String(req.headers.authorization || '');
  const expectedAuthorization = `Bearer ${cronSecret}`;
  const providedBuffer = Buffer.from(authorization);
  const expectedBuffer = Buffer.from(expectedAuthorization);
  if (providedBuffer.length !== expectedBuffer.length || !timingSafeEqual(providedBuffer, expectedBuffer)) {
    return res.status(401).json({ success: false, message: 'Autorisasi cron tidak valid.' });
  }
  try {
    const result = await notifySchedules(getPool());
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error('[Schedule Notification Cron Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal mengirim notifikasi jadwal.' });
  }
}
