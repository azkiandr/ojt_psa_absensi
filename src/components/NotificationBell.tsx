import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bell, BellRing, CheckCircle2, Info, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { AppNotification, buildTraineeNotifications, NotificationTone } from '../utils/notifications';
import { formatIndonesianDate, getCurrentTimeWIB, getTodayDateString } from '../utils/dateUtils';
import { api } from '../services/api';
import { AttendanceRevisionRequest, InboxNotification } from '../types';
import {
  PushStatus,
  disableWebPush,
  enableWebPush,
  getPushStatus,
  sendTestWebPush,
  syncWebPush,
} from '../services/push';

const jakartaDateOf = (timestamp: number): string => {
  if (!timestamp) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

type BellNotification = AppNotification & { inboxId?: string };

const toneClasses: Record<NotificationTone, string> = {
  danger: 'bg-[#FCF3F6] text-[#B84469]',
  warning: 'bg-amber-50 text-amber-600',
  info: 'bg-[#EEF5FA] text-[#4C83B5]',
};

const NotificationIcon: React.FC<{ tone: NotificationTone }> = ({ tone }) => {
  if (tone === 'info') return <Info className="h-3.5 w-3.5" />;
  return <AlertTriangle className="h-3.5 w-3.5" />;
};

export const NotificationBell: React.FC = () => {
  const {
    currentUser,
    leaveRequests,
    dailyReports,
    missionSubmissions,
    attendanceRecords,
    schedules,
    settings,
    setActiveTab,
    notifications: inboxItems,
    unreadNotificationCount,
    markNotificationRead,
    markAllNotificationsRead,
  } = useApp();

  const [open, setOpen] = useState(false);
  const [nowTime, setNowTime] = useState(getCurrentTimeWIB());
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState('');
  const [revisionRequests, setRevisionRequests] = useState<AttendanceRevisionRequest[]>([]);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const status = await getPushStatus();
      if (!cancelled) setPushStatus(status);
    };
    void (async () => {
      await syncWebPush();
      await refresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  useEffect(() => {
    let cancelled = false;
    const loadRevisions = async () => {
      try {
        const res = await api.getAttendanceRevisions();
        if (!cancelled && res.success) setRevisionRequests(res.requests || []);
      } catch {
        // ignore
      }
    };
    void loadRevisions();
    const timer = window.setInterval(loadRevisions, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [currentUser.id, currentUser.role]);

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushMessage('');
    const result = await enableWebPush();
    if (result.ok) await sendTestWebPush();
    setPushMessage(result.message);
    setPushStatus(await getPushStatus());
    setPushBusy(false);
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushMessage('');
    const result = await disableWebPush();
    setPushMessage(result.message);
    setPushStatus(await getPushStatus());
    setPushBusy(false);
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNowTime(getCurrentTimeWIB()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const today = getTodayDateString();

  const localNotifications = useMemo<BellNotification[]>(() => {
    if (currentUser.role === 'trainee') {
      const traineeSchedules = schedules.filter(schedule => (schedule.audience || 'peserta') !== 'mentor');
      const all = buildTraineeNotifications({
        userId: currentUser.id,
        leaveRequests,
        dailyReports,
        missionSubmissions,
        attendanceRecords,
        schedules: traineeSchedules,
        settings,
        today,
        nowTime,
      });

      // Revisi presensi: tampilkan yang masih pending atau yang diputus hari ini.
      revisionRequests.forEach(request => {
        if (request.status === 'pending') {
          all.push({
            id: `revision-pending-${request.id}`,
            title: 'Pengajuan revisi presensi menunggu review',
            message: `Tanggal ${request.attendanceDate}: ${request.currentStatus} → ${request.requestedStatus}.`,
            tone: 'warning',
            tab: 'revisi-presensi',
            dateLabel: 'Hari ini',
            timestamp: Date.now(),
          });
          return;
        }
        const reviewedDay = String(request.reviewedAt || '').slice(0, 10);
        if (reviewedDay === today) {
          all.push({
            id: `revision-reviewed-${request.id}`,
            title: request.status === 'approved' ? 'Revisi presensi disetujui' : 'Revisi presensi ditolak',
            message: `Tanggal ${request.attendanceDate}${request.reviewNotes ? ` · ${request.reviewNotes}` : ''}`,
            tone: request.status === 'approved' ? 'info' : 'warning',
            tab: 'revisi-presensi',
            dateLabel: 'Hari ini',
            timestamp: Date.now(),
          });
        }
      });

      // Tampilkan notifikasi hari ini dan sebelumnya (kecuali pengingat "Besok").
      // "Hari ini" selalu di atas.
      return all
        .filter(notification => notification.dateLabel !== 'Besok')
        .sort((a, b) => b.timestamp - a.timestamp);
    }

    const items: BellNotification[] = [];
    const push = (
      id: string,
      title: string,
      message: string,
      tone: NotificationTone,
      tab: string
    ) => {
      items.push({
        id,
        title,
        message,
        tone,
        tab,
        dateLabel: 'Hari ini',
        timestamp: Date.now() - items.length,
      });
    };

    if (currentUser.role === 'admin') {
      const pendingMentorAttendance = attendanceRecords.filter(record =>
        String(record.date).slice(0, 10) === today &&
        record.userRole === 'mentor' &&
        record.verificationStatus === 'pending'
      );
      if (pendingMentorAttendance.length) {
        push(
          'pending-mentor-attendance',
          `${pendingMentorAttendance.length} presensi mentor menunggu verifikasi`,
          'Buka menu Verifikasi Mentor untuk memeriksa presensi instruktur hari ini.',
          'warning',
          'verifikasi-mentor'
        );
      }
    }

    const pendingLeaves = leaveRequests.filter(request => request.status === 'pending');
    if (pendingLeaves.length) {
      push(
        'pending-leaves',
        `${pendingLeaves.length} permohonan izin menunggu verifikasi`,
        currentUser.role === 'mentor'
          ? 'Tinjau pengajuan izin peserta binaan Anda.'
          : 'Tinjau pengajuan izin yang masuk.',
        'warning',
        'izin'
      );
    }

    const pendingReports = dailyReports.filter(report => report.status === 'pending');
    if (pendingReports.length) {
      push(
        'pending-reports',
        `${pendingReports.length} laporan harian menunggu review`,
        'Periksa laporan harian peserta dan berikan catatan bila perlu.',
        'info',
        'laporan-harian'
      );
    }

    const pendingRevisions = revisionRequests.filter(request => {
      if (request.status !== 'pending') return false;
      if (currentUser.role === 'mentor') return !request.requiresAdminReview;
      return true;
    });
    if (pendingRevisions.length) {
      push(
        'pending-revisions',
        `${pendingRevisions.length} pengajuan revisi presensi menunggu review`,
        currentUser.role === 'mentor'
          ? 'Tinjau pengajuan revisi presensi peserta binaan Anda.'
          : 'Tinjau pengajuan revisi presensi yang masuk.',
        'warning',
        'revisi-presensi'
      );
    }

    const reviewedRevisionsToday = revisionRequests.filter(request => {
      if (request.status === 'pending') return false;
      return String(request.reviewedAt || '').slice(0, 10) === today;
    });
    reviewedRevisionsToday.slice(0, 3).forEach(request => {
      push(
        `revision-reviewed-${request.id}`,
        request.status === 'approved' ? 'Revisi presensi disetujui' : 'Revisi presensi ditolak',
        `${request.userName || 'Peserta'} · ${request.attendanceDate}${request.reviewNotes ? ` · ${request.reviewNotes}` : ''}`,
        request.status === 'approved' ? 'info' : 'warning',
        'revisi-presensi'
      );
    });

    if (currentUser.role === 'mentor') {
      const pendingSubmissions = missionSubmissions.filter(submission => submission.status === 'pending');
      if (pendingSubmissions.length) {
        push(
          'pending-submissions',
          `${pendingSubmissions.length} tugas misi menunggu validasi`,
          'Validasi tugas yang dikumpulkan peserta agar poin dapat diberikan.',
          'info',
          'misi'
        );
      }
    }

    const todayAgenda = schedules
      .filter(schedule => schedule.date === today)
      .filter(schedule => {
        const audience = schedule.audience || 'semua';
        return currentUser.role === 'mentor'
          ? audience === 'mentor' || audience === 'semua'
          : true;
      })
      .filter(schedule => (schedule.endTime || schedule.startTime || '23:59') >= nowTime)
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .slice(0, 2);

    todayAgenda.forEach(schedule => {
      push(
        `agenda-${schedule.id}`,
        `Agenda hari ini: ${schedule.title}`,
        `Pukul ${schedule.startTime} WIB${schedule.location ? ` di ${schedule.location}` : ''}.`,
        'info',
        'jadwal'
      );
    });

    return items.sort((a, b) => b.timestamp - a.timestamp);
  }, [
    attendanceRecords,
    currentUser.id,
    currentUser.role,
    dailyReports,
    leaveRequests,
    missionSubmissions,
    nowTime,
    revisionRequests,
    schedules,
    settings,
    today,
  ]);

  const inboxNotifications = useMemo<BellNotification[]>(() => inboxItems.map((item: InboxNotification) => {
    const timestamp = Date.parse(`${String(item.createdAt).replace(' ', 'T')}Z`) || Date.now();
    const createdDay = jakartaDateOf(timestamp);
    return {
      id: `inbox-${item.id}`,
      inboxId: item.id,
      title: item.title,
      message: item.body,
      tone: item.tone === 'danger' || item.tone === 'warning' ? item.tone : 'info',
      tab: item.tab || 'dashboard',
      dateLabel: createdDay === today
        ? 'Hari ini'
        : new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' }).format(new Date(timestamp)),
      timestamp,
    };
  }), [inboxItems, today]);

  // Notifikasi server (cron/persetujuan) digabung dengan ringkasan lokal.
  // Judul+isi yang sama hanya tampil sekali agar badge tidak dobel.
  const notifications = useMemo<BellNotification[]>(() => {
    const seen = new Set<string>();
    return [...inboxNotifications, ...localNotifications]
      .filter(item => {
        const key = `${item.title}|${item.message}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => b.timestamp - a.timestamp);
  }, [inboxNotifications, localNotifications]);

  const todayNotifications = notifications.filter(notification =>
    notification.dateLabel === 'Hari ini' || jakartaDateOf(notification.timestamp) === today
  );
  const previousNotifications = notifications.filter(notification =>
    !(notification.dateLabel === 'Hari ini' || jakartaDateOf(notification.timestamp) === today)
  );
  const count = notifications.length;

  const handleOpenNotification = (notification: BellNotification) => {
    setOpen(false);
    if (notification.inboxId) void markNotificationRead(notification.inboxId);
    setActiveTab(notification.tab);
  };

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(previous => !previous)}
        aria-label="Notifikasi hari ini"
        aria-expanded={open}
        title="Notifikasi hari ini"
        className={`relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border bg-white shadow-xs transition hover:bg-[#EAF2F8] ${
          open ? 'border-[#4C83B5] text-[#28618F]' : 'border-[#E4EAF0] text-[#123B59]'
        }`}
      >
        <Bell className="h-[18px] w-[18px]" />
        {count > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 py-0.5 text-[10px] font-bold leading-none text-white shadow-sm">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute left-0 z-[60] mt-2 w-[min(340px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-[#E4EAF0] bg-white shadow-2xl sm:left-auto sm:right-0">
          <div className="flex items-start justify-between gap-3 border-b border-[#E4EAF0] bg-[#F8FAFB] px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#123B59]">Notifikasi</p>
              <p className="mt-0.5 truncate text-[10px] text-[#6F7F8D]">
                {formatIndonesianDate(today)}
                {unreadNotificationCount > 0 ? ` · ${unreadNotificationCount} belum dibaca` : ''}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {unreadNotificationCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllNotificationsRead()}
                  title="Tandai semua notifikasi dibaca"
                  className="cursor-pointer rounded-lg px-2 py-1 text-[10px] font-semibold text-[#28618F] transition hover:bg-[#EAF2F8]"
                >
                  Tandai dibaca
                </button>
              )}
              <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Tutup notifikasi"
              className="cursor-pointer rounded-lg p-1 text-[#6F7F8D] transition hover:bg-[#EAF2F8] hover:text-[#123B59]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            </div>
          </div>

          {count === 0 ? (
            <div className="flex flex-col items-center gap-2 px-5 py-8 text-center">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E7F6EE] text-[#1F7A4D]">
                <CheckCircle2 className="h-5 w-5" />
              </span>
              <p className="text-xs font-bold text-[#123B59]">Tidak ada notifikasi</p>
              <p className="text-[11px] leading-relaxed text-[#6F7F8D]">
                Semua aktivitas dan tindak lanjut Anda sudah tertangani.
              </p>
            </div>
          ) : (
            <div className="max-h-[360px] overflow-y-auto">
              <div className="border-b border-[#E4EAF0] bg-[#F8FAFB] px-4 py-2">
                <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#28618F]">Hari Ini</p>
              </div>
              {todayNotifications.length === 0 ? (
                <div className="px-4 py-3 text-[11px] text-[#6F7F8D]">Tidak ada notifikasi baru hari ini.</div>
              ) : (
                <div className="divide-y divide-[#E4EAF0]">
                  {todayNotifications.map(notification => (
                    <button
                      key={notification.id}
                      type="button"
                      onClick={() => handleOpenNotification(notification)}
                      className="flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition hover:bg-[#F8FAFB]"
                    >
                      <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${toneClasses[notification.tone]}`}>
                        <NotificationIcon tone={notification.tone} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-bold leading-snug text-[#123B59]">
                          {notification.title}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-[#6F7F8D]">
                          {notification.message}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {previousNotifications.length > 0 && (
                <>
                  <div className="border-y border-[#E4EAF0] bg-[#F8FAFB] px-4 py-2">
                    <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#6F7F8D]">Sebelumnya</p>
                  </div>
                  <div className="divide-y divide-[#E4EAF0]">
                    {previousNotifications.map(notification => (
                      <button
                        key={notification.id}
                        type="button"
                        onClick={() => handleOpenNotification(notification)}
                        className="flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition hover:bg-[#F8FAFB]"
                      >
                        <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${toneClasses[notification.tone]}`}>
                          <NotificationIcon tone={notification.tone} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start justify-between gap-2">
                            <span className="block text-xs font-bold leading-snug text-[#123B59]">
                              {notification.title}
                            </span>
                            <span className="shrink-0 text-[10px] font-medium text-[#8A97A3]">{notification.dateLabel}</span>
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-relaxed text-[#6F7F8D]">
                            {notification.message}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {count > 0 && (
            <div className="border-t border-[#E4EAF0] bg-[#F8FAFB] px-4 py-2.5">
              <p className="text-[10px] font-semibold text-[#6F7F8D]">
                Klik notifikasi untuk membuka halaman terkait.
              </p>
            </div>
          )}

          {pushStatus?.supported && (
            <div className="border-t border-[#E4EAF0] bg-white px-4 py-3">
              {!pushStatus.configured ? (
                <p className="text-[10px] leading-relaxed text-[#6F7F8D]">
                  Notifikasi browser belum diaktifkan di server.
                </p>
              ) : pushStatus.permission === 'denied' ? (
                <div className="flex items-start gap-2">
                  <BellRing className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B84469]" />
                  <p className="text-[10px] leading-relaxed text-[#6F7F8D]">
                    Notifikasi diblokir browser. Izinkan notifikasi lewat pengaturan situs agar
                    pemberitahuan izin, laporan, dan misi tetap masuk.
                  </p>
                </div>
              ) : pushStatus.subscribed && pushStatus.permission === 'granted' ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1 text-[10px] font-bold text-[#1F7A4D]">
                      <BellRing className="h-3 w-3" /> Notifikasi browser aktif
                    </p>
                    <p className="mt-0.5 text-[10px] leading-relaxed text-[#6F7F8D]">
                      Tetap masuk meski aplikasi ditutup.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDisablePush}
                    disabled={pushBusy}
                    className="shrink-0 cursor-pointer rounded-lg border border-[#E4EAF0] px-2 py-1 text-[10px] font-semibold text-[#6F7F8D] transition hover:bg-[#F8FAFB] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Matikan
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleEnablePush}
                  disabled={pushBusy}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#28618F] px-3 py-2 text-[11px] font-semibold text-white transition hover:bg-[#1F4E73] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <BellRing className="h-3.5 w-3.5" />
                  {pushBusy ? 'Mengaktifkan...' : 'Aktifkan notifikasi browser'}
                </button>
              )}
              {pushMessage && (
                <p className="mt-1.5 text-[10px] leading-relaxed text-[#6F7F8D]">{pushMessage}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
