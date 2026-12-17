import type { Pool } from 'mysql2/promise';
import { getPool } from './db.js';
import { todayWib } from './latePenalty.js';
import { sendPushToUser } from './push.js';
import { createInboxNotification } from './notifications.js';

export interface CertificateNotificationResult {
  checked: number;
  notified: number;
}

/**
 * Kirim notifikasi web push untuk sertifikat yang sudah memasuki tanggal rilis.
 * Penanda `release_notified_at` diambil lebih dulu supaya cron yang tumpang
 * tindih tidak mengirim notifikasi dua kali.
 */
export async function notifyAvailableCertificates(
  pool?: Pool,
  options: { today?: string; certificateIds?: string[] } = {}
): Promise<CertificateNotificationResult> {
  const p = pool || getPool();
  const today = options.today || todayWib();
  const ids = (options.certificateIds || []).filter(Boolean);
  const params: any[] = [today];
  const idFilter = ids.length
    ? ` AND id IN (${ids.map(() => '?').join(', ')})`
    : '';
  if (ids.length) params.push(...ids);

  const [rows] = await p.query<any[]>(
    `SELECT id, trainee_id, title
       FROM internship_certificates
      WHERE release_notified_at IS NULL
        AND (available_from IS NULL OR available_from <= ?)${idFilter}
      ORDER BY available_from ASC, created_at ASC
      LIMIT 200`,
    params
  );

  let notified = 0;
  for (const row of rows) {
    const [claim] = await p.query<any>(
      `UPDATE internship_certificates
          SET release_notified_at = NOW()
        WHERE id = ? AND release_notified_at IS NULL`,
      [row.id]
    );
    if (!claim.affectedRows) continue;

    const title = 'Sertifikat tersedia';
    const body = `Sertifikat "${String(row.title || 'Sertifikat magang')}" sudah bisa diunduh di menu Sertifikat.`;
    await createInboxNotification(p, {
      id: `cert-release-${String(row.id).slice(0, 48)}`.slice(0, 64),
      userId: String(row.trainee_id || ''),
      title,
      body,
      tone: 'success',
      tab: 'sertifikat',
      payload: { certificateId: String(row.id) },
    });
    await sendPushToUser(String(row.trainee_id || ''), {
      title,
      body,
      url: '/?tab=sertifikat',
      tag: `certificate-${String(row.id)}`,
    });
    notified += 1;
  }

  return { checked: rows.length, notified };
}
