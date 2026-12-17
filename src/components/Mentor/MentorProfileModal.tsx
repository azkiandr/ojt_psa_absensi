import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  UserRound,
  CalendarCheck,
  GraduationCap,
  Phone,
  Calendar,
  BookOpen,
  Target,
  Award,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Users,
  Layers,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Avatar } from '../Avatar';
import { AttendanceRecord, AttendanceStatus, User } from '../../types';
import { formatIndonesianDate, formatShortDate } from '../../utils/dateUtils';
import { AttendancePhotoPreviewModal } from '../Attendance/AttendancePhotoPreviewModal';

type MentorProfileTab = 'overview' | 'attendance' | 'trainees' | 'missions';

interface MentorProfileModalProps {
  mentor: User | null;
  onClose: () => void;
  onOpenTrainee?: (trainee: User) => void;
}

const statusBadgeClass = (status: AttendanceStatus) => {
  if (status === 'hadir') return 'bg-[#EAF2F8] text-[#28618F]';
  if (status === 'terlambat') return 'bg-[#FFF5E6] text-[#C05621]';
  if (status === 'izin' || status === 'sakit') return 'bg-[#EEF5FA] text-[#4C83B5]';
  return 'bg-[#FCF3F6] text-[#B84469]';
};

const statusLabel = (status: AttendanceStatus) => {
  const labels: Record<AttendanceStatus, string> = {
    hadir: 'Hadir',
    terlambat: 'Terlambat',
    izin: 'Izin',
    sakit: 'Sakit',
    alpha: 'Alpha',
  };
  return labels[status] || status;
};

