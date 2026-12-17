import type { Pool } from 'mysql2/promise';
import { createInboxNotification } from './notifications.js';
import { sendPushToUser } from './push.js';
import { todayWib } from './latePenalty.js';

export interface ScheduleNotificationResult {
  checked: number;
  notified: number;
}

const nextDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

/**
 * Masukkan semua jadwal (hari ini + besok) ke inbox notifikasi dan kirim push.
 * ID deterministik membuat cron yang berjalan berulang tidak mengirim duplikat.
 */
export async function notifySchedules(
  pool: Pool,
  options: { today?: string } = {}
): Promise<ScheduleNotificationResult> {
  const today = options.today || todayWib();
  const tomorrow = nextDate(today);
  const [scheduleRows] = await pool.query<any[]>(
    `SELECT id, title, description, schedule_date, start_time, end_time, location, audience, kejuruan_id
       FROM activity_schedules
      WHERE schedule_date IN (?, ?)
      ORDER BY schedule_date ASC, start_time ASC`,
    [today, tomorrow]
  );
  const [userRows] = await pool.query<any[]>(
    `SELECT id, role, kejuruan_id FROM users WHERE role IN ('trainee','mentor','admin')`
  );

  let checked = 0;
  let notified = 0;
  for (const schedule of scheduleRows) {
    const audience = String(schedule.audience || 'peserta');
    const scheduleKejuruan = String(schedule.kejuruan_id || '');
    const recipients = userRows.filter(user => {
      const role = String(user.role);
      if (audience === 'mentor') return role === 'mentor' || role === 'admin';
      if (audience === 'peserta') return role === 'trainee';
      return true;
    }).filter(user => !scheduleKejuruan || String(user.kejuruan_id || '') === scheduleKejuruan);

    const dayLabel = String(schedule.schedule_date).slice(0, 10) === today ? 'Hari ini' : 'Besok';
    const titlePrefix = dayLabel === 'Hari ini' ? 'Agenda hari ini' : 'Pengingat agenda besok';
    const timeText = String(schedule.start_time || '').slice(0, 5);
    const locationText = schedule.location ? ` di ${schedule.location}` : '';
    const body = `${schedule.title} pukul ${timeText} WIB${locationText}.${schedule.description ? ` ${String(schedule.description).slice(0, 160)}` : ''}`;

    for (const user of recipients) {
      checked += 1;
      const id = `sch-${String(schedule.id).slice(0, 32)}-${String(user.id).slice(0, 24)}`.slice(0, 64);
      const saved = await createInboxNotification(pool, {
        id,
        userId: String(user.id),
        title: `${titlePrefix}: ${String(schedule.title).slice(0, 120)}`,
        body,
        tone: dayLabel === 'Hari ini' ? 'warning' : 'info',
        tab: 'jadwal',
        payload: { scheduleId: String(schedule.id), date: String(schedule.schedule_date).slice(0, 10) },
      });
      if (!saved) continue;
      await sendPushToUser(String(user.id), {
        title: `${titlePrefix}: ${String(schedule.title).slice(0, 120)}`,
        body,
        url: '/?tab=jadwal',
        tag: id,
      }).catch(() => undefined);
      notified += 1;
    }
  }
  return { checked, notified };
}
