import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import {
  Clock,
  CheckCircle2,
  MapPin,
  FileText,
  Check,
  Calendar,
  AlertTriangle,
  LogIn,
  LogOut,
  CalendarClock,
  CircleCheck,
  CircleX,
  Camera,
  Bell,
  ChevronRight,
  Send,
  X,
  Loader2
} from 'lucide-react';
import { AttendanceRecord } from '../../types';
import {
  getTodayDateString,
  formatIndonesianDate,
  formatShortDate,
  INDONESIAN_MONTHS,
  getCurrentTimeWIB,
  isWeekend,
  isWorkingDay,
  getSpecialDay,
  SPECIAL_DAY_LABELS
} from '../../utils/dateUtils';
import { buildTraineeNotifications } from '../../utils/notifications';
import { getLeaveUsage } from '../../utils/leaveUtils';
import { exportToPDF } from '../../utils/exportUtils';
import { PageHeader } from '../PageHeader';
import { DonutChart } from '../Charts/DonutChart';
import { AttendanceCameraModal } from '../Attendance/AttendanceCameraModal';
import { AttendancePhotoPreviewModal } from '../Attendance/AttendancePhotoPreviewModal';
import { getVerificationMethodLabel, getVerificationStatusLabel } from '../../utils/attendanceVerification';

const scheduleCategoryLabel: Record<string, string> = {
  pelatihan: 'Pelatihan',
  kegiatan: 'Kegiatan',
  evaluasi: 'Evaluasi',
  libur: 'Libur',
  lainnya: 'Lainnya',
};

const scheduleRelativeLabel = (date: string, today: string) => {
  const target = Date.parse(`${date}T00:00:00Z`);
  const current = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(target) || !Number.isFinite(current)) return '';
  const difference = Math.round((target - current) / 86_400_000);
  if (difference === 0) return 'Hari ini';
  if (difference === 1) return 'Besok';
  if (difference > 1 && difference <= 7) return `${difference} hari lagi`;
  return '';
};