export const MentorProfileModal: React.FC<MentorProfileModalProps> = ({
  mentor,
  onClose,
  onOpenTrainee,
}) => {
  const { kejuruanList, attendanceRecords, users, missions, dailyReports } = useApp();

  const [activeTab, setActiveTab] = useState<MentorProfileTab>('overview');
  const [attendanceFilter, setAttendanceFilter] = useState<'all' | AttendanceStatus>('all');
  const [photoPreviewRecord, setPhotoPreviewRecord] = useState<AttendanceRecord | null>(null);

  useEffect(() => {
    setActiveTab('overview');
    setAttendanceFilter('all');
    setPhotoPreviewRecord(null);
  }, [mentor?.id]);

  useEffect(() => {
    if (!mentor) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (photoPreviewRecord) {
        setPhotoPreviewRecord(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mentor, photoPreviewRecord, onClose]);

  const kejuruan = useMemo(() => {
    if (!mentor) return undefined;
    return kejuruanList.find(
      program =>
        program.id === mentor.kejuruanId ||
        (mentor.kejuruanName &&
          program.name.trim().toLowerCase() === mentor.kejuruanName.trim().toLowerCase())
    );
  }, [kejuruanList, mentor]);

  const mentorAttendance = useMemo(() => {
    if (!mentor) return [];
    return attendanceRecords
      .filter(record => record.userId === mentor.id)
      .sort((a, b) => {
        const dateCompare = String(b.date).slice(0, 10).localeCompare(String(a.date).slice(0, 10));
        if (dateCompare !== 0) return dateCompare;
        return (b.checkInTime || '').localeCompare(a.checkInTime || '');
      });
  }, [attendanceRecords, mentor]);

  const filteredAttendance = useMemo(() => {
    if (attendanceFilter === 'all') return mentorAttendance;
    return mentorAttendance.filter(record => record.status === attendanceFilter);
  }, [attendanceFilter, mentorAttendance]);

  const attendanceSummary = useMemo(() => {
    let hadir = 0;
    let terlambat = 0;
    let izin = 0;
    let sakit = 0;
    let alpha = 0;
    let pending = 0;
    let verified = 0;

    mentorAttendance.forEach(record => {
      if (record.status === 'hadir') hadir++;
      else if (record.status === 'terlambat') terlambat++;
      else if (record.status === 'izin') izin++;
      else if (record.status === 'sakit') sakit++;
      else if (record.status === 'alpha') alpha++;

      if (record.verificationStatus === 'pending') pending++;
      else if (record.verificationStatus === 'verified') verified++;
    });

    const totalPresent = hadir + terlambat;
    const total = mentorAttendance.length;
    const rate = total > 0 ? Math.round((totalPresent / total) * 100) : 0;

    return { hadir, terlambat, izin, sakit, alpha, pending, verified, totalPresent, total, rate };
  }, [mentorAttendance]);

  const assignedTrainees = useMemo(() => {
    if (!mentor) return [];
    const mentorProgramName = (mentor.kejuruanName || kejuruan?.name || '').trim().toLowerCase();
    return users
      .filter(user => user.role === 'trainee')
      .filter(user => {
        if (mentor.kejuruanId && user.kejuruanId === mentor.kejuruanId) return true;
        return Boolean(mentorProgramName) && user.kejuruanName?.trim().toLowerCase() === mentorProgramName;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }, [kejuruan, mentor, users]);

  const mentorMissions = useMemo(() => {
    if (!mentor) return [];
    return missions
      .filter(mission => mission.mentorId === mentor.id)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }, [mentor, missions]);

  const reviewedReports = useMemo(() => {
    if (!mentor) return [];
    return dailyReports
      .filter(report => report.reviewedBy === mentor.name)
      .sort((a, b) => String(b.reviewedAt || b.date).localeCompare(String(a.reviewedAt || a.date)));
  }, [dailyReports, mentor]);

  if (!mentor) return null;

  const programName = mentor.kejuruanName || kejuruan?.name || 'Belum ditetapkan';

  const tabs: Array<{ id: MentorProfileTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Data Diri & Ringkasan', icon: UserRound },
    { id: 'attendance', label: `Presensi (${mentorAttendance.length})`, icon: CalendarCheck },
    { id: 'trainees', label: `Peserta Binaan (${assignedTrainees.length})`, icon: Users },
    { id: 'missions', label: `Misi Kejuruan (${mentorMissions.length})`, icon: Target },
  ];

  const modalContent = (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-label={`Profil Instruktur ${mentor.name}`}
        onClick={onClose}
      >
        <div
          className="w-full max-w-5xl rounded-2xl border border-[#E4EAF0] bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
          onClick={event => event.stopPropagation()}
        >
          {/* Header Banner */}
          <div className="bg-gradient-to-r from-[#123B59] via-[#1B4F75] to-[#28618F] px-5 py-5 text-white">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <Avatar
                  src={mentor.avatar}
                  name={mentor.name}
                  className="h-16 w-16 sm:h-18 sm:w-18 rounded-2xl object-cover border-2 border-white/30 shadow-md shrink-0 text-xl"
                />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold tracking-[.13em] uppercase text-[#A9C7DE]">
                      PROFIL INSTRUKTUR / MENTOR
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        mentor.status === 'active'
                          ? 'bg-emerald-400/20 text-emerald-200 border border-emerald-300/30'
                          : 'bg-rose-400/20 text-rose-200 border border-rose-300/30'
                      }`}
                    >
                      {mentor.status === 'active' ? 'Akun Aktif' : 'Nonaktif'}
                    </span>
                    <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white">
                      Instruktur Kejuruan
                    </span>
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold truncate">{mentor.name}</h2>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#D5E6F4]">
                    <span className="font-mono">NIP: {mentor.nim}</span>
                    <span className="inline-flex items-center gap-1">
                      <GraduationCap className="h-3.5 w-3.5 text-[#A9C7DE]" />
                      <span>{programName}</span>
                    </span>
                    {mentor.joinedDate && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 text-[#A9C7DE]" />
                        <span>Bergabung {formatIndonesianDate(mentor.joinedDate.slice(0, 10))}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-white/10 hover:bg-white/20 p-2 text-white transition cursor-pointer shrink-0"
                aria-label="Tutup profil instruktur"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Quick KPI Strip */}
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A9C7DE]">
                  Tingkat Kehadiran
                </p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">
                  {attendanceSummary.rate}%{' '}
                  <span className="text-xs font-normal text-[#D5E6F4]">
                    ({attendanceSummary.totalPresent}/{attendanceSummary.total} hari)
                  </span>
                </p>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A9C7DE]">
                  Peserta Binaan
                </p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">
                  {assignedTrainees.length}{' '}
                  <span className="text-xs font-normal text-[#D5E6F4]">peserta</span>
                </p>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A9C7DE]">
                  Misi Dibuat
                </p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">
                  {mentorMissions.length}{' '}
                  <span className="text-xs font-normal text-[#D5E6F4]">misi</span>
                </p>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A9C7DE]">
                  Verifikasi Presensi
                </p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">
                  {attendanceSummary.pending}{' '}
                  <span className="text-xs font-normal text-[#D5E6F4]">pending</span>
                </p>
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E4EAF0] bg-[#F8FAFB] px-4 py-2 shrink-0">
            {tabs.map(tab => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? 'bg-[#123B59] text-white shadow-xs'
                      : 'text-[#6F7F8D] hover:bg-white hover:text-[#123B59]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Scrollable Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-white">
            {activeTab === 'overview' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Personal Data Card */}
                  <section className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                      Informasi Data Diri Instruktur
                    </h3>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Nama Lengkap</dt>
                        <dd className="mt-0.5 font-bold text-[#123B59]">{mentor.name}</dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">NIP / Kode Login</dt>
                        <dd className="mt-0.5 font-mono font-bold text-[#123B59]">
                          {mentor.nim}
                          {mentor.loginCode && mentor.loginCode !== mentor.nim ? ` (${mentor.loginCode})` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Program Kejuruan</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59]">{programName}</dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Status Akun</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59]">
                          {mentor.status === 'active' ? 'Aktif' : 'Nonaktif'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Tanggal Bergabung</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59] inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-[#4C83B5]" />
                          <span>
                            {mentor.joinedDate ? formatIndonesianDate(mentor.joinedDate.slice(0, 10)) : '-'}
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Nomor Telepon</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59] inline-flex items-center gap-1">
                          <Phone className="h-3.5 w-3.5 text-[#4C83B5]" />
                          <span>{mentor.phone || 'Belum diisi'}</span>
                        </dd>
                      </div>
                    </dl>
                  </section>

                  {/* Program & Evaluation Summary */}
                  <section className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                      Ringkasan Kehadiran & Pembinaan
                    </h3>

                    <div className="grid grid-cols-5 gap-2 text-center">
                      <div className="rounded-xl bg-white border border-[#E4EAF0] p-2">
                        <p className="text-base font-bold text-[#28618F] tabular-nums">{attendanceSummary.hadir}</p>
                        <p className="text-[10px] font-semibold text-[#6F7F8D]">Hadir</p>
                      </div>
                      <div className="rounded-xl bg-white border border-[#E4EAF0] p-2">
                        <p className="text-base font-bold text-[#C05621] tabular-nums">{attendanceSummary.terlambat}</p>
                        <p className="text-[10px] font-semibold text-[#6F7F8D]">Telat</p>
                      </div>
                      <div className="rounded-xl bg-white border border-[#E4EAF0] p-2">
                        <p className="text-base font-bold text-[#4C83B5] tabular-nums">{attendanceSummary.izin}</p>
                        <p className="text-[10px] font-semibold text-[#6F7F8D]">Izin</p>
                      </div>
                      <div className="rounded-xl bg-white border border-[#E4EAF0] p-2">
                        <p className="text-base font-bold text-[#4C83B5] tabular-nums">{attendanceSummary.sakit}</p>
                        <p className="text-[10px] font-semibold text-[#6F7F8D]">Sakit</p>
                      </div>
                      <div className="rounded-xl bg-white border border-[#E4EAF0] p-2">
                        <p className="text-base font-bold text-[#B84469] tabular-nums">{attendanceSummary.alpha}</p>
                        <p className="text-[10px] font-semibold text-[#6F7F8D]">Alpha</p>
                      </div>
                    </div>

                    <div className="rounded-xl bg-white border border-[#E4EAF0] p-3 text-xs space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[#6F7F8D]">Total Presensi Tercatat</span>
                        <span className="font-bold text-[#123B59] font-mono">{attendanceSummary.total} hari</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#6F7F8D]">Presensi Terverifikasi</span>
                        <span className="font-bold text-emerald-700 font-mono">{attendanceSummary.verified}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#6F7F8D]">Menunggu Verifikasi Admin</span>
                        <span className="font-bold text-[#C05621] font-mono">{attendanceSummary.pending}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#6F7F8D]">Laporan Harian Direview</span>
                        <span className="font-bold text-[#28618F] font-mono">{reviewedReports.length}</span>
                      </div>
                      <div className="border-t border-[#E4EAF0] pt-1.5 flex items-center justify-between">
                        <span className="font-bold text-[#123B59]">Peserta Binaan</span>
                        <span className="font-black text-[#123B59] font-mono">{assignedTrainees.length} peserta</span>
                      </div>
                    </div>
                  </section>
                </div>

                {/* Kejuruan Card */}
                <section className="rounded-2xl border border-[#E4EAF0] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-[#123B59]">Program Kejuruan yang Dibina</h4>
                    {kejuruan?.code && (
                      <span className="rounded-full bg-[#EAF2F8] px-2.5 py-1 text-[10px] font-bold text-[#28618F]">
                        {kejuruan.code}
                      </span>
                    )}
                  </div>
                  {kejuruan ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="sm:col-span-2 space-y-1">
                        <p className="font-bold text-[#123B59]">{kejuruan.name}</p>
                        <p className="text-[#6F7F8D] leading-relaxed">
                          {kejuruan.description || 'Belum ada deskripsi program kejuruan.'}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#F8FAFB] border border-[#E4EAF0] p-3 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[#6F7F8D]">Kategori</span>
                          <span className="font-bold text-[#123B59]">{kejuruan.category || '-'}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[#6F7F8D]">Kode</span>
                          <span className="font-bold text-[#123B59] font-mono">{kejuruan.code}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[#6F7F8D]">Peserta</span>
                          <span className="font-bold text-[#123B59]">{assignedTrainees.length} orang</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-[#6F7F8D] italic">
                      Instruktur ini belum terhubung dengan program kejuruan pada master data.
                    </p>
                  )}
                </section>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Recent Attendance */}
                  <div className="rounded-2xl border border-[#E4EAF0] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-[#123B59]">Presensi Terakhir</h4>
                      <button
                        type="button"
                        onClick={() => setActiveTab('attendance')}
                        className="text-[11px] font-bold text-[#4C83B5] hover:underline cursor-pointer"
                      >
                        Lihat semua ({mentorAttendance.length})
                      </button>
                    </div>
                    {mentorAttendance.length === 0 ? (
                      <p className="text-xs text-[#6F7F8D] italic py-4 text-center">
                        Belum ada data presensi tercatat.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#E4EAF0]">
                        {mentorAttendance.slice(0, 4).map(record => (
                          <div key={record.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-bold text-[#123B59]">
                                {formatShortDate(record.date)} · {record.checkInTime ? `${record.checkInTime} WIB` : '-'}
                              </p>
                              <p className="text-[10px] text-[#6F7F8D]">
                                {record.checkOutTime ? `Keluar ${record.checkOutTime} WIB` : 'Belum check-out'}
                              </p>
                            </div>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass(record.status)}`}>
                              {statusLabel(record.status)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Assigned Trainees Preview */}
                  <div className="rounded-2xl border border-[#E4EAF0] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-[#123B59]">Peserta Binaan</h4>
                      <button
                        type="button"
                        onClick={() => setActiveTab('trainees')}
                        className="text-[11px] font-bold text-[#4C83B5] hover:underline cursor-pointer"
                      >
                        Lihat semua ({assignedTrainees.length})
                      </button>
                    </div>
                    {assignedTrainees.length === 0 ? (
                      <p className="text-xs text-[#6F7F8D] italic py-4 text-center">
                        Belum ada peserta yang terhubung dengan kejuruan ini.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#E4EAF0]">
                        {assignedTrainees.slice(0, 4).map(trainee => (
                          <div key={trainee.id} className="py-2.5 flex items-center gap-2.5 text-xs">
                            <Avatar
                              src={trainee.avatar}
                              name={trainee.name}
                              className="h-7 w-7 rounded-lg object-cover border border-[#E4EAF0] text-[10px]"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-[#123B59] truncate">{trainee.name}</p>
                              <p className="text-[10px] text-[#6F7F8D] font-mono">{trainee.nim}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'attendance' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#123B59]">
                    Riwayat Presensi Instruktur
                  </h3>
                  <select
                    value={attendanceFilter}
                    onChange={event => setAttendanceFilter(event.target.value as 'all' | AttendanceStatus)}
                    className="text-xs py-2 px-3 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-semibold outline-none focus:border-[#4C83B5] cursor-pointer"
                  >
                    <option value="all">Semua Status</option>
                    <option value="hadir">Hadir</option>
                    <option value="terlambat">Terlambat</option>
                    <option value="izin">Izin</option>
                    <option value="sakit">Sakit</option>
                    <option value="alpha">Alpha</option>
                  </select>
                </div>

                {filteredAttendance.length === 0 ? (
                  <p className="text-xs text-[#6F7F8D] italic py-8 text-center rounded-2xl border border-dashed border-[#E4EAF0]">
                    Tidak ada data presensi untuk filter ini.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-[#E4EAF0]">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-[#F8FAFB] border-b border-[#E4EAF0] text-[#6F7F8D] text-[10px] font-bold tracking-wide uppercase">
                          <th className="py-2.5 px-3">Tanggal</th>
                          <th className="py-2.5 px-3">Masuk</th>
                          <th className="py-2.5 px-3">Keluar</th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3">Verifikasi</th>
                          <th className="py-2.5 px-3">Bukti</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4EAF0]">
                        {filteredAttendance.map(record => (
                          <tr key={record.id} className="hover:bg-[#F8FAFB]/60 transition">
                            <td className="py-2.5 px-3 font-semibold text-[#123B59]">
                              {formatIndonesianDate(record.date)}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[#123B59]">
                              {record.checkInTime ? `${record.checkInTime} WIB` : '-'}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[#123B59]">
                              {record.checkOutTime ? `${record.checkOutTime} WIB` : '-'}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass(record.status)}`}>
                                {statusLabel(record.status)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              {record.verificationStatus === 'verified' ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#28618F]">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Terverifikasi
                                </span>
                              ) : record.verificationStatus === 'pending' ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#C05621]">
                                  <Clock className="h-3 w-3" />
                                  Pending
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#B84469]">
                                  <AlertTriangle className="h-3 w-3" />
                                  Ditolak
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              {record.photoUrl ? (
                                <button
                                  type="button"
                                  onClick={() => setPhotoPreviewRecord(record)}
                                  className="text-[10px] font-bold text-[#4C83B5] hover:underline cursor-pointer"
                                >
                                  Lihat foto
                                </button>
                              ) : (
                                <span className="text-[10px] text-[#6F7F8D]">-</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'trainees' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#123B59]">Peserta Binaan</h3>
                    <p className="text-xs text-[#6F7F8D] mt-0.5">
                      Peserta pada program {programName}.
                    </p>
                  </div>
                  <span className="rounded-full bg-[#EAF2F8] px-3 py-1 text-xs font-bold text-[#28618F]">
                    {assignedTrainees.length} peserta
                  </span>
                </div>

                {assignedTrainees.length === 0 ? (
                  <p className="text-xs text-[#6F7F8D] italic py-8 text-center rounded-2xl border border-dashed border-[#E4EAF0]">
                    Belum ada peserta pada kejuruan ini.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-[#E4EAF0]">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-[#F8FAFB] border-b border-[#E4EAF0] text-[#6F7F8D] text-[10px] font-bold tracking-wide uppercase">
                          <th className="py-2.5 px-3">Nama Peserta</th>
                          <th className="py-2.5 px-3">NIM / Kode Login</th>
                          <th className="py-2.5 px-3">Kejuruan</th>
                          <th className="py-2.5 px-3">Status</th>
                          {onOpenTrainee && <th className="py-2.5 px-3 text-right">Aksi</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4EAF0]">
                        {assignedTrainees.map(trainee => (
                          <tr key={trainee.id} className="hover:bg-[#F8FAFB]/60 transition">
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2.5">
                                <Avatar
                                  src={trainee.avatar}
                                  name={trainee.name}
                                  className="h-8 w-8 rounded-xl object-cover border border-[#E4EAF0] text-[11px]"
                                />
                                <span className="font-bold text-[#123B59]">{trainee.name}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[#123B59]">
                              {trainee.loginCode || trainee.nim}
                            </td>
                            <td className="py-2.5 px-3 text-[#123B59]">{trainee.kejuruanName || '-'}</td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  trainee.status === 'active'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-[#FCF3F6] text-[#B84469]'
                                }`}
                              >
                                {trainee.status === 'active' ? 'Aktif' : 'Nonaktif'}
                              </span>
                            </td>
                            {onOpenTrainee && (
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => onOpenTrainee(trainee)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#EAF2F8] px-2.5 py-1 text-[10px] font-bold text-[#28618F] hover:bg-[#DCEAF4] cursor-pointer"
                                >
                                  <UserRound className="h-3 w-3" />
                                  Profil
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'missions' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#123B59]">Misi Kejuruan yang Dibuat</h3>
                    <p className="text-xs text-[#6F7F8D] mt-0.5">
                      Daftar misi yang dibuat oleh instruktur ini.
                    </p>
                  </div>
                  <span className="rounded-full bg-[#EAF2F8] px-3 py-1 text-xs font-bold text-[#28618F]">
                    {mentorMissions.length} misi
                  </span>
                </div>

                {mentorMissions.length === 0 ? (
                  <p className="text-xs text-[#6F7F8D] italic py-8 text-center rounded-2xl border border-dashed border-[#E4EAF0]">
                    Belum ada misi yang dibuat oleh instruktur ini.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {mentorMissions.map(mission => (
                      <article
                        key={mission.id}
                        className="rounded-2xl border border-[#E4EAF0] p-3.5 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-xs font-bold text-[#123B59]">{mission.title}</h4>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              mission.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-[#F4F6F8] text-[#6F7F8D]'
                            }`}
                          >
                            {mission.status === 'active' ? 'Aktif' : 'Diarsipkan'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6F7F8D] leading-relaxed line-clamp-2">
                          {mission.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-[#6F7F8D]">
                          <span className="inline-flex items-center gap-1">
                            <Award className="h-3 w-3 text-[#4C83B5]" />
                            {mission.points} Poin
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Layers className="h-3 w-3 text-[#4C83B5]" />
                            {mission.difficulty}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <BookOpen className="h-3 w-3 text-[#4C83B5]" />
                            {mission.category || 'Umum'}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <CalendarCheck className="h-3 w-3 text-[#4C83B5]" />
                            Tenggat {formatShortDate(mission.dueDate)}
                          </span>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <AttendancePhotoPreviewModal
        record={photoPreviewRecord}
        onClose={() => setPhotoPreviewRecord(null)}
      />
    </>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
