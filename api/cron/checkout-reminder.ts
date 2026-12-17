import { timingSafeEqual } from 'node:crypto';
import { getPool } from '../../server/db.js';
import { getJakartaDateTime } from '../../server/attendanceAutoCheckout.js';
import { sendCheckoutReminders } from '../../server/checkoutReminder.js';
import { isFonnteConfigured } from '../../server/whatsapp.js';

export const config = {
  maxDuration: 30,
};

export default async function checkoutReminder(req: any, res: any) {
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

  if (!isFonnteConfigured()) {
    return res.status(503).json({ success: false, message: 'FONNTE_TOKEN belum dikonfigurasi.' });
  }

  const { date, time } = getJakartaDateTime();
  if (time < '17:00:00') {
    return res.status(409).json({ success: false, message: 'Pengingat check-out hanya berjalan mulai pukul 17.00 WIB.' });
  }

  try {
    const result = await sendCheckoutReminders(getPool(), date);
    return res.status(200).json({ success: true, time, ...result });
  } catch (error) {
    console.error('[Checkout Reminder Cron Error]', error);
    return res.status(500).json({ success: false, message: 'Pengingat check-out gagal diproses.' });
  }
}
