import { ActivitySchedule, AttendanceSettings, AttendanceRecord, DailyReport, LeaveRequest, MissionSubmission } from '../types';
import { formatIndonesianDate } from './dateUtils';

export type NotificationTone = 'danger' | 'warning' | 'info';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  tone: NotificationTone;
  tab: string;
  dateLabel: string;
  timestamp: number;
}

interface NotificationInput {
  userId: string;
  leaveRequests: LeaveRequest[];
  dailyReports: DailyReport[];
  missionSubmissions: MissionSubmission[];
  attendanceRecords: AttendanceRecord[];
  schedules: ActivitySchedule[];
  settings: AttendanceSettings;
  today: string;
  nowTime: string;
}

const parseTimestamp = (value: string | undefined): number => {
  if (!value) return 0;
  const normalized = String(value).trim();
  if (!normalized) return 0;
  const iso = normalized.includes('T') ? normalized : normalized.replace(' ', 'T');
  const parsed = Date.parse(iso);
  if (Number.isFinite(parsed)) return parsed;
  const withTimezone = Date.parse(`${normalized.replace(' ', 'T')}+07:00`);
  return Number.isFinite(withTimezone) ? withTimezone : 0;
};

const timeLabel = (value: string | undefined): string => {
  if (!value) return '-';
  const date = new Date(parseTimestamp(value));
  if (!Number.isFinite(date.getTime()) || !parseTimestamp(value)) return value;
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
};

const timeToMinutes = (value: string | undefined, fallback: number): number => {
  const [hours, minutes] = String(value || '').split(':').map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return fallback;
  return hours * 60 + minutes;
};

/**
 * Susun notifikasi tindak lanjut untuk peserta dari data yang sudah dimuat.
 * Notifikasi bersifat turunan (bukan tabel baru) sehingga selalu konsisten
 * dengan status verifikasi terbaru dari mentor/admin.
 */
export function buildTraineeNotifications(input: NotificationInput): AppNotification[] {
  const { userId, leaveRequests, dailyReports, missionSubmissions, attendanceRecords, schedules, settings, today, nowTime } = input;
  const notifications: AppNotification[] = [];

  leaveRequests
    .filter(leave => leave.userId === userId)
    .forEach(leave => {
      if (leave.status === 'rejected') {
        notifications.push({
          id: `leave-rejected-${leave.id}`,
          title: 'Pengajuan izin ditolak',
          message: `Izin ${leave.type} ${formatIndonesianDate(leave.startDate)} ditolak. ${leave.reviewNotes ? `Catatan mentor: "${leave.reviewNotes}"` : 'Silakan ajukan ulang dengan lampiran yang benar.'}`,
          tone: 'danger',
          tab: 'izin',
          dateLabel: timeLabel(leave.reviewedAt || leave.submittedAt),
          timestamp: parseTimestamp(leave.reviewedAt || leave.submittedAt),
        });
      } else if (leave.status === 'pending') {
        const submitted = parseTimestamp(leave.submittedAt);
        if (submitted && Date.now() - submitted > 2 * 86_400_000) {
          notifications.push({
            id: `leave-followup-${leave.id}`,
            title: 'Pengajuan izin menunggu tindak lanjut',
            message: `Izin ${formatIndonesianDate(leave.startDate)} masih menunggu verifikasi mentor. Hubungi mentor bila mendesak.`,
            tone: 'warning',
            tab: 'izin',
            dateLabel: timeLabel(leave.submittedAt),
            timestamp: submitted,
          });
        }
      }
    });

  dailyReports
    .filter(report => report.traineeId === userId)
    .forEach(report => {
      if (report.status === 'rejected') {
        notifications.push({
          id: `report-rejected-${report.id}`,
          title: 'Laporan harian perlu revisi',
          message: `Laporan ${formatIndonesianDate(report.date)} dikembalikan. ${report.reviewNotes ? `Catatan: "${report.reviewNotes}"` : 'Perbaiki lalu kirim ulang laporan.'}`,
          tone: 'danger',
          tab: 'laporan-harian',
          dateLabel: timeLabel(report.reviewedAt || report.submittedAt),
          timestamp: parseTimestamp(report.reviewedAt || report.submittedAt),
        });
      }
    });

  missionSubmissions
    .filter(submission => submission.traineeId === userId)
    .forEach(submission => {
      if (submission.status === 'rejected') {
        notifications.push({
          id: `mission-rejected-${submission.id}`,
          title: 'Tugas misi perlu diperbaiki',
          message: `"${submission.missionTitle}" dikembalikan. ${submission.feedback ? `Catatan mentor: "${submission.feedback}"` : 'Periksa arahan mentor lalu kumpulkan ulang.'}`,
          tone: 'warning',
          tab: 'misi',
          dateLabel: timeLabel(submission.reviewedAt || submission.submittedAt),
          timestamp: parseTimestamp(submission.reviewedAt || submission.submittedAt),
        });
      }
    });

  // Pengingat agenda khusus peserta: tampilkan agenda hari ini dan besok
  // agar peserta tidak melewatkan kegiatan yang ditujukan kepadanya.
  const tomorrowDate = new Date(`${today}T00:00:00Z`);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const tomorrow = tomorrowDate.toISOString().slice(0, 10);
  const traineeSchedules = schedules.filter(schedule => (schedule.audience || 'peserta') !== 'mentor');

  const pushScheduleReminder = (schedule: ActivitySchedule, dateLabel: string, dayOffset: number) => {
    const locationText = schedule.location ? ` di ${schedule.location}` : '';
    notifications.push({
      id: `schedule-reminder-${schedule.id}`,
      title: `${dateLabel === 'Hari ini' ? 'Agenda hari ini' : 'Pengingat agenda besok'}: ${schedule.title}`,
      message: `Kegiatan dimulai pukul ${schedule.startTime} WIB${locationText}.${schedule.description ? ` ${schedule.description}` : ' Siapkan diri dan hadir tepat waktu.'}`,
      tone: dateLabel === 'Hari ini' ? 'warning' : 'info',
      tab: 'jadwal',
      dateLabel,
      timestamp: Date.now() - dayOffset * 1000,
    });
  };

  traineeSchedules
    .filter(schedule => schedule.date === today && (schedule.endTime || schedule.startTime) >= nowTime)
    .slice(0, 2)
    .forEach(schedule => pushScheduleReminder(schedule, 'Hari ini', 0));
  traineeSchedules
    .filter(schedule => schedule.date === tomorrow)
    .slice(0, 2)
    .forEach(schedule => pushScheduleReminder(schedule, 'Besok', 1));

  // Pengingat check-out: muncul 15 menit sebelum jam pulang sampai pukul 19.00.
  const todayRecord = attendanceRecords.find(record => record.userId === userId && String(record.date).slice(0, 10) === today);
  const nowMinutes = timeToMinutes(nowTime, 0);
  const endMinutes = timeToMinutes(settings.endTime, 17 * 60);
  if (todayRecord?.checkInTime && !todayRecord.checkOutTime && nowMinutes >= endMinutes - 15 && nowMinutes < 19 * 60) {
    notifications.push({
      id: `checkout-reminder-${today}`,
      title: 'Waktunya check-out',
      message: `Anda sudah check-in pukul ${todayRecord.checkInTime}. Jangan lupa check-out sebelum pukul 19.00 WIB agar presensi tercatat lengkap.`,
      tone: 'warning',
      tab: 'dashboard',
      dateLabel: 'Hari ini',
      timestamp: Date.now(),
    });
  }

  return notifications.sort((a, b) => b.timestamp - a.timestamp);
}
