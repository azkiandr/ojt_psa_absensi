import type { Pool, PoolConnection } from 'mysql2/promise';

export interface AttendanceAccess {
  allowed: boolean;
  reason?: string;
  startedOn?: string | null;
  enrollmentStatus?: string | null;
  attendanceEnabled?: boolean;
  batchStatus?: string | null;
}

type Executor = Pool | PoolConnection;

const dateOnly = (value: any) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

/**
 * Menentukan apakah seorang peserta boleh melakukan presensi pada tanggal
 * tertentu. Aturannya:
 * - akun harus aktif;
 * - tanggal tidak boleh sebelum tanggal mulai sesi kehadiran (fallback ke
 *   tanggal bergabung untuk data lama);
 * - bila peserta terdaftar pada batch, saklar presensi enrollment harus aktif.
 *   Batch yang selesai otomatis mematikan saklar ini, dan admin/mentor dapat
 *   mengaktifkannya kembali per orang.
 */
export async function getAttendanceAccess(
  executor: Executor,
  userId: string,
  date: string
): Promise<AttendanceAccess> {
  const [rows] = await executor.query<any[]>(
    `SELECT u.id, u.status, u.joined_date, u.attendance_start_date,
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
     WHERE u.id = ? LIMIT 1`,
    [userId]
  );
  const row = rows[0];
  if (!row) return { allowed: false, reason: 'Akun pengguna tidak ditemukan.' };
  if (String(row.status) !== 'active') {
    return { allowed: false, reason: 'Akun Anda tidak aktif sehingga sesi kehadiran dinonaktifkan.' };
  }

  const startedOn = dateOnly(row.attendance_start_date) || dateOnly(row.joined_date);
  if (startedOn && date < startedOn) {
    return {
      allowed: false,
      reason: `Sesi kehadiran Anda dimulai pada ${startedOn}. Presensi sebelum tanggal tersebut tidak dihitung.`,
      startedOn,
    };
  }

  if (row.enrollment_status) {
    const enabled = Number(row.attendance_enabled) === 1;
    if (!enabled) {
      return {
        allowed: false,
        reason: 'Sesi absensi untuk batch Anda sudah ditutup. Hubungi admin atau mentor untuk mengaktifkannya kembali.',
        startedOn,
        enrollmentStatus: row.enrollment_status,
        attendanceEnabled: false,
        batchStatus: row.batch_status || null,
      };
    }
  }

  return {
    allowed: true,
    startedOn: startedOn || null,
    enrollmentStatus: row.enrollment_status || null,
    attendanceEnabled: row.enrollment_status ? Number(row.attendance_enabled) === 1 : true,
    batchStatus: row.batch_status || null,
  };
}
