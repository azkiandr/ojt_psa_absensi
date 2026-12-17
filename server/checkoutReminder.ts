import type { Pool } from 'mysql2/promise';
import { isFonnteConfigured, sendFonnteWhatsApp } from './whatsapp.js';

export interface CheckoutReminderResult {
  date: string;
  configured: boolean;
  candidates: number;
  sent: number;
  failed: number;
  skipped: number;
  failures: Array<{ userId: string; name: string; phone: string; reason: string }>;
}

interface ReminderCandidate {
  id: string;
  user_id: string;
  user_name: string;
  phone: string | null;
  check_in_time: string | null;
}

function formatCheckInTime(value: string | null): string {
  if (!value) return '-';
  const raw = String(value).trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return raw;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

function buildReminderMessage(name: string, checkInTime: string): string {
  const safeName = String(name || 'Peserta').trim() || 'Peserta';
  return [
    `Halo ${safeName},`,
    '',
    `Kami mencatat Anda sudah melakukan check-in pukul ${checkInTime} WIB hari ini, tetapi belum melakukan check-out.`,
    'Mohon segera melakukan check-out sebelum pukul 19.00 WIB agar presensi hari ini tercatat lengkap.',
    '',
    'Terima kasih.',
    '- Sistem Absensi OJT Punya Skill Akademi',
  ].join('\n');
}

export async function sendCheckoutReminders(pool: Pool, date: string): Promise<CheckoutReminderResult> {
  const configured = isFonnteConfigured();
  const result: CheckoutReminderResult = {
    date,
    configured,
    candidates: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    failures: [],
  };

  if (!configured) {
    return result;
  }

  const [rows] = await pool.query<ReminderCandidate[] & any[]>(
    `SELECT ar.id, ar.user_id, ar.user_name, u.phone, ar.check_in_time
     FROM attendance_records ar
     JOIN users u ON u.id = ar.user_id
     WHERE ar.attendance_date = ?
       AND ar.check_in_time IS NOT NULL
       AND ar.check_out_time IS NULL
       AND ar.checkout_reminder_sent_at IS NULL
       AND u.role = 'trainee'
       AND u.status = 'active'
     ORDER BY ar.check_in_time ASC, ar.user_name ASC`,
    [date]
  );

  result.candidates = rows.length;

  for (const row of rows) {
    const phone = String(row.phone || '').trim();
    if (!phone) {
      result.skipped += 1;
      continue;
    }

    const checkInTime = formatCheckInTime(row.check_in_time);
    const message = buildReminderMessage(row.user_name, checkInTime);
    const sendResult = await sendFonnteWhatsApp(phone, message);

    if (!sendResult.ok) {
      result.failed += 1;
      result.failures.push({
        userId: String(row.user_id),
        name: String(row.user_name || ''),
        phone,
        reason: sendResult.reason || 'Pengiriman gagal.',
      });
      console.warn('[Checkout Reminder] Gagal kirim WA:', {
        userId: row.user_id,
        name: row.user_name,
        phone: sendResult.target,
        reason: sendResult.reason,
      });
      continue;
    }

    try {
      await pool.query(
        'UPDATE attendance_records SET checkout_reminder_sent_at = NOW() WHERE id = ? AND checkout_reminder_sent_at IS NULL',
        [row.id]
      );
    } catch (error: any) {
      console.error('[Checkout Reminder] WA terkirim tetapi gagal menandai record:', {
        attendanceId: row.id,
        userId: row.user_id,
        error: error?.message || error,
      });
    }
    result.sent += 1;
  }

  return result;
}
