import { getPool } from './db.js';

type AbsenRole = 'admin' | 'mentor' | 'trainee';

interface AbsenUserRow {
  id: string;
  role: AbsenRole;
  name: string;
  joined_date: string | null;
  no_absen: string | null;
  kejuruan_id: string | null;
}

const padNoAbsen = (value: number) => String(value).padStart(3, '0');

const normalizeDate = (value: any) => {
  if (!value) return '9999-12-31';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

/**
 * Nomor urut absen disimpan permanen di users.no_absen.
 * Yang sudah punya nomor tidak diubah; hanya pengguna baru yang diisi nomor
 * berikutnya yang belum terpakai pada kelompoknya, urut joined_date lalu nama.
 *
 * Kelompok: peserta per batch, mentor per kejuruan, admin global.
 */
export async function recalcAbsenNumbers(): Promise<void> {
  const pool = getPool();

  const [userRows] = await pool.query<any[]>(
    `SELECT id, role, name, joined_date, no_absen, kejuruan_id FROM users`
  );
  if (!userRows.length) return;

  const [enrollmentRows] = await pool.query<any[]>(
    `SELECT user_id, batch_id FROM batch_enrollments
     ORDER BY user_id, start_date DESC, created_at DESC, id DESC`
  );
  const latestBatchByUser = new Map<string, string>();
  for (const row of enrollmentRows) {
    const userId = String(row.user_id);
    if (!latestBatchByUser.has(userId)) latestBatchByUser.set(userId, String(row.batch_id));
  }

  const groups = new Map<string, AbsenUserRow[]>();
  for (const raw of userRows) {
    const user: AbsenUserRow = {
      id: String(raw.id),
      role: raw.role as AbsenRole,
      name: String(raw.name || ''),
      joined_date: raw.joined_date ?? null,
      no_absen: raw.no_absen ?? null,
      kejuruan_id: raw.kejuruan_id ?? null,
    };

    let groupKey: string;
    if (user.role === 'trainee') {
      groupKey = `trainee:${latestBatchByUser.get(user.id) || 'unbatched'}`;
    } else if (user.role === 'mentor') {
      groupKey = `mentor:${user.kejuruan_id || 'unassigned'}`;
    } else {
      groupKey = 'admin:global';
    }

    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey)!.push(user);
  }

  const updates: Array<{ id: string; noAbsen: string }> = [];

  for (const members of groups.values()) {
    const used = new Set<string>();
    for (const member of members) {
      const current = String(member.no_absen || '').trim();
      if (current) used.add(current);
    }

    const pending = members
      .filter(member => !String(member.no_absen || '').trim())
      .sort((a, b) => {
        const byDate = normalizeDate(a.joined_date).localeCompare(normalizeDate(b.joined_date));
        if (byDate !== 0) return byDate;
        return a.name.localeCompare(b.name, 'id-ID');
      });

    let next = 1;
    for (const member of pending) {
      while (used.has(padNoAbsen(next))) next += 1;
      const noAbsen = padNoAbsen(next);
      used.add(noAbsen);
      updates.push({ id: member.id, noAbsen });
      next += 1;
    }
  }

  for (const update of updates) {
    await pool.query('UPDATE users SET no_absen = ? WHERE id = ? AND (no_absen IS NULL OR no_absen = ?)', [
      update.noAbsen,
      update.id,
      '',
    ]);
  }
}

let pendingRun: Promise<void> | null = null;
let rerunRequested = false;

/** Rekap nomor absen tanpa memblokir alur request. */
export function scheduleAbsenRecalc(): Promise<void> {
  if (pendingRun) {
    rerunRequested = true;
    return pendingRun.then(() => pendingRun ?? Promise.resolve());
  }

  const run = async () => {
    do {
      rerunRequested = false;
      await recalcAbsenNumbers();
    } while (rerunRequested);
  };

  pendingRun = run()
    .catch(error => {
      console.warn('[Absen] Gagal rekap nomor urut absen:', error);
    })
    .finally(() => {
      pendingRun = null;
    });
  return pendingRun;
}
