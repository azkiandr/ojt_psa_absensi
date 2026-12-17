import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  Target,
  UserCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DonutChart } from '../Charts/DonutChart';
import { PageHeader } from '../PageHeader';
import { api } from '../../services/api';
import { Batch } from '../../types';
import { formatIndonesianDate, getTodayDateString, isWeekend } from '../../utils/dateUtils';

type StatTone = 'navy' | 'sky' | 'green' | 'amber' | 'rose';

const statTone: Record<StatTone, string> = {
  navy: 'bg-[#EAF2F8] text-[#28618F]',
  sky: 'bg-[#EEF5FA] text-[#4C83B5]',
  green: 'bg-[#E7F6EE] text-[#1F7A4D]',
  amber: 'bg-[#FFF5E6] text-[#C05621]',
  rose: 'bg-[#FCF3F6] text-[#B84469]',
};

const timestampValue = (value?: string) => {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
};

const formatDateTime = (value?: string) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date).replace('.', ':');
};

const OverviewStat: React.FC<{
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
  hint: React.ReactNode;
  tone: StatTone;
}> = ({ icon: Icon, label, value, hint, tone }) => (
  <article className="surface soft-hover rounded-2xl border border-[#E4EAF0] p-4">
    <div className="flex items-start justify-between gap-2">
      <span className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">{label}</span>
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${statTone[tone]}`}>
        <Icon className="h-4 w-4" />
      </span>
    </div>
    <div className="mt-2 flex items-baseline gap-1.5">
      <span className="text-3xl font-bold tabular-nums text-[#123B59]">{value}</span>
    </div>
    <p className="mt-1 text-[11px] leading-relaxed text-[#6F7F8D]">{hint}</p>
  </article>
);

interface ApprovalItem {
  id: string;
  label: 'Izin' | 'Laporan' | 'Misi';
  name: string;
  detail: string;
  date: string;
  tab: string;
}

export const AdminOverviewDashboard: React.FC = () => {
  const {
    currentUser,
    users,
    refreshUsers,
    kejuruanList,
    attendanceRecords,
    refreshAttendanceRecords,
    leaveRequests,
    dailyReports,
    missionSubmissions,
    missions,
    schedules,
    setActiveTab,
  } = useApp();

  const today = getTodayDateString();
  const isHoliday = isWeekend(today);

  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchLoading, setBatchLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // Secara default dashboard hanya menampilkan pengguna aktif. Admin dapat
  // menampilkan seluruh pengguna (termasuk yang sudah selesai/nonaktif).
  const [showAllUsers, setShowAllUsers] = useState(false);

  const loadBatches = useCallback(async () => {
    try {
      const result = await api.getBatches();
      if (result.success && Array.isArray(result.batches)) setBatches(result.batches);
    } catch (error) {
      console.warn('Gagal memuat data batch:', error);
    } finally {
      setBatchLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUsers();
    void refreshAttendanceRecords();
    void loadBatches();
  }, [refreshUsers, refreshAttendanceRecords, loadBatches]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshUsers(), refreshAttendanceRecords(), loadBatches()]);
    } finally {
      setRefreshing(false);
    }
  };

  const isActiveUser = (user: typeof users[number]) =>
    user.status === 'active'
    && user.enrollmentStatus !== 'graduated'
    && user.enrollmentStatus !== 'withdrawn';

  const trainees = useMemo(
    () => users.filter(user =>
      user.role === 'trainee' && (showAllUsers || isActiveUser(user))),
    [users, showAllUsers]
  );
  const mentors = useMemo(
    () => users.filter(user =>
      user.role === 'mentor' && (showAllUsers || isActiveUser(user))),
    [users, showAllUsers]
  );

  const todayRecords = useMemo(
    () => attendanceRecords.filter(record => record.date === today),
    [attendanceRecords, today]
  );
  const traineeRecords = useMemo(
    () => todayRecords.filter(record => record.userRole !== 'mentor'),
    [todayRecords]
  );
  const mentorRecords = useMemo(
    () => todayRecords.filter(record => record.userRole === 'mentor'),
    [todayRecords]
  );
  const traineeRecordByUser = useMemo(
    () => new Map(traineeRecords.map(record => [record.userId, record])),
    [traineeRecords]
  );
  const mentorRecordByUser = useMemo(
    () => new Map(mentorRecords.map(record => [record.userId, record])),
    [mentorRecords]
  );

  const onLeaveToday = useMemo(
    () => leaveRequests.filter(
      leave => leave.status === 'approved' && String(leave.startDate).slice(0, 10) <= today && String(leave.endDate).slice(0, 10) >= today
    ),
    [leaveRequests, today]
  );
  const onLeaveUserIds = useMemo(
    () => new Set(onLeaveToday.map(leave => leave.userId)),
    [onLeaveToday]
  );

  const traineeMetrics = useMemo(() => {
    let hadir = 0;
    let terlambat = 0;
    let izin = 0;
    let sakit = 0;
    let alpha = 0;
    let belum = 0;
    let pending = 0;

    trainees.forEach(trainee => {
      const record = traineeRecordByUser.get(trainee.id);
      if (!record) {
        if (onLeaveUserIds.has(trainee.id)) izin++;
        else belum++;
        return;
      }

      if (record.verificationStatus === 'pending') pending++;

      if (record.status === 'hadir') hadir++;
      else if (record.status === 'terlambat') terlambat++;
      else if (record.status === 'izin') izin++;
      else if (record.status === 'sakit') sakit++;
      else if (record.status === 'alpha') alpha++;
    });

    const total = trainees.length;
    const present = hadir + terlambat;
    return {
      total,
      hadir,
      terlambat,
      izin,
      sakit,
      alpha,
      belum,
      pending,
      present,
      rate: total > 0 ? Math.round((present / total) * 100) : 0,
    };
  }, [trainees, traineeRecordByUser, onLeaveUserIds]);

  const mentorMetrics = useMemo(() => {
    let present = 0;
    let pending = 0;
    let verified = 0;
    let belum = 0;

    mentors.forEach(mentor => {
      const record = mentorRecordByUser.get(mentor.id);
      if (!record || !record.checkInTime) {
        belum++;
        return;
      }
      present++;
      if (record.verificationStatus === 'pending') pending++;
      else if (record.verificationStatus === 'verified') verified++;
    });

    return {
      total: mentors.length,
      present,
      pending,
      verified,
      belum,
      rate: mentors.length > 0 ? Math.round((present / mentors.length) * 100) : 0,
    };
  }, [mentors, mentorRecordByUser]);

  const pendingLeaves = useMemo(
    () => leaveRequests.filter(leave => leave.status === 'pending'),
    [leaveRequests]
  );
  const pendingReports = useMemo(
    () => dailyReports.filter(report => report.status === 'pending'),
    [dailyReports]
  );
  const pendingSubmissions = useMemo(
    () => missionSubmissions.filter(submission => submission.status === 'pending'),
    [missionSubmissions]
  );
  const todayReports = useMemo(
    () => dailyReports.filter(report => report.date === today),
    [dailyReports, today]
  );
  const activeMissions = useMemo(
    () => missions.filter(mission => mission.status === 'active' && mission.dueDate >= today),
    [missions, today]
  );

  const todaySchedules = useMemo(
    () => schedules
      .filter(schedule => schedule.date === today)
      .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [schedules, today]
  );
  const upcomingSchedules = useMemo(
    () => schedules
      .filter(schedule => schedule.date > today)
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
      .slice(0, 3),
    [schedules, today]
  );

  const activeBatches = useMemo(
    () => batches.filter(batch => batch.status === 'aktif'),
    [batches]
  );
  const plannedBatchCount = useMemo(
    () => batches.filter(batch => batch.status === 'planned').length,
    [batches]
  );
  const finishedBatchCount = useMemo(
    () => batches.filter(batch => batch.status === 'selesai').length,
    [batches]
  );
  const activeBatchList = useMemo(
    () => [...activeBatches].sort((a, b) => b.startDate.localeCompare(a.startDate)).slice(0, 3),
    [activeBatches]
  );
  const unassignedCount = useMemo(
    () => trainees.filter(trainee => !trainee.batchId).length,
    [trainees]
  );
  const activeEnrollmentCount = useMemo(
    () => trainees.filter(trainee => trainee.enrollmentStatus === 'active').length,
    [trainees]
  );

  const kejuruanStats = useMemo(
    () => kejuruanList
      .map(program => {
        const normalizedName = program.name.trim().toLowerCase();
        const members = trainees.filter(trainee =>
          trainee.kejuruanId === program.id ||
          trainee.kejuruanName?.trim().toLowerCase() === normalizedName
        );
        let present = 0;
        members.forEach(trainee => {
          const record = traineeRecordByUser.get(trainee.id);
          if (record && (record.status === 'hadir' || record.status === 'terlambat')) present++;
        });
        return {
          id: program.id,
          code: program.code,
          name: program.name,
          color: program.color,
          total: members.length,
          present,
          rate: members.length > 0 ? Math.round((present / members.length) * 100) : 0,
        };
      })
      .filter(program => program.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 6),
    [kejuruanList, trainees, traineeRecordByUser]
  );

  const pendingAttendance = traineeMetrics.pending + mentorMetrics.pending;
  const pendingTotal = pendingAttendance + pendingLeaves.length + pendingReports.length + pendingSubmissions.length;

  const approvalItems = useMemo<ApprovalItem[]>(() => {
    const items: ApprovalItem[] = [];

    pendingLeaves.forEach(leave => {
      items.push({
        id: `leave-${leave.id}`,
        label: 'Izin',
        name: leave.userName,
        detail: `${leave.type === 'izin' ? 'Izin' : 'Sakit'} · ${leave.daysCount} hari`,
        date: leave.submittedAt,
        tab: 'izin',
      });
    });

    pendingReports.forEach(report => {
      items.push({
        id: `report-${report.id}`,
        label: 'Laporan',
        name: report.traineeName,
        detail: report.kejuruanName || 'Laporan harian',
        date: report.submittedAt,
        tab: 'laporan-harian',
      });
    });

    pendingSubmissions.forEach(submission => {
      items.push({
        id: `mission-${submission.id}`,
        label: 'Misi',
        name: submission.traineeName,
        detail: submission.missionTitle,
        date: submission.submittedAt,
        tab: 'misi',
      });
    });

    return items
      .sort((a, b) => timestampValue(b.date) - timestampValue(a.date))
      .slice(0, 6);
  }, [pendingLeaves, pendingReports, pendingSubmissions]);

  const attendanceBreakdown = [
    { label: 'Hadir', value: traineeMetrics.hadir, className: 'bg-[#4C83B5]', color: '#4C83B5' },
    { label: 'Terlambat', value: traineeMetrics.terlambat, className: 'bg-amber-500', color: '#F59E0B' },
    { label: 'Izin', value: traineeMetrics.izin, className: 'bg-[#8AB6D6]', color: '#8AB6D6' },
    { label: 'Sakit', value: traineeMetrics.sakit, className: 'bg-violet-400', color: '#8B5CF6' },
    { label: 'Alpha', value: traineeMetrics.alpha, className: 'bg-rose-400', color: '#F43F5E' },
    { label: 'Belum', value: traineeMetrics.belum, className: 'bg-slate-300', color: '#CBD5E1' },
  ];

  const actionCards = [
    {
      tab: 'verifikasi-mentor',
      icon: Clock,
      label: 'Verifikasi Presensi',
      detail: 'Presensi hari ini',
      count: pendingAttendance,
      tone: 'amber' as StatTone,
    },
    {
      tab: 'izin',
      icon: FileText,
      label: 'Izin & Sakit',
      detail: 'Menunggu persetujuan',
      count: pendingLeaves.length,
      tone: 'rose' as StatTone,
    },
    {
      tab: 'laporan-harian',
      icon: BookOpen,
      label: 'Laporan Harian',
      detail: 'Menunggu review',
      count: pendingReports.length,
      tone: 'sky' as StatTone,
    },
    {
      tab: 'misi',
      icon: Target,
      label: 'Misi & Tugas',
      detail: 'Menunggu validasi',
      count: pendingSubmissions.length,
      tone: 'green' as StatTone,
    },
  ];

  const quickLinks: Array<{ tab: string; icon: LucideIcon; label: string; hint: string }> = [
    { tab: 'verifikasi-mentor', icon: UserCheck, label: 'Verifikasi Mentor', hint: 'Presensi & monitoring peserta' },
    { tab: 'peserta', icon: Users, label: 'Peserta & Kejuruan', hint: 'Kelola data peserta' },
    { tab: 'batch', icon: Layers, label: 'Kelola Batch', hint: 'Batch & enrollment' },
    { tab: 'izin', icon: FileText, label: 'Izin & Sakit', hint: 'Pengajuan dan verifikasi' },
    { tab: 'laporan-harian', icon: BookOpen, label: 'Laporan Harian', hint: 'Review laporan peserta' },
    { tab: 'misi', icon: Target, label: 'Misi & Tugas', hint: 'Validasi tugas peserta' },
    { tab: 'jadwal', icon: CalendarDays, label: 'Jadwal Kegiatan', hint: 'Agenda dan kegiatan' },
    { tab: 'rekap', icon: FileSpreadsheet, label: 'Rekapitulasi', hint: 'Rekap presensi bulanan' },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="DASHBOARD UTAMA ADMIN"
        title="Ringkasan Operasional Magang"
        description={isHoliday
          ? `Halo ${currentUser.name}, hari ini akhir pekan · ${formatIndonesianDate(today)}. Semua data tetap dapat dipantau.`
          : `Halo ${currentUser.name}, pantau presensi, batch, izin, laporan, misi, dan agenda · ${formatIndonesianDate(today)}`}
        showNotifications
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-[#6F7F8D]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E4EAF0] bg-white px-3 py-1.5">
            <Activity className="h-3.5 w-3.5 text-[#4C83B5]" />
            Data langsung dari seluruh modul
          </span>
          {batchLoading && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E4EAF0] bg-white px-3 py-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4C83B5]" />
              Memuat batch...
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAllUsers(prev => !prev)}
            title="Tampilkan juga pengguna yang sudah selesai / nonaktif"
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold shadow-xs transition ${
              showAllUsers
                ? 'border-[#C9DEEF] bg-[#EAF2F8] text-[#28618F]'
                : 'border-[#E4EAF0] bg-white text-[#6F7F8D] hover:bg-[#F8FAFB] hover:text-[#123B59]'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>{showAllUsers ? 'Semua Pengguna' : 'Pengguna Aktif'}</span>
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E4EAF0] bg-white px-3.5 py-2 text-xs font-bold text-[#123B59] shadow-xs transition hover:bg-[#F8FAFB] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Memuat...' : 'Muat Ulang'}</span>
          </button>
        </div>
      </div>

      {/* KPI utama */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <OverviewStat
          icon={Users}
          label="Peserta Aktif"
          value={traineeMetrics.total}
          tone="navy"
          hint={`${activeEnrollmentCount} terdaftar di batch aktif${unassignedCount > 0 ? ` · ${unassignedCount} tanpa batch` : ''}`}
        />
        <OverviewStat
          icon={GraduationCap}
          label="Mentor Aktif"
          value={mentorMetrics.total}
          tone="sky"
          hint={isHoliday ? 'Hari libur, presensi tidak diwajibkan' : `${mentorMetrics.present} hadir · ${mentorMetrics.belum} belum check-in`}
        />
        <OverviewStat
          icon={CalendarCheck}
          label="Kehadiran Peserta"
          value={isHoliday ? 'Libur' : `${traineeMetrics.rate}%`}
          tone="green"
          hint={isHoliday ? 'Akhir pekan' : `${traineeMetrics.present}/${traineeMetrics.total} hadir · ${traineeMetrics.terlambat} terlambat`}
        />
        <OverviewStat
          icon={AlertTriangle}
          label="Menunggu Tindakan"
          value={pendingTotal}
          tone={pendingTotal > 0 ? 'amber' : 'green'}
          hint={`${pendingAttendance} presensi · ${pendingLeaves.length} izin · ${pendingReports.length} laporan`}
        />
      </div>

      {/* Ringkasan modul */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setActiveTab('izin')}
          className="surface soft-hover flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-[#E4EAF0] p-3.5 text-left"
        >
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Izin Hari Ini</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[#123B59]">{onLeaveToday.length}</p>
          </div>
          <FileText className="h-5 w-5 text-[#4C83B5]" />
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('laporan-harian')}
          className="surface soft-hover flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-[#E4EAF0] p-3.5 text-left"
        >
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Laporan Hari Ini</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[#123B59]">{todayReports.length}</p>
          </div>
          <BookOpen className="h-5 w-5 text-[#4C83B5]" />
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('misi')}
          className="surface soft-hover flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-[#E4EAF0] p-3.5 text-left"
        >
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Misi Aktif</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[#123B59]">{activeMissions.length}</p>
          </div>
          <Target className="h-5 w-5 text-[#4C83B5]" />
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('jadwal')}
          className="surface soft-hover flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-[#E4EAF0] p-3.5 text-left"
        >
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Agenda Hari Ini</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[#123B59]">{todaySchedules.length}</p>
          </div>
          <CalendarDays className="h-5 w-5 text-[#4C83B5]" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          {/* Kehadiran peserta */}
          <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E4EAF0] pb-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">PRESENSI HARI INI</p>
                <h2 className="mt-0.5 text-base font-bold text-[#123B59]">Kehadiran Peserta Magang</h2>
                <p className="mt-1 text-xs text-[#6F7F8D]">
                  {isHoliday
                    ? 'Akhir pekan — presensi tidak diwajibkan.'
                    : `${traineeMetrics.present} dari ${traineeMetrics.total} peserta sudah hadir.`}
                </p>
              </div>
              <span className="rounded-full bg-[#EAF2F8] px-3 py-1 text-xs font-bold text-[#28618F]">
                {isHoliday ? 'Hari Libur' : `${traineeMetrics.rate}% kehadiran`}
              </span>
            </div>

            <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-[#F4F6F8]">
              {attendanceBreakdown.map(item => (
                item.value > 0 ? (
                  <div
                    key={item.label}
                    className={item.className}
                    style={{ width: `${traineeMetrics.total > 0 ? (item.value / traineeMetrics.total) * 100 : 0}%` }}
                    title={`${item.label}: ${item.value}`}
                  />
                ) : null
              ))}
            </div>

            {/* Status kehadiran — diagram lingkaran (donut) */}
            <div className="mt-4 grid gap-4 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 sm:grid-cols-[auto_1fr] sm:items-center">
              <DonutChart
                segments={attendanceBreakdown}
                size={164}
                thickness={20}
                centerValue={isHoliday ? 'Libur' : `${traineeMetrics.rate}%`}
                centerLabel={isHoliday ? 'Status · Hari Libur' : 'Kehadiran'}
              />
              <div className="space-y-2">
                {attendanceBreakdown.map(item => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#E4EAF0] bg-white px-3.5 py-2"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${item.className}`} />
                      <span className="text-[11px] font-bold uppercase tracking-wide text-[#6F7F8D]">{item.label}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-bold tabular-nums text-[#123B59]">{item.value}</span>
                      <span className="block text-[10px] font-semibold text-[#6F7F8D]">
                        {traineeMetrics.total > 0 ? Math.round((item.value / traineeMetrics.total) * 100) : 0}%
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {attendanceBreakdown.map(item => (
                <div key={item.label} className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${item.className}`} />
                    <span className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">{item.label}</span>
                  </div>
                  <p className="mt-1 text-lg font-bold tabular-nums text-[#123B59]">{item.value}</p>
                </div>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-[#E4EAF0] p-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">Mentor Hadir</p>
                <p className="mt-1 text-lg font-bold tabular-nums text-[#123B59]">{mentorMetrics.present}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">Mentor Belum</p>
                <p className="mt-1 text-lg font-bold tabular-nums text-[#123B59]">{mentorMetrics.belum}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">Verifikasi Mentor</p>
                <p className="mt-1 text-lg font-bold tabular-nums text-[#B84469]">{mentorMetrics.pending}</p>
              </div>
            </div>
          </section>

          {/* Kehadiran per kejuruan */}
          <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#E4EAF0] pb-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">SEBARAN PROGRAM</p>
                <h2 className="mt-0.5 text-base font-bold text-[#123B59]">Kehadiran per Kejuruan</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('peserta')}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-[#28618F] hover:underline"
              >
                <span>Kelola peserta</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {kejuruanStats.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#6F7F8D]">Belum ada peserta pada kejuruan mana pun.</p>
            ) : (
              <div className="mt-4 space-y-3">
                {kejuruanStats.map(program => (
                  <div key={program.id} className="rounded-xl border border-[#E4EAF0] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[9px] font-bold text-white"
                          style={{ backgroundColor: program.color || '#4C83B5' }}
                        >
                          {program.code?.slice(0, 2) || 'KJ'}
                        </span>
                        <span className="truncate font-bold text-[#123B59]">{program.name}</span>
                      </div>
                      <span className="font-bold text-[#28618F]">
                        {program.present}/{program.total} · {isHoliday ? 'Libur' : `${program.rate}%`}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#F4F6F8]">
                      <div
                        className="h-full rounded-full bg-[#4C83B5] transition-all"
                        style={{ width: `${isHoliday ? 0 : program.rate}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Pengajuan terbaru */}
          <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#E4EAF0] pb-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">PENGAJUAN TERBARU</p>
                <h2 className="mt-0.5 text-base font-bold text-[#123B59]">Menunggu Persetujuan Admin</h2>
              </div>
              <span className="rounded-full bg-[#FFF5E6] px-3 py-1 text-[10px] font-bold text-[#C05621]">
                {pendingLeaves.length + pendingReports.length + pendingSubmissions.length} item
              </span>
            </div>

            {approvalItems.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E7F6EE] text-[#1F7A4D]">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
                <p className="text-xs font-bold text-[#123B59]">Tidak ada pengajuan tertunda</p>
                <p className="text-[11px] text-[#6F7F8D]">Semua izin, laporan, dan tugas sudah ditindaklanjuti.</p>
              </div>
            ) : (
              <div className="mt-2 divide-y divide-[#E4EAF0]">
                {approvalItems.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.tab)}
                    className="flex w-full cursor-pointer items-center gap-3 py-3 text-left transition hover:bg-[#F8FAFB]"
                  >
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[10px] font-bold ${
                      item.label === 'Izin'
                        ? 'bg-[#FCF3F6] text-[#B84469]'
                        : item.label === 'Laporan'
                        ? 'bg-[#EEF5FA] text-[#4C83B5]'
                        : 'bg-[#E7F6EE] text-[#1F7A4D]'
                    }`}>
                      {item.label}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-bold text-[#123B59]">{item.name}</span>
                      <span className="block truncate text-[11px] text-[#6F7F8D]">{item.detail}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[10px] font-semibold text-[#6F7F8D]">{formatDateTime(item.date)}</span>
                      <span className="block text-[10px] font-bold text-[#28618F]">Tinjau</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-5">
          {/* Antrian tindakan */}
          <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
            <div className="border-b border-[#E4EAF0] pb-4">
              <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">ANTRIAN TINDAKAN</p>
              <h2 className="mt-0.5 text-base font-bold text-[#123B59]">Perlu Diselesaikan</h2>
            </div>
            <div className="mt-3 space-y-2">
              {actionCards.map(card => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.tab}
                    type="button"
                    onClick={() => setActiveTab(card.tab)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-[#E4EAF0] px-3 py-2.5 text-left transition hover:border-[#A9C7DE] hover:bg-[#F8FAFB]"
                  >
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${statTone[card.tone]}`}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-[#123B59]">{card.label}</span>
                      <span className="block text-[10px] text-[#6F7F8D]">{card.detail}</span>
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      card.count > 0 ? 'bg-[#FCF3F6] text-[#B84469]' : 'bg-[#E7F6EE] text-[#1F7A4D]'
                    }`}>
                      {card.count > 0 ? card.count : 'Beres'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Batch */}
          <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#E4EAF0] pb-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">BATCH</p>
                <h2 className="mt-0.5 text-base font-bold text-[#123B59]">Ringkasan Batch</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('batch')}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-[#28618F] hover:underline"
              >
                <span>Kelola</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-[#E7F6EE] px-2 py-2.5">
                <p className="text-lg font-bold tabular-nums text-[#1F7A4D]">{activeBatches.length}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#1F7A4D]">Aktif</p>
              </div>
              <div className="rounded-xl bg-[#FFF5E6] px-2 py-2.5">
                <p className="text-lg font-bold tabular-nums text-[#C05621]">{plannedBatchCount}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#C05621]">Rencana</p>
              </div>
              <div className="rounded-xl bg-[#EAF2F8] px-2 py-2.5">
                <p className="text-lg font-bold tabular-nums text-[#28618F]">{finishedBatchCount}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#28618F]">Selesai</p>
              </div>
            </div>

            {unassignedCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('batch')}
                className="mt-3 flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-left text-[11px] font-bold text-amber-700 hover:bg-amber-100"
              >
                <span>{unassignedCount} peserta belum memiliki batch</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}

            {activeBatchList.length > 0 && (
              <div className="mt-3 space-y-2">
                {activeBatchList.map(batch => (
                  <div key={batch.id} className="rounded-xl border border-[#E4EAF0] px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-bold text-[#123B59]">{batch.name}</span>
                      <span className="shrink-0 rounded-full bg-[#E7F6EE] px-2 py-0.5 text-[10px] font-bold text-[#1F7A4D]">
                        {batch.activeCount} aktif
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-[#6F7F8D]">
                      {formatIndonesianDate(batch.startDate)} – {formatIndonesianDate(batch.endDate)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Agenda */}
          <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#E4EAF0] pb-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">AGENDA</p>
                <h2 className="mt-0.5 text-base font-bold text-[#123B59]">Hari Ini & Mendatang</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('jadwal')}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-[#28618F] hover:underline"
              >
                <span>Semua</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {todaySchedules.length === 0 && upcomingSchedules.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#6F7F8D]">Belum ada agenda terjadwal.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {todaySchedules.slice(0, 3).map(schedule => (
                  <div key={schedule.id} className="rounded-xl border border-[#E4EAF0] px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-bold text-[#123B59]">{schedule.title}</span>
                      <span className="shrink-0 rounded-full bg-[#EAF2F8] px-2 py-0.5 text-[10px] font-bold text-[#28618F]">Hari ini</span>
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-[#6F7F8D]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {schedule.startTime}{schedule.endTime ? `–${schedule.endTime}` : ''} WIB
                      </span>
                      {schedule.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {schedule.location}
                        </span>
                      )}
                    </p>
                  </div>
                ))}
                {todaySchedules.length === 0 && upcomingSchedules.map(schedule => (
                  <div key={schedule.id} className="rounded-xl border border-[#E4EAF0] px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-bold text-[#123B59]">{schedule.title}</span>
                      <span className="shrink-0 rounded-full bg-[#F8FAFB] px-2 py-0.5 text-[10px] font-bold text-[#6F7F8D]">
                        {formatIndonesianDate(schedule.date)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-[#6F7F8D]">
                      {schedule.startTime}{schedule.endTime ? `–${schedule.endTime}` : ''} WIB
                      {schedule.location ? ` · ${schedule.location}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Akses cepat */}
      <section className="surface rounded-2xl border border-[#E4EAF0] p-5">
        <div className="flex items-start justify-between gap-3 border-b border-[#E4EAF0] pb-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">AKSES CEPAT</p>
            <h2 className="mt-0.5 text-base font-bold text-[#123B59]">Semua Modul Admin</h2>
          </div>
          <span className="hidden text-[11px] text-[#6F7F8D] sm:block">Klik untuk membuka halaman detail</span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {quickLinks.map(link => {
            const Icon = link.icon;
            return (
              <button
                key={link.tab}
                type="button"
                onClick={() => setActiveTab(link.tab)}
                className="group flex cursor-pointer items-start gap-3 rounded-xl border border-[#E4EAF0] p-3 text-left transition hover:border-[#A9C7DE] hover:bg-[#F8FAFB]"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EAF2F8] text-[#28618F] transition group-hover:bg-[#123B59] group-hover:text-white">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-xs font-bold text-[#123B59]">{link.label}</span>
                  <span className="mt-0.5 block truncate text-[10px] text-[#6F7F8D]">{link.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