export const TraineeDashboard: React.FC = () => {
  const {
    currentUser,
    users,
    certificateSettings,
    kejuruanList,
    attendanceRecords,
    leaveRequests,
    dailyReports,
    missionSubmissions,
    schedules,
    settings,
    clockIn,
    clockOut,
    getTodayRecordForUser,
    submitAbsenceReport,
    setActiveTab
  } = useApp();

  const today = getTodayDateString();
  const isHoliday = isWeekend(today);
  const todaySpecialDay = getSpecialDay(today, settings.specialDays);
  const isNonWorkingToday = isHoliday || !!todaySpecialDay;
  const todayRecord = getTodayRecordForUser(currentUser.id);
  const [currentYear, currentMonth] = today.split('-').map(Number);
  const monthName = INDONESIAN_MONTHS[currentMonth - 1];

  const [dailyNote, setDailyNote] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(getCurrentTimeWIB());
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const availableWorkModes = (settings.enabledWorkModes && settings.enabledWorkModes.length > 0 ? settings.enabledWorkModes : ['WFO', 'WFH', 'WFA']) as Array<'WFO' | 'WFH' | 'WFA'>;
  const [workMode, setWorkMode] = useState<'WFO' | 'WFH' | 'WFA'>((todayRecord?.workMode as 'WFO' | 'WFH' | 'WFA') || availableWorkModes[0] || 'WFO');
  useEffect(() => {
    if (!availableWorkModes.includes(workMode)) {
      setWorkMode(availableWorkModes[0] || 'WFO');
    }
  }, [availableWorkModes.join(','), workMode]);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [previewRecord, setPreviewRecord] = useState<AttendanceRecord | null>(null);
  const [isAbsenceReportOpen, setIsAbsenceReportOpen] = useState(false);
  const [absenceReason, setAbsenceReason] = useState('');
  const [absenceReportDate, setAbsenceReportDate] = useState(today);
  const [isSubmittingAbsenceReport, setIsSubmittingAbsenceReport] = useState(false);
  const [isEarlyLeaveModalOpen, setIsEarlyLeaveModalOpen] = useState(false);
  const [earlyLeaveReason, setEarlyLeaveReason] = useState('');
  const [isSubmittingEarlyLeave, setIsSubmittingEarlyLeave] = useState(false);

  const isCheckedIn = !!todayRecord?.checkInTime;
  const [isCurrentlyLate, setIsCurrentlyLate] = useState(false);
  const [isCheckInClosed, setIsCheckInClosed] = useState(false);
  const isCheckedOut = !!todayRecord?.checkOutTime || (isCheckedIn && isCheckInClosed);

  // Assigned kejuruan & mentor name
  const myKejuruan = kejuruanList.find(k => k.id === currentUser.kejuruanId);
  const mentorName = myKejuruan?.mentorName || 'Instruktur Kejuruan';

  // User's today leave
  const todayLeave = leaveRequests.find(
    l => l.userId === currentUser.id && String(l.startDate).slice(0, 10) <= today && String(l.endDate).slice(0, 10) >= today && l.status === 'approved'
  );
  const todayFullDayLeave = todayLeave && !todayLeave.halfDay ? todayLeave : undefined;
  const todayHalfDayLeave = todayLeave?.halfDay ? todayLeave : undefined;
  const halfDaySession: 'pagi' | 'siang' = todayHalfDayLeave?.halfDaySession === 'siang' ? 'siang' : 'pagi';

  const [currentHour, currentMinute] = currentTime.split(':').map(Number);
  const currentMinutes = (Number.isFinite(currentHour) ? currentHour : 0) * 60 + (Number.isFinite(currentMinute) ? currentMinute : 0);
  const endMinutes = (() => {
    const [hours, minutes] = String(settings.endTime || '17:00').split(':').map(Number);
    return (Number.isFinite(hours) ? hours : 17) * 60 + (Number.isFinite(minutes) ? minutes : 0);
  })();
  const halfDayBoundaryMinutes = 12 * 60;
  const insideHalfDayRestrictedSession = Boolean(todayHalfDayLeave) && (
    (halfDaySession === 'pagi' && currentMinutes < halfDayBoundaryMinutes) ||
    (halfDaySession === 'siang' && currentMinutes >= halfDayBoundaryMinutes)
  );
  const showCheckOutReminder = Boolean(isCheckedIn) && !todayRecord?.checkOutTime && !isNonWorkingToday &&
    currentMinutes >= endMinutes - 15 && currentMinutes < 19 * 60;

  const leaveUsage = useMemo(
    () => getLeaveUsage(currentUser.id, leaveRequests, settings.maxLeaveDaysPerMonth, today),
    [currentUser.id, leaveRequests, settings.maxLeaveDaysPerMonth, today]
  );

  const tomorrow = useMemo(() => {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
  }, [today]);

  // Peserta hanya menerima agenda yang ditujukan untuk peserta atau semua.
  const traineeSchedules = useMemo(
    () => schedules.filter(schedule => (schedule.audience || 'peserta') !== 'mentor'),
    [schedules]
  );

  const agendaReminder = useMemo(() => {
    const sortAgenda = (items: typeof traineeSchedules) =>
      [...items].sort((a, b) => a.startTime.localeCompare(b.startTime));
    const todayAgenda = sortAgenda(traineeSchedules.filter(schedule =>
      schedule.date === today && (schedule.endTime || schedule.startTime) >= currentTime
    ));
    if (todayAgenda.length) return { label: 'Hari ini', schedules: todayAgenda };
    const tomorrowAgenda = sortAgenda(traineeSchedules.filter(schedule => schedule.date === tomorrow));
    if (tomorrowAgenda.length) return { label: 'Besok', schedules: tomorrowAgenda };
    return null;
  }, [traineeSchedules, today, tomorrow, currentTime]);

  const notifications = useMemo(
    () => buildTraineeNotifications({
      userId: currentUser.id,
      leaveRequests,
      dailyReports,
      missionSubmissions,
      attendanceRecords,
      schedules: traineeSchedules,
      settings,
      today,
      nowTime: currentTime,
    }),
    [currentUser.id, leaveRequests, dailyReports, missionSubmissions, attendanceRecords, traineeSchedules, settings, today, currentTime]
  );

  const upcomingSchedules = useMemo(
    () => [...traineeSchedules]
      .filter(schedule => schedule.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
      .slice(0, 4),
    [traineeSchedules, today]
  );

  const myRecords = useMemo(() => {
    return attendanceRecords
      .filter(r => r.userId === currentUser.id)
      .sort((a, b) => {
        // Compare normalized calendar days so both YYYY-MM-DD and SQL/ISO
        // datetime values keep the same newest-first order.
        const dateA = Date.parse(`${String(a.date).slice(0, 10)}T00:00:00Z`);
        const dateB = Date.parse(`${String(b.date).slice(0, 10)}T00:00:00Z`);
        const dayDifference = dateB - dateA;
        if (Number.isFinite(dayDifference) && dayDifference !== 0) return dayDifference;
        if (a.date !== b.date) return String(b.date).localeCompare(String(a.date));
        return (b.checkInTime || '').localeCompare(a.checkInTime || '');
      });
  }, [attendanceRecords, currentUser.id]);

  const monthlyStats = useMemo(() => {
    let hadir = 0;
    let telat = 0;
    let izin = 0;
    let sakit = 0;
    let alpha = 0;

    const monthStr = String(currentMonth).padStart(2, '0');
    const prefix = `${currentYear}-${monthStr}`;

    myRecords.forEach(r => {
      if (r.date.startsWith(prefix) && !isWeekend(r.date.slice(0, 10))) {
        if (r.status === 'hadir') hadir++;
        else if (r.status === 'terlambat') telat++;
        else if (r.status === 'izin') izin++;
        else if (r.status === 'sakit') sakit++;
        else if (r.status === 'alpha') alpha++;
      }
    });

    const totalPresent = hadir + telat;
    const totalRecorded = totalPresent + izin + sakit + alpha;
    const rate = totalRecorded > 0 ? Math.round((totalPresent / totalRecorded) * 100) : 100;

    return { hadir, telat, izin, sakit, alpha, totalPresent, totalRecorded, rate };
  }, [myRecords, currentYear, currentMonth]);

  // Segmen status kehadiran untuk diagram lingkaran (donut) bulan ini.
  const monthlyStatusSegments = useMemo(
    () => [
      { label: 'Hadir', value: monthlyStats.hadir, color: '#4C83B5' },
      { label: 'Terlambat', value: monthlyStats.telat, color: '#F59E0B' },
      { label: 'Izin', value: monthlyStats.izin, color: '#8AB6D6' },
      { label: 'Sakit', value: monthlyStats.sakit, color: '#8B5CF6' },
      { label: 'Alpha', value: monthlyStats.alpha, color: '#F43F5E' },
    ],
    [monthlyStats]
  );

  useEffect(() => {
    const updateTime = () => {
      const [hh, mm] = getCurrentTimeWIB().split(':');
      // Bandingkan HH:MM dengan batas toleransi dari pengaturan admin (mis. 09:00)
      const currentHHMM = `${hh}:${mm}`;
      const lateLimitHHMM = String(settings.lateLimitTime || '09:00').slice(0, 5);
      setCurrentTime(currentHHMM);
      setIsCurrentlyLate(currentHHMM > lateLimitHHMM);
      setIsCheckInClosed(currentHHMM >= '19:00');
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, [settings.lateLimitTime]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const performCheckout = (reason?: string) => {
    if (!navigator.geolocation) {
      setLocationError('Browser atau perangkat ini tidak mendukung GPS.');
      return;
    }
    setIsLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      async position => {
        const coordinates = { lat: position.coords.latitude, lng: position.coords.longitude };
        const result = await clockOut(undefined, coordinates, reason);
        setIsLocating(false);
        setIsSubmittingEarlyLeave(false);
        if (result.success) {
          setIsEarlyLeaveModalOpen(false);
          setEarlyLeaveReason('');
        }
        showToast(result.message);
      },
      error => {
        setIsLocating(false);
        setIsSubmittingEarlyLeave(false);
        setLocationError(error.code === error.PERMISSION_DENIED
          ? 'Izin lokasi ditolak. Aktifkan izin lokasi untuk situs ini, lalu coba lagi.'
          : error.code === error.TIMEOUT
            ? 'Deteksi lokasi terlalu lama. Pastikan GPS aktif, lalu coba lagi.'
            : 'Lokasi belum dapat dideteksi. Pastikan GPS aktif dan coba lagi.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handleAttendance = () => {
    if (isHoliday) {
      setLocationError('Hari Sabtu dan Minggu merupakan hari libur. Presensi hanya dilakukan Senin sampai Jumat.');
      return;
    }
    const specialDay = getSpecialDay(today, settings.specialDays);
    if (specialDay) {
      setLocationError(`${SPECIAL_DAY_LABELS[specialDay.type]}${specialDay.name ? ` (${specialDay.name})` : ''}. Presensi tidak diperlukan pada tanggal ini.`);
      return;
    }
    if (!isCheckedIn && todayFullDayLeave) {
      setLocationError('Anda memiliki izin penuh untuk hari ini. Presensi tidak diperlukan.');
      return;
    }
    if (!isCheckedIn && todayHalfDayLeave && insideHalfDayRestrictedSession) {
      setLocationError(`Anda memiliki izin untuk sesi ${halfDaySession}. Silakan check-in pada sesi yang diizinkan.`);
      return;
    }
    if (!isCheckedIn) {
      setLocationError(null);
      setIsCameraOpen(true);
      return;
    }
    const currentTime = getCurrentTimeWIB();
    if (currentTime < '15:00:00') {
      setEarlyLeaveReason('');
      setIsEarlyLeaveModalOpen(true);
      return;
    }
    performCheckout();
  };

  const handleConfirmEarlyLeave = () => {
    const reason = earlyLeaveReason.trim();
    if (!reason) {
      showToast('Alasan pulang lebih awal wajib diisi.');
      return;
    }
    setIsSubmittingEarlyLeave(true);
    performCheckout(reason);
  };

  const handleConfirmCheckInWithPhoto = async (payload: {
    photoUrl: string;
    coordinates: { lat: number; lng: number };
    locationLabel: string;
  }) => {
    const result = await clockIn(
      dailyNote,
      payload.photoUrl,
      payload.coordinates,
      workMode,
      payload.locationLabel
    );
    if (!result.success) {
      throw new Error(result.message);
    }
    setDailyNote('');
    showToast(result.message);
  };

  const handleSubmitAbsenceReport = async () => {
    const reason = absenceReason.trim();
    if (!reason) {
      showToast('Alasan laporan wajib diisi.');
      return;
    }
    setIsSubmittingAbsenceReport(true);
    const result = await submitAbsenceReport({ userId: currentUser.id, date: absenceReportDate, reason });
    setIsSubmittingAbsenceReport(false);
    showToast(result.message);
    if (result.success) {
      setAbsenceReason('');
      setIsAbsenceReportOpen(false);
    }
  };

  const handleDownloadMyReport = async () => {
    try {
      // Blok "Dibuat oleh" pada laporan pribadi adalah mentor kejuruan:
      // pakai TTD mentor bila tersedia, dengan fallback ke TTD global.
      const mentor = myKejuruan?.mentorId
        ? users.find(user => user.id === myKejuruan.mentorId)
        : undefined;
      const mentorSignerName = mentor?.name || mentorName;
      const mentorSignerRole = 'Instruktur / Mentor Kejuruan';
      await exportToPDF({
        year: currentYear,
        month: currentMonth,
        selectedKejuruanId: currentUser.kejuruanId || 'all',
        kejuruanList,
        trainees: [currentUser],
        records: myRecords,
        signerName: mentorSignerName,
        signerRole: mentorSignerRole,
        signedBy: mentor?.id,
        signedByName: mentorSignerName,
        signedByRole: mentorSignerRole,
        signedAt: today,
        signatureUrl: mentor?.signatureUrl || certificateSettings.signatureUrl || settings.signatureUrl || '',
      });
    } catch (error) {
      console.error('Gagal mengunduh rekap pribadi:', error);
      showToast('Ekspor PDF gagal. Silakan coba lagi.');
    }
  };

  // Calendar generation for mini calendar
  const calendarDays = useMemo(() => {
    const year = currentYear;
    const month = currentMonth - 1; // 0-indexed
    // Monday as first day of week: (day + 6) % 7
    const firstDayIndex = (new Date(year, month, 1).getDay() + 6) % 7;
    const totalDays = new Date(year, month + 1, 0).getDate();
    const days: { day: number | null; dateStr: string }[] = [];

    for (let i = 0; i < firstDayIndex; i++) {
      days.push({ day: null, dateStr: '' });
    }

    for (let d = 1; d <= totalDays; d++) {
      const pad = (n: number) => String(n).padStart(2, '0');
      const dateStr = `${year}-${pad(month + 1)}-${pad(d)}`;
      days.push({ day: d, dateStr });
    }

    return days;
  }, [currentYear, currentMonth]);

  // Determine current status & label
  let statusText = 'Belum absen';
  let statusHelper = 'Belum ada catatan kehadiran hari ini. Silakan lakukan check-in.';
  let statusBadgeClass = 'bg-[#F4F6F8] text-[#6F7F8D]';
  let buttonLabel = 'Check-in Sekarang';
  let isButtonDisabled = false;

  if (isHoliday) {
    statusText = 'Hari Libur';
    statusHelper = 'Hari Sabtu dan Minggu merupakan hari libur. Anda tidak perlu melakukan presensi.';
    statusBadgeClass = 'bg-[#F4F6F8] text-[#6F7F8D]';
    buttonLabel = 'Hari Libur';
    isButtonDisabled = true;
  } else if (todaySpecialDay) {
    statusText = SPECIAL_DAY_LABELS[todaySpecialDay.type];
    statusHelper = `${SPECIAL_DAY_LABELS[todaySpecialDay.type]}${todaySpecialDay.name ? ` (${todaySpecialDay.name})` : ''}. Anda tidak perlu melakukan presensi pada tanggal ini.`;
    statusBadgeClass = todaySpecialDay.type === 'cuti-bersama'
      ? 'bg-amber-50 text-amber-700'
      : todaySpecialDay.type === 'tanpa-kegiatan'
        ? 'bg-indigo-50 text-indigo-700'
        : 'bg-slate-100 text-slate-600';
    buttonLabel = SPECIAL_DAY_LABELS[todaySpecialDay.type];
    isButtonDisabled = true;
  } else if (todayFullDayLeave) {
    statusText = 'Izin Disetujui';
    statusHelper = 'Pengajuan izin/sakit Anda telah disetujui penuh untuk hari ini.';
    statusBadgeClass = 'bg-[#EEF5FA] text-[#4C83B5]';
    buttonLabel = 'Izin Disetujui';
    isButtonDisabled = true;
  } else if (isCheckedOut) {
    statusText = 'Presensi Selesai';
    statusHelper = `Check-out tercatat pukul ${todayRecord?.checkOutTime || '19:00:00'} WIB. Sesi hari ini telah selesai.`;
    statusBadgeClass = 'bg-[#EAF2F8] text-[#28618F]';
    buttonLabel = 'Presensi Hari Ini Selesai';
    isButtonDisabled = true;
  } else if (isCheckInClosed) {
    const autoAlphaDay = !isNonWorkingToday && !todayFullDayLeave && !todayHalfDayLeave && isWorkingDay(today, settings.workDays, settings.specialDays);
    statusText = autoAlphaDay ? 'Alpha' : 'Check-in Ditutup';
    statusHelper = autoAlphaDay
      ? 'Belum melakukan presensi pada hari kerja ini. Sistem menetapkan status Alpha secara otomatis setelah batas check-in berakhir. Jika ada kendala, ajukan laporan ke admin.'
      : 'Batas check-in hari ini sudah berakhir pukul 19.00 WIB.';
    statusBadgeClass = autoAlphaDay ? 'bg-[#FCF3F6] text-[#B84469]' : 'bg-[#F4F6F8] text-[#6F7F8D]';
    buttonLabel = 'Check-in Ditutup';
    isButtonDisabled = true;
  } else if (isCheckedIn) {
    statusText = 'Sudah Check-in';
    statusHelper = `Masuk tercatat pukul ${todayRecord?.checkInTime} WIB. Jika belum check-out, sistem akan otomatis mencatatnya pukul 19.00 WIB.`;
    statusBadgeClass = 'bg-[#EAF2F8] text-[#28618F]';
    buttonLabel = 'Check-out Pulang';
  } else if (todayHalfDayLeave) {
    statusText = 'Izin Setengah Hari';
    statusHelper = insideHalfDayRestrictedSession
      ? `Anda memiliki izin untuk sesi ${halfDaySession}. Presensi tidak diperlukan pada sesi ini.`
      : `Anda memiliki izin untuk sesi ${halfDaySession}. Anda dapat melakukan check-in pada sesi yang diizinkan.`;
    statusBadgeClass = 'bg-[#EEF5FA] text-[#4C83B5]';
    buttonLabel = insideHalfDayRestrictedSession ? 'Sesi Izin' : 'Check-in Sekarang';
    isButtonDisabled = insideHalfDayRestrictedSession;
  }

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-7 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#0D2F47] px-5 py-3 text-center text-sm font-bold text-white shadow-xl flex items-center gap-2 max-w-[92vw] animate-in fade-in slide-in-from-bottom-2">
          <Check className="w-4 h-4 text-[#A9C7DE] shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      <PageHeader
        eyebrow="PRESENSI MAGANG HARIAN"
        title={`Selamat datang, ${currentUser.name}`}
        description={isHoliday
          ? `Hari libur akhir pekan · ${formatIndonesianDate(today)}. Presensi tidak diperlukan.`
          : todaySpecialDay
            ? `${SPECIAL_DAY_LABELS[todaySpecialDay.type]}${todaySpecialDay.name ? ` (${todaySpecialDay.name})` : ''} · ${formatIndonesianDate(today)}. Presensi tidak diperlukan.`
            : formatIndonesianDate(today)}
        showNotifications
      />

      {/* Pengingat agenda khusus peserta */}
      {agendaReminder && (
        <div className="rounded-2xl border border-[#BFE7D2] bg-[#F0FAF4] px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E7F6EE] text-[#1F7A4D]">
                <CalendarClock className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[.12em] text-[#1F7A4D]">
                  Pengingat Agenda Peserta · {agendaReminder.label}
                </p>
                <p className="mt-1 text-sm font-bold text-[#123B59]">
                  {agendaReminder.schedules[0].title}
                  {agendaReminder.schedules.length > 1
                    ? ` +${agendaReminder.schedules.length - 1} agenda lainnya`
                    : ''}
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#4B6B5B]">
                  Pukul {agendaReminder.schedules[0].startTime} WIB
                  {agendaReminder.schedules[0].location ? ` · ${agendaReminder.schedules[0].location}` : ''}
                  {agendaReminder.label === 'Hari ini'
                    ? '. Hadir tepat waktu dan siapkan kebutuhan kegiatan.'
                    : '. Siapkan diri sejak sekarang untuk kegiatan besok.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('jadwal')}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#BFE7D2] bg-white px-3 py-2 text-[11px] font-bold text-[#1F7A4D] transition hover:bg-[#E7F6EE] cursor-pointer"
            >
              Lihat Jadwal <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Check-out reminder */}
      {showCheckOutReminder && (
        <div className="rounded-2xl border border-[#C8DCEB] bg-[#EEF6FB] px-5 py-4 flex items-start gap-3">
          <Clock className="w-5 h-5 text-[#4C83B5] shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-[#123B59]">Waktunya check-out</p>
            <p className="mt-0.5 text-xs text-[#28618F] leading-relaxed">
              Anda sudah check-in pukul <strong>{todayRecord?.checkInTime} WIB</strong>. Jangan lupa
              check-out sebelum pukul <strong>19.00 WIB</strong> agar presensi hari ini tercatat lengkap.
            </p>
          </div>
        </div>
      )}

      {/* Half-day leave info */}
      {todayHalfDayLeave && (
        <div className="rounded-2xl border border-[#C8DCEB] bg-[#EEF6FB] px-5 py-4 flex items-start gap-3">
          <CalendarClock className="w-5 h-5 text-[#4C83B5] shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-[#123B59]">
              Izin setengah hari · sesi {halfDaySession}
            </p>
            <p className="mt-0.5 text-xs text-[#28618F] leading-relaxed">
              {insideHalfDayRestrictedSession
                ? `Sesi ${halfDaySession} Anda tercatat izin. Anda tetap dapat presensi pada sesi ${halfDaySession === 'pagi' ? 'siang' : 'pagi'}.`
                : `Anda dapat melakukan check-in sekarang untuk sesi ${halfDaySession === 'pagi' ? 'siang' : 'pagi'}.`}
            </p>
          </div>
        </div>
      )}

      {/* Monthly leave quota */}
      <div className={`rounded-2xl border px-5 py-4 ${
        leaveUsage.maxDays > 0 && leaveUsage.level === 'exceeded'
          ? 'border-[#F2C6CE] bg-[#FFF1F2]'
          : leaveUsage.maxDays > 0 && leaveUsage.level === 'warning'
            ? 'border-amber-300 bg-amber-50'
            : 'border-[#E4EAF0] bg-white'
      }`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[.12em] text-[#4C83B5]">
              Kuota Izin Bulan Ini
            </p>
            <p className="mt-1 text-sm font-bold text-[#123B59]">
              {leaveUsage.maxDays > 0
                ? `${leaveUsage.approvedDays + leaveUsage.pendingDays} / ${leaveUsage.maxDays} hari terpakai`
                : 'Batas izin bulanan sedang nonaktif'}
            </p>
            <p className="mt-0.5 text-[11px] text-[#6F7F8D]">
              Disetujui {leaveUsage.approvedDays} hari · menunggu {leaveUsage.pendingDays} hari · sisa{' '}
              {Math.max(0, leaveUsage.maxDays - leaveUsage.approvedDays - leaveUsage.pendingDays)} hari
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('izin')}
            className="inline-flex items-center gap-1 rounded-xl border border-[#C8DCEB] bg-white px-3 py-2 text-xs font-bold text-[#28618F] transition hover:bg-[#EAF2F8]"
          >
            Ajukan Izin <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
        {leaveUsage.maxDays > 0 && leaveUsage.level === 'exceeded' && (
          <p className="mt-2 text-[11px] font-semibold text-[#9F2945]">
            Kuota izin bulan ini sudah terlampaui. Izin biasa akan ditolak; sakit tetap dapat diajukan
            dengan surat keterangan.
          </p>
        )}
        {leaveUsage.maxDays > 0 && leaveUsage.level === 'warning' && (
          <p className="mt-2 text-[11px] font-semibold text-amber-700">
            Anda mendekati batas izin bulan ini. Sisa kuota{' '}
            {Math.max(0, leaveUsage.maxDays - leaveUsage.approvedDays - leaveUsage.pendingDays)} hari.
          </p>
        )}
      </div>

      {/* Notifications & follow-ups */}
      {notifications.length > 0 && (
        <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-[#4C83B5]" />
              <h2 className="text-sm font-bold text-[#123B59]">Notifikasi & Tindak Lanjut</h2>
            </div>
            <span className="rounded-full bg-[#EAF2F8] px-2.5 py-1 text-[10px] font-bold text-[#4C83B5]">
              {notifications.length}
            </span>
          </div>
          <div className="mt-3 divide-y divide-[#E4EAF0]">
            {notifications.slice(0, 4).map(notification => (
              <button
                key={notification.id}
                type="button"
                onClick={() => setActiveTab(notification.tab)}
                className="flex w-full items-start gap-3 py-3 text-left first:pt-0 last:pb-0"
              >
                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                  notification.tone === 'danger'
                    ? 'bg-[#FCF3F6] text-[#B84469]'
                    : notification.tone === 'warning'
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-[#EEF5FA] text-[#4C83B5]'
                }`}>
                  <AlertTriangle className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-[#123B59]">{notification.title}</span>
                    <span className="text-[10px] text-[#6F7F8D]">{notification.dateLabel}</span>
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-[#6F7F8D]">
                    {notification.message}
                  </span>
                </span>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#A9C7DE]" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Late Warning Banner — tampil jika belum check-in dan sudah lewat jam masuk */}
      {isCurrentlyLate && !isCheckedIn && !todayFullDayLeave && !isNonWorkingToday && !insideHalfDayRestrictedSession && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-amber-800">
              Perhatian: Kamu Terlambat!
            </p>
            <p className="mt-0.5 text-xs text-amber-700 leading-relaxed">
              Batas toleransi check-in hari ini pukul{' '}
              <strong>{String(settings.lateLimitTime || '09:00').slice(0, 5)} WIB</strong>. Check-in
              setelah jam tersebut akan dicatat sebagai <strong>Terlambat</strong> dan mengurangi{' '}
              <strong>{settings.latePointPenaltyPerMinute ?? 1} poin Hall of Fame</strong> untuk
              setiap menit keterlambatan. Segera lakukan check-in sekarang.
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-5">
      {/* 1. Summary Cards (Matching style.html) */}
      <section className="order-2 grid grid-cols-1 gap-4 sm:order-1 sm:grid-cols-3">
        {/* Hadir */}
        <article className="metric-card soft-hover surface rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF2F8] text-[#4C83B5]">
              <CircleCheck className="h-4 w-4" />
            </span>
            <span className="text-[10px] font-bold text-[#4C83B5] uppercase tracking-wider">
              BULAN INI
            </span>
          </div>
          <p className="mt-5 text-3xl font-bold text-[#123B59] tabular-nums">
            {monthlyStats.totalPresent}
          </p>
          <p className="mt-1 text-xs font-bold text-[#4C83B5]">
            Hadir ({monthlyStats.rate}%)
          </p>
        </article>

        {/* Izin */}
        <article className="metric-card soft-hover surface rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF5FA] text-[#4C83B5]">
              <CalendarClock className="h-4 w-4" />
            </span>
            <span className="text-[10px] font-bold text-[#6F7F8D] uppercase tracking-wider">
              BULAN INI
            </span>
          </div>
          <p className="mt-5 text-3xl font-bold text-[#123B59] tabular-nums">
            {monthlyStats.izin + monthlyStats.sakit}
          </p>
          <p className="mt-1 text-xs font-bold text-[#4C83B5]">
            Izin & Sakit
          </p>
        </article>

        {/* Alpha */}
        <article className="metric-card soft-hover surface rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FCF3F6] text-[#D95B83]">
              <CircleX className="h-4 w-4" />
            </span>
            <span className="text-[10px] font-bold text-[#6F7F8D] uppercase tracking-wider">
              BULAN INI
            </span>
          </div>
          <p className="mt-5 text-3xl font-bold text-[#123B59] tabular-nums">
            {monthlyStats.alpha}
          </p>
          <p className="mt-1 text-xs font-bold text-[#D95B83]">
            Alpha
          </p>
        </article>
      </section>

      {/* Status kehadiran bulanan — diagram lingkaran (donut) */}
      <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
              AKTIVITAS BULANAN
            </p>
            <h2 className="mt-1 text-xl font-bold text-[#123B59]">
              Status Kehadiran Bulan Ini
            </h2>
            <p className="mt-1 text-xs text-[#6F7F8D]">
              Persentase kehadiran dan distribusi status presensi.
            </p>
          </div>
          <span className="rounded-full bg-[#EAF2F8] px-3 py-1 text-xs font-bold text-[#28618F]">
            Hadir ({monthlyStats.rate}%)
          </span>
        </div>

        <div className="mt-4 flex flex-col items-center gap-5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-5 sm:flex-row sm:justify-between">
          <DonutChart
            segments={monthlyStatusSegments}
            size={180}
            thickness={22}
            centerValue={`${monthlyStats.rate}%`}
            centerLabel="Kehadiran"
          />

          <div className="w-full space-y-2 sm:max-w-md">
            {monthlyStatusSegments.map(segment => (
              <div
                key={segment.label}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#E4EAF0] bg-white px-3.5 py-2"
              >
                <span className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: segment.color }}
                  />
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#6F7F8D]">{segment.label}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-bold tabular-nums text-[#123B59]">{segment.value}</span>
                  <span className="block text-[10px] font-semibold text-[#6F7F8D]">
                    {monthlyStats.totalRecorded > 0
                      ? Math.round((segment.value / monthlyStats.totalRecorded) * 100)
                      : 0}
                    %
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 2. Middle Section: Today's Status & Today's Activity */}
      <div className="order-1 grid gap-5 sm:order-2 xl:grid-cols-12">
        {/* Left: Presensi Hari Ini (today-status-card) */}
        <section className="surface soft-hover rounded-2xl p-5 sm:p-6 xl:col-span-7 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
                  PRESENSI HARI INI
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <h2 className="text-2xl font-bold text-[#123B59]">
                    {statusText}
                  </h2>
                  <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${statusBadgeClass}`}>
                    {statusText}
                  </span>
                </div>
                <p className="mt-2 max-w-lg text-sm leading-relaxed text-[#6F7F8D]">
                  {statusHelper}
                </p>
              </div>

              <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
                isCheckedIn ? 'bg-[#EAF2F8] text-[#28618F]' : 'bg-[#F4F6F8] text-[#4C83B5]'
              }`}>
                <Clock className="h-5 w-5" />
              </span>
            </div>

            {/* Verification Status Banner if checked in */}
            {isCheckedIn && (
              <div className="mt-4 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  {todayRecord?.verificationStatus === 'verified' ? (
                    <>
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#4C83B5] text-white">
                        <Check className="h-3.5 w-3.5" />
                      </span>
                      <div>
                        <p className="text-xs font-bold text-[#123B59]">
                          Kehadiran {getVerificationStatusLabel(todayRecord)}
                        </p>
                        <p className="text-[11px] text-[#6F7F8D]">
                          Metode verifikasi: {getVerificationMethodLabel(todayRecord)}
                          {todayRecord.verifiedBy ? ` · Oleh: ${todayRecord.verifiedBy}` : ''}
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-white">
                        <AlertTriangle className="h-3.5 w-3.5" />
                      </span>
                      <div>
                        <p className="text-xs font-bold text-[#123B59]">
                          Menunggu Validasi Mentor ({mentorName})
                        </p>
                        <p className="text-[11px] text-[#6F7F8D]">
                          Mentor kejuruan Anda akan memverifikasi presensi ini di kelas.
                        </p>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Date & Location Info Box */}
            <div className="mt-4 grid gap-3 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 sm:grid-cols-2">
              <div>
                <p className="text-[9px] font-bold tracking-[.11em] text-[#6F7F8D]">
                  TANGGAL PRESENSI
                </p>
                <p className="mt-1 text-sm font-bold text-[#123B59]">
                  {formatIndonesianDate(today)}
                </p>
              </div>
              <div className="sm:text-right">
                <p className="text-[9px] font-bold tracking-[.11em] text-[#6F7F8D]">
                  LOKASI PELATIHAN
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[#4C83B5] sm:justify-end">
                  <span className="h-2 w-2 rounded-full bg-[#4C83B5]"></span>
                  <span>{settings.officeLocation.name}</span>
                </p>
              </div>
            </div>

            {!isCheckedIn && !todayFullDayLeave && !isNonWorkingToday && (
              <div className="mt-4">
                <label htmlFor="attendance-daily-note" className="text-xs font-bold text-[#123B59]">
                  Catatan / Agenda Pelatihan Hari Ini (Opsional)
                </label>
                <input
                  id="attendance-daily-note"
                  type="text"
                  value={dailyNote}
                  onChange={event => setDailyNote(event.target.value)}
                  placeholder="Contoh: Praktik modul kejuruan, instalasi server..."
                  className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                />
              </div>
            )}

          </div>

          {/* Big Action Button (Matching style.html) */}
          <div className="mt-5">
            {!todayFullDayLeave && !isNonWorkingToday && (
              <fieldset className="mb-3" disabled={isCheckedIn}>
                <legend className="mb-2 text-xs font-bold text-[#123B59]">Mode kerja hari ini</legend>
                <div className={`grid gap-2 ${availableWorkModes.length === 1 ? 'grid-cols-1' : availableWorkModes.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  {availableWorkModes.map(mode => (
                    <button key={mode} type="button" aria-pressed={(todayRecord?.workMode || workMode) === mode} onClick={() => setWorkMode(mode)} className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${(todayRecord?.workMode || workMode) === mode ? 'border-[#28618F] bg-[#EAF2F8] text-[#28618F]' : 'border-[#E4EAF0] bg-white text-[#6F7F8D]'} disabled:cursor-not-allowed disabled:opacity-70`}>
                      {mode === 'WFO' ? 'WFO · Kantor' : mode === 'WFH' ? 'WFH · Rumah' : 'WFA · Fleksibel'}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="mb-3 flex items-start gap-2 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3.5 py-3 text-xs text-[#28618F]">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {isHoliday
                  ? 'Tidak perlu melakukan check-in atau check-out pada hari libur.'
                  : todaySpecialDay
                    ? `Tidak perlu melakukan check-in atau check-out pada ${SPECIAL_DAY_LABELS[todaySpecialDay.type].toLowerCase()}${todaySpecialDay.name ? ` (${todaySpecialDay.name})` : ''}.`
                    : isCheckedIn
                    ? 'Check-out: Lokasi GPS tetap direkam tanpa batasan radius kantor (bisa check-out dari mana saja seperti WFA).'
                    : (todayRecord?.workMode || workMode) === 'WFO'
                      ? `Check-in WFO: GPS harus berada dalam radius ${settings.officeLocation.radiusMeters} m dari ${settings.officeLocation.name}.`
                      : (todayRecord?.workMode || workMode) === 'WFH'
                        ? 'Mode WFH: Lokasi GPS tetap direkam, tanpa batas jarak dari kantor.'
                        : 'Mode WFA: Lokasi GPS tetap direkam, tanpa batas jarak dari kantor.'}
              </span>
            </div>
            {locationError && (
              <p role="alert" className="mb-3 rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-3.5 py-3 text-xs font-semibold text-[#B84469]">{locationError}</p>
            )}
            {isHoliday ? (
              <button
                type="button"
                disabled
                className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-100 px-5 py-4 font-bold text-slate-600 cursor-not-allowed"
              >
                <Calendar className="h-5 w-5" />
                <span>Hari Libur · Presensi Tidak Diperlukan</span>
              </button>
            ) : !isCheckedIn ? (
              <button
                type="button"
                onClick={handleAttendance}
                disabled={isButtonDisabled || isLocating}
                className="w-full flex items-center justify-center gap-3 rounded-xl px-5 py-4 font-bold text-white transition hover:-translate-y-0.5 disabled:opacity-50 disabled:cursor-not-allowed bg-[#123B59] hover:bg-[#0D2F47] cursor-pointer shadow-sm"
              >
                <LogIn className="h-5 w-5" />
                <span>{isLocating ? 'Mendeteksi lokasi...' : buttonLabel}</span>
                <span className="ml-1 h-2 w-2 rounded-full bg-[#D95B83]"></span>
              </button>
            ) : !isCheckedOut ? (
              <button
                type="button"
                onClick={handleAttendance}
                disabled={isButtonDisabled || isLocating}
                className="w-full flex items-center justify-center gap-3 rounded-xl px-5 py-4 font-bold text-white transition hover:-translate-y-0.5 disabled:opacity-50 disabled:cursor-not-allowed bg-[#123B59] hover:bg-[#0D2F47] cursor-pointer shadow-sm"
              >
                <LogOut className="h-5 w-5" />
                <span>{isLocating ? 'Mendeteksi lokasi...' : 'Check-out Pulang'}</span>
                <span className="ml-1 h-2 w-2 rounded-full bg-[#D95B83]"></span>
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="w-full flex items-center justify-center gap-2 rounded-xl px-5 py-4 font-bold bg-[#EAF2F8] text-[#28618F] cursor-not-allowed"
              >
                <CheckCircle2 className="h-5 w-5" />
                <span>Presensi Hari Ini Lengkap ({todayRecord?.checkInTime} - {todayRecord?.checkOutTime} WIB)</span>
              </button>
            )}

            {!isNonWorkingToday && !todayFullDayLeave && (!isCheckedIn || statusText === 'Alpha') && (
              <button
                type="button"
                onClick={() => {
                  setAbsenceReason('');
                  setAbsenceReportDate(today);
                  setIsAbsenceReportOpen(true);
                }}
                className="mt-3 w-full flex items-center justify-center gap-2 rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-5 py-3.5 text-sm font-bold text-[#B84469] transition hover:bg-[#F9E8EF] cursor-pointer"
              >
                <Send className="h-4 w-4" />
                <span>Ajukan Laporan Absensi ke Admin</span>
              </button>
            )}
          </div>
        </section>

        {/* Right: Aktivitas Hari Ini (activity-card) */}
        <aside className="surface soft-hover rounded-2xl p-5 xl:col-span-5 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
                  AKTIVITAS HARI INI
                </p>
                <h2 className="mt-1 text-xl font-bold text-[#123B59]">
                  Ringkasan presensi
                </h2>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                isNonWorkingToday ? 'bg-slate-100 text-slate-600' : isCheckedOut ? 'bg-[#EAF2F8] text-[#28618F]' : isCheckedIn ? 'bg-[#EEF5FA] text-[#4C83B5]' : 'bg-[#F4F6F8] text-[#6F7F8D]'
              }`}>
                {isHoliday ? 'Hari Libur' : todaySpecialDay ? SPECIAL_DAY_LABELS[todaySpecialDay.type] : isCheckedOut ? 'Selesai' : isCheckedIn ? 'Dalam Sesi' : 'Belum Absen'}
              </span>
            </div>

            {/* Timeline matching style.html */}
            <div className="relative mt-6">
              <div className="timeline-line"></div>

              {/* Check-In Point */}
              <div className="relative flex gap-3 pb-6">
                <span
                  className={`z-10 flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                    isCheckedIn ? 'bg-[#4C83B5] text-white' : 'bg-[#EAF2F8] text-[#4C83B5]'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" />
                </span>
                <div>
                  <p className="text-[10px] font-bold tracking-[.08em] text-[#6F7F8D]">
                    CHECK-IN
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-[#123B59]">
                    {todayRecord?.checkInTime ? `${todayRecord.checkInTime} WIB` : isNonWorkingToday ? 'Tidak diperlukan' : 'Belum tercatat'}
                  </p>
                  <p className="mt-0.5 text-xs text-[#6F7F8D]">
                    {todayRecord?.workMode || workMode} · {todayRecord?.notes || settings.officeLocation.name}
                  </p>
                  {(todayRecord?.checkInCoordinates || todayRecord?.coordinates) && (
                    <a className="mt-1 inline-flex text-xs font-semibold text-[#28618F] hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${(todayRecord.checkInCoordinates || todayRecord.coordinates)!.lat},${(todayRecord.checkInCoordinates || todayRecord.coordinates)!.lng}`}>
                      Lihat lokasi check-in di Maps
                    </a>
                  )}
                  {todayRecord?.photoUrl && (
                    <button
                      type="button"
                      onClick={() => setPreviewRecord(todayRecord)}
                      className="mt-2 flex items-center gap-2 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] p-1.5 pr-3 text-left hover:bg-[#EAF2F8] transition cursor-pointer"
                    >
                      <img
                        src={todayRecord.photoUrl}
                        alt="Bukti foto check-in"
                        className="h-9 w-9 rounded-lg object-cover border border-[#C8DCEB]"
                      />
                      <span className="text-[11px] font-bold text-[#28618F] inline-flex items-center gap-1">
                        <Camera className="h-3 w-3" />
                        Lihat Foto Watermark
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Check-Out Point */}
              <div className="relative flex gap-3">
                <span
                  className={`z-10 flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                    isCheckedOut ? 'bg-[#4C83B5] text-white' : 'bg-[#F4F6F8] text-[#6F7F8D]'
                  }`}
                >
                  <LogOut className="h-3.5 w-3.5" />
                </span>
                <div>
                  <p className="text-[10px] font-bold tracking-[.08em] text-[#6F7F8D]">
                    CHECK-OUT
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-[#123B59]">
                    {todayRecord?.checkOutTime ? `${todayRecord.checkOutTime} WIB` : isNonWorkingToday ? 'Tidak diperlukan' : 'Menunggu check-out'}
                  </p>
                  <p className="mt-0.5 text-xs text-[#6F7F8D]">
                    {todayRecord?.checkOutTime ? 'Check-out telah berhasil tercatat.' : isNonWorkingToday ? `Tidak ada check-out pada ${todaySpecialDay ? SPECIAL_DAY_LABELS[todaySpecialDay.type].toLowerCase() : 'hari libur'}.` : 'Lakukan check-out saat aktivitas selesai (lokasi GPS tercatat tanpa batasan radius).'}
                  </p>
                  {todayRecord?.checkOutCoordinates && (
                    <a className="mt-1 inline-flex text-xs font-semibold text-[#28618F] hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${todayRecord.checkOutCoordinates.lat},${todayRecord.checkOutCoordinates.lng}`}>
                      Lihat lokasi check-out di Maps
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Quick Guidance Box */}
          <div className="mt-6 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3 text-xs text-[#6F7F8D] space-y-1">
            <p className="font-bold text-[#123B59]">Aturan Absensi:</p>
            <p className="text-[11px] leading-relaxed">
              Jam Masuk: <strong className="text-[#123B59]">{String(settings.startTime || '09:00').slice(0, 5)} WIB</strong>
              {' '}&middot; Pulang: <strong className="text-[#123B59]">{String(settings.endTime || '17:00').slice(0, 5)} WIB</strong>.
            </p>
            <p className="text-[11px] leading-relaxed text-amber-700">
              ⚠ Check-in lebih dari pukul{' '}
              <strong>{String(settings.lateLimitTime || '09:00').slice(0, 5)} WIB</strong> dihitung{' '}
              <strong>Terlambat</strong> dan mengurangi{' '}
              <strong>{settings.latePointPenaltyPerMinute ?? 1} poin</strong> Hall of Fame per menit
              keterlambatan.
            </p>
            <p className="text-[11px] leading-relaxed text-amber-700">
              ⚠ Hari kerja tanpa absen sejak 1 Oktober 2026 (kecuali izin/sakit yang disetujui)
              mengurangi <strong>{settings.absentPointPenaltyPerDay ?? 1} poin</strong> Hall of Fame
              per hari.
            </p>
          </div>
        </aside>
      </div>
      </div>

      {/* 3. Agenda Kegiatan Mendatang */}
      <section className="surface rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
              AGENDA MENDATANG
            </p>
            <h2 className="mt-1 text-xl font-bold text-[#123B59]">
              Jadwal kegiatan berikutnya
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('jadwal')}
            className="text-xs font-bold text-[#4C83B5] hover:underline cursor-pointer"
          >
            Buka kalender &amp; semua jadwal
          </button>
        </div>

        {upcomingSchedules.length === 0 ? (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-4 py-4">
            <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-[#4C83B5]" />
            <div>
              <p className="text-sm font-bold text-[#123B59]">Belum ada agenda mendatang</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#6F7F8D]">
                Jadwal kegiatan dari admin atau mentor kejuruan akan muncul di bagian ini secara otomatis.
              </p>
            </div>
          </div>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {upcomingSchedules.map(schedule => {
              const relative = scheduleRelativeLabel(schedule.date, today);
              return (
                <button
                  key={schedule.id}
                  type="button"
                  onClick={() => setActiveTab('jadwal')}
                  className="group flex h-full flex-col rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 text-left transition hover:border-[#C8DCEB] hover:bg-[#EEF6FB] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[10px] font-bold text-[#4C83B5]">
                      <CalendarClock className="h-3 w-3" />
                      {formatShortDate(schedule.date)}
                    </span>
                    <span className={`text-[10px] font-bold ${relative === 'Hari ini' ? 'text-[#D95B83]' : 'text-[#6F7F8D]'}`}>
                      {relative || scheduleCategoryLabel[schedule.category] || 'Agenda'}
                    </span>
                  </div>
                  <p className="mt-2.5 line-clamp-2 text-sm font-bold leading-snug text-[#123B59] group-hover:text-[#28618F]">
                    {schedule.title}
                  </p>
                  <div className="mt-2 space-y-1 text-[11px] text-[#6F7F8D]">
                    <p className="inline-flex items-center gap-1.5">
                      <Clock className="h-3 w-3 text-[#4C83B5]" />
                      {schedule.startTime}{schedule.endTime ? `–${schedule.endTime}` : ''} WIB
                    </p>
                    {schedule.location && (
                      <p className="inline-flex items-center gap-1.5">
                        <MapPin className="h-3 w-3 text-[#4C83B5]" />
                        <span className="line-clamp-1">{schedule.location}</span>
                      </p>
                    )}
                  </div>
                  <span className="mt-auto inline-flex items-center gap-1 pt-2 text-[10px] font-bold text-[#4C83B5]">
                    {scheduleCategoryLabel[schedule.category] || 'Kegiatan'}
                    <ChevronRight className="h-3 w-3" />
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Bottom Section: Mini Calendar & Recent History List */}
      <div className="grid gap-5 xl:grid-cols-12">
        {/* Left: Kalender Kehadiran (mini-calendar-card) */}
        <section className="surface rounded-2xl p-5 xl:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
                REKAP BULANAN
              </p>
              <h2 className="mt-1 text-xl font-bold text-[#123B59]">
                Kalender kehadiran
              </h2>
            </div>
            <span className="rounded-full bg-[#F4F6F8] px-3 py-1.5 text-xs font-semibold text-[#6F7F8D]">
              {monthName} {currentYear}
            </span>
          </div>

          {/* Days Header */}
          <div className="mt-5 grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-[#6F7F8D]">
            <span>Sn</span>
            <span>Sl</span>
            <span>Ra</span>
            <span>Ka</span>
            <span>Ju</span>
            <span>Sa</span>
            <span>Mg</span>
          </div>

          {/* Calendar Cells */}
          <div className="mt-2 grid grid-cols-7 gap-1">
            {calendarDays.map((item, idx) => {
              if (!item.day) {
                return <div key={`empty-${idx}`} className="h-10" />;
              }

              const rec = myRecords.find(r => r.date === item.dateStr);
              const isToday = item.dateStr === today;
              const isWeekendDay = isWeekend(item.dateStr);
              const specialDay = getSpecialDay(item.dateStr, settings.specialDays);

              let cellClass = 'bg-[#F8FAFB] text-[#6F7F8D]';
              let statusLabel = rec ? rec.status : 'Belum ada data';
              if (specialDay) {
                if (specialDay.type === 'cuti-bersama') {
                  cellClass = 'bg-amber-50 text-amber-700';
                  statusLabel = `Cuti Bersama${specialDay.name ? ` - ${specialDay.name}` : ''}`;
                } else if (specialDay.type === 'tanpa-kegiatan') {
                  cellClass = 'bg-indigo-50 text-indigo-700';
                  statusLabel = `Tanpa Kegiatan${specialDay.name ? ` - ${specialDay.name}` : ''}`;
                } else {
                  cellClass = 'bg-slate-100 text-slate-500';
                  statusLabel = `Libur${specialDay.name ? ` - ${specialDay.name}` : ''}`;
                }
              } else if (rec?.status === 'hadir' || rec?.status === 'terlambat') {
                cellClass = 'bg-[#EAF2F8] text-[#28618F]';
              } else if (rec?.status === 'izin' || rec?.status === 'sakit') {
                cellClass = 'bg-[#EEF5FA] text-[#4C83B5]';
              } else if (rec?.status === 'alpha') {
                cellClass = 'bg-[#FCF3F6] text-[#B84469]';
              } else if (isWeekendDay) {
                cellClass = 'bg-slate-100 text-slate-400';
                statusLabel = 'Libur akhir pekan';
              }

              return (
                <div
                  key={item.dateStr}
                  title={`${item.dateStr}: ${statusLabel}`}
                  className={`calendar-cell flex items-center justify-center rounded-xl text-xs font-bold transition ${cellClass} ${
                    isToday ? 'today ring-2 ring-[#4C83B5]' : ''
                  }`}
                >
                  {item.day}
                </div>
              );
            })}
          </div>

          {/* Legend from style.html */}
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-[11px] font-medium text-[#6F7F8D] border-t border-[#E4EAF0] pt-3">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#4C83B5]"></span>
              <span>Hadir</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#A9C7DE]"></span>
              <span>Izin / Sakit</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#D95B83]"></span>
              <span>Alpha</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-400"></span>
              <span>Libur</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-500"></span>
              <span>Cuti Bersama</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-indigo-500"></span>
              <span>Tanpa Kegiatan</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#DDE5EB]"></span>
              <span>Belum ada data</span>
            </span>
          </div>
        </section>

        {/* Right: Riwayat Terbaru (matching style.html recent-history) */}
        <section className="surface rounded-2xl p-5 xl:col-span-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
                  AKTIVITAS
                </p>
                <h2 className="mt-1 text-lg font-bold text-[#123B59]">
                  Riwayat terbaru
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('rekap')}
                className="text-xs font-bold text-[#4C83B5] hover:underline cursor-pointer"
              >
                Lihat semua
              </button>
            </div>

            <div className="mt-3 divide-y divide-[#E4EAF0]">
              {myRecords.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#6F7F8D]">
                  Belum ada aktivitas presensi.
                </p>
              ) : (
                myRecords.slice(0, 5).map(rec => {
                  let badgeStyle = 'bg-[#F4F6F8] text-[#6F7F8D]';
                  if (rec.status === 'hadir' || rec.status === 'terlambat') {
                    badgeStyle = 'bg-[#EAF2F8] text-[#28618F]';
                  } else if (rec.status === 'izin' || rec.status === 'sakit') {
                    badgeStyle = 'bg-[#EEF5FA] text-[#4C83B5]';
                  } else if (rec.status === 'alpha') {
                    badgeStyle = 'bg-[#FCF3F6] text-[#B84469]';
                  }

                  return (
                    <div key={rec.id} className="flex items-center justify-between gap-3 py-3">
                      <div>
                        <p className="text-sm font-bold text-[#123B59]">
                          {formatShortDate(rec.date)}
                        </p>
                        <p className="mt-0.5 text-xs text-[#6F7F8D]">
                          {rec.checkInTime ? `${rec.checkInTime} WIB` : '-'} &middot; {rec.workMode || 'WFO'} &middot; {rec.notes || 'Lokasi tercatat'}
                        </p>
                        {(rec.checkInCoordinates || rec.coordinates || rec.checkOutCoordinates || rec.photoUrl) && <div className="mt-1 flex flex-wrap gap-3 text-[10px] font-semibold">
                          {(rec.checkInCoordinates || rec.coordinates) && <a className="text-[#28618F] hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${(rec.checkInCoordinates || rec.coordinates)!.lat},${(rec.checkInCoordinates || rec.coordinates)!.lng}`}>Check-in Maps</a>}
                          {rec.checkOutCoordinates && <a className="text-[#28618F] hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${rec.checkOutCoordinates.lat},${rec.checkOutCoordinates.lng}`}>Check-out Maps</a>}
                          {rec.photoUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewRecord(rec)}
                              className="text-[#4C83B5] hover:underline cursor-pointer inline-flex items-center gap-1"
                            >
                              <Camera className="h-3 w-3" />
                              <span>Foto</span>
                            </button>
                          )}
                        </div>}
                        <div className="mt-1 text-[10px] text-[#6F7F8D]">
                          {rec.verificationStatus === 'verified'
                            ? <>Metode verifikasi: <span className="font-semibold text-[#123B59]">{getVerificationMethodLabel(rec)}</span>{rec.verifiedBy ? ` · Oleh: ${rec.verifiedBy}` : ''}</>
                            : rec.verificationStatus === 'rejected'
                              ? <>Verifikasi ditolak{rec.verifiedBy ? ` · Oleh: ${rec.verifiedBy}` : ''}</>
                              : 'Menunggu verifikasi'}
                        </div>
                      </div>
                      <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${badgeStyle}`}>
                        {rec.status}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadMyReport}
            className="mt-4 w-full rounded-xl border border-[#E4EAF0] bg-white hover:bg-[#F8FAFB] py-2.5 text-xs font-bold text-[#123B59] transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
          >
            <FileText className="w-3.5 h-3.5 text-[#6F7F8D]" />
            <span>Unduh Laporan Presensi Lengkap (PDF)</span>
          </button>
        </section>
      </div>

      <AttendanceCameraModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        user={currentUser}
        workMode={workMode}
        officeLocation={settings.officeLocation}
        title="Foto Presensi Check-In Peserta"
        onConfirm={handleConfirmCheckInWithPhoto}
      />

      <AttendancePhotoPreviewModal
        record={previewRecord}
        onClose={() => setPreviewRecord(null)}
      />

      {isEarlyLeaveModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D2F47]/50 p-4"
          onClick={() => {
            if (!isSubmittingEarlyLeave && !isLocating) setIsEarlyLeaveModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#B45309]">KONFIRMASI PULANG AWAL</p>
                <h3 className="mt-1 text-lg font-bold text-[#123B59]">Check-out sebelum pukul 15.00</h3>
                <p className="mt-1 text-xs text-[#6F7F8D]">
                  Anda akan melakukan check-out sebelum pukul 15.00 WIB. Isi alasan pulang lebih awal sebelum presensi disimpan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isSubmittingEarlyLeave && !isLocating && setIsEarlyLeaveModalOpen(false)}
                className="rounded-lg p-1.5 text-[#6F7F8D] hover:bg-[#F4F6F8]"
                aria-label="Tutup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-bold text-[#123B59] mb-1.5">Alasan Pulang Lebih Awal</label>
                <textarea
                  value={earlyLeaveReason}
                  onChange={e => setEarlyLeaveReason(e.target.value)}
                  rows={4}
                  placeholder="Contoh: Ada keperluan keluarga / sakit / izin khusus dari mentor"
                  className="w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2.5 text-sm text-[#123B59] outline-none focus:border-[#4C83B5]"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEarlyLeaveModalOpen(false)}
                disabled={isSubmittingEarlyLeave || isLocating}
                className="rounded-xl border border-[#E4EAF0] px-4 py-2 text-xs font-bold text-[#6F7F8D] hover:bg-[#F8FAFB] disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmEarlyLeave}
                disabled={isSubmittingEarlyLeave || isLocating}
                className="inline-flex items-center gap-2 rounded-xl bg-[#B45309] px-4 py-2 text-xs font-bold text-white hover:bg-[#92400E] disabled:opacity-60"
              >
                {isSubmittingEarlyLeave || isLocating ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                Simpan &amp; Check-Out
              </button>
            </div>
          </div>
        </div>
      )}

      {isAbsenceReportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D2F47]/50 p-4"
          onClick={() => {
            if (!isSubmittingAbsenceReport) setIsAbsenceReportOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
                  LAPORAN ABSENSI
                </p>
                <h3 className="mt-1 text-lg font-bold text-[#123B59]">
                  Ajukan Laporan ke Admin
                </h3>
                <p className="mt-1 text-xs text-[#6F7F8D]">
                  Jelaskan kendala atau kelalaian Anda pada {formatIndonesianDate(absenceReportDate)} agar admin dapat meninjau dan mengoreksi status presensi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAbsenceReportOpen(false)}
                disabled={isSubmittingAbsenceReport}
                className="rounded-lg px-2 py-1 text-xs font-bold text-[#6F7F8D] hover:bg-[#F4F6F8] disabled:opacity-50 cursor-pointer"
                aria-label="Tutup"
              >
                ✕
              </button>
            </div>

            <label htmlFor="absence-report-date" className="mt-4 block text-xs font-bold text-[#123B59]">
              Tanggal Absensi
            </label>
            <input
              id="absence-report-date"
              type="date"
              value={absenceReportDate}
              max={today}
              onChange={event => setAbsenceReportDate(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
            />

            <label htmlFor="absence-report-reason" className="mt-3 block text-xs font-bold text-[#123B59]">
              Alasan / Kendala
            </label>
            <textarea
              id="absence-report-reason"
              value={absenceReason}
              onChange={event => setAbsenceReason(event.target.value)}
              rows={4}
              placeholder="Contoh: Sakit dan tidak sempat check-in, atau kendala jaringan saat presensi."
              className="mt-1.5 w-full resize-none rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
            />

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsAbsenceReportOpen(false)}
                disabled={isSubmittingAbsenceReport}
                className="rounded-xl border border-[#E4EAF0] bg-white px-4 py-2.5 text-xs font-bold text-[#6F7F8D] hover:bg-[#F8FAFB] disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSubmitAbsenceReport}
                disabled={isSubmittingAbsenceReport || !absenceReason.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#123B59] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#0D2F47] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{isSubmittingAbsenceReport ? 'Mengirim...' : 'Kirim Laporan'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
