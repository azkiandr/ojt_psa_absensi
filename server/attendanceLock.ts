import type { Pool, PoolConnection } from 'mysql2/promise';
import { todayWib } from './latePenalty.js';

type Executor = Pool | PoolConnection;

export interface CompletedBatchLock {
  batchId: string;
  batchName: string;
  endDate: string;
  reason: string;
}

const dateOnly = (value: any) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const isCompletedStatus = (value: any) =>
  ['selesai', 'completed', 'done'].includes(String(value || '').trim().toLowerCase());

/**
 * Menentukan apakah tanggal presensi sudah masuk batch yang ditutup.
 * Koreksi pada batch selesai dikunci untuk mentor dan harus melewati admin.
 * Admin sengaja tidak dicek di sini karena admin tetap berhak mengoreksi data historis.
 */
export async function getCompletedBatchLock(
  executor: Executor,
  userId: string,
  date: string
): Promise<CompletedBatchLock | null> {
  const targetDate = dateOnly(date);
  if (!targetDate) return null;

  const [rows] = await executor.query<any[]>(
    `SELECT b.id AS batch_id, b.name AS batch_name, b.status AS batch_status,
            b.start_date AS batch_start_date, b.end_date AS batch_end_date,
            be.start_date AS enrollment_start_date, be.end_date AS enrollment_end_date
       FROM batch_enrollments be
       JOIN batches b ON b.id = be.batch_id
      WHERE be.user_id = ?
      ORDER BY COALESCE(be.start_date, b.start_date) DESC, be.created_at DESC, be.id DESC`,
    [userId]
  );
  if (!rows.length) return null;

  const rangeOf = (row: any) => ({
    start: dateOnly(row.enrollment_start_date) || dateOnly(row.batch_start_date),
    end: dateOnly(row.enrollment_end_date) || dateOnly(row.batch_end_date),
  });

  // Utamakan batch yang memang mencakup tanggal tersebut. Kalau tidak ada,
  // gunakan batch terakhir yang sudah terlewat tanggal akhirnya.
  const inRange = rows.find(row => {
    const { start, end } = rangeOf(row);
    return (!start || targetDate >= start) && (!end || targetDate <= end);
  });
  const candidate = inRange || rows.find(row => {
    const { end } = rangeOf(row);
    return !!end && targetDate > end;
  });
  if (!candidate) return null;

  const { end } = rangeOf(candidate);
  const closed = isCompletedStatus(candidate.batch_status) || (!!end && end < todayWib());
  if (!closed) return null;

  const batchName = String(candidate.batch_name || 'Batch');
  return {
    batchId: String(candidate.batch_id),
    batchName,
    endDate: end,
    reason: `Batch ${batchName} sudah selesai. Koreksi presensi pada batch ini wajib melalui admin.`,
  };
}
