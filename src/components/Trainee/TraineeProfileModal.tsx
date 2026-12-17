import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  UserRound,
  CalendarCheck,
  Award,
  FileText,
  CalendarOff,
  MapPin,
  Camera,
  ExternalLink,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Phone,
  GraduationCap,
  Layers,
  Calendar,
  MessageSquare,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Avatar } from '../Avatar';
import { AttendanceRecord, AttendanceStatus, User } from '../../types';
import { formatIndonesianDate, formatShortDate } from '../../utils/dateUtils';
import { api, resolveAssetUrl } from '../../services/api';
import { AttendancePhotoPreviewModal } from '../Attendance/AttendancePhotoPreviewModal';
import { getVerificationMethodLabel, getVerificationStatusLabel } from '../../utils/attendanceVerification';

type ProfileTab = 'overview' | 'attendance' | 'missions' | 'leaves' | 'reports';

interface TraineeProfileModalProps {
  trainee: User | null;
  onClose: () => void;
}

const ENROLLMENT_LABELS: Record<string, string> = {
  active: 'Aktif',
  graduated: 'Selesai',
  withdrawn: 'Keluar',
};

export const TraineeProfileModal: React.FC<TraineeProfileModalProps> = ({
  trainee,
  onClose,
}) => {
  const {
    currentUser,
    kejuruanList,
    attendanceRecords,
    leaveRequests,
    missions,
    missionSubmissions,
    dailyReports,
    getUserPoints,
    getLatePenaltyPoints,
    getAbsentPenaltyPoints,
  } = useApp();

  const [activeTab, setActiveTab] = useState<ProfileTab>('overview');
  const [attendanceFilter, setAttendanceFilter] = useState<'all' | AttendanceStatus>('all');
  const [attendanceMonthFilter, setAttendanceMonthFilter] = useState<string>('all');
  const [photoPreviewRecord, setPhotoPreviewRecord] = useState<AttendanceRecord | null>(null);
  const [reportPhotoPreview, setReportPhotoPreview] = useState<{
    url: string;
    title: string;
  } | null>(null);
  const [auditRecordId, setAuditRecordId] = useState<string | null>(null);
  const [auditsByRecordId, setAuditsByRecordId] = useState<Record<string, any[]>>({});
  const [auditLoadingId, setAuditLoadingId] = useState<string | null>(null);

  const canInspect = currentUser.role === 'admin' || currentUser.role === 'mentor';

  useEffect(() => {
    setActiveTab('overview');
    setAttendanceFilter('all');
    setAttendanceMonthFilter('all');
    setPhotoPreviewRecord(null);
    setReportPhotoPreview(null);
    setAuditRecordId(null);
    setAuditsByRecordId({});
  }, [trainee?.id]);

  const toggleRecordAudit = async (recordId: string) => {
    if (auditRecordId === recordId) {
      setAuditRecordId(null);
      return;
    }
    setAuditRecordId(recordId);
    if (auditsByRecordId[recordId]) return;
    setAuditLoadingId(recordId);
    try {
      const res = await api.getAttendanceAudits(recordId);
      if (res.success) {
        setAuditsByRecordId(prev => ({ ...prev, [recordId]: res.audits || [] }));
      }
    } catch {
      // ignore
    } finally {
      setAuditLoadingId(null);
    }
  };

  useEffect(() => {
    if (!trainee) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (reportPhotoPreview) {
        setReportPhotoPreview(null);
      } else if (photoPreviewRecord) {
        setPhotoPreviewRecord(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [trainee, photoPreviewRecord, reportPhotoPreview, onClose]);

  const kejuruan = useMemo(
    () =>
      trainee
        ? kejuruanList.find(
            k =>
              k.id === trainee.kejuruanId ||
              (trainee.kejuruanName &&
                k.name.trim().toLowerCase() === trainee.kejuruanName.trim().toLowerCase())
          )
        : undefined,
    [kejuruanList, trainee]
  );

  const traineeAttendance = useMemo(() => {
    if (!trainee) return [];
    return attendanceRecords
      .filter(r => r.userId === trainee.id)
      .sort((a, b) => {
        const dateCompare = String(b.date).slice(0, 10).localeCompare(String(a.date).slice(0, 10));
        if (dateCompare !== 0) return dateCompare;
        return (b.checkInTime || '').localeCompare(a.checkInTime || '');
      });
  }, [attendanceRecords, trainee]);

  const attendanceMonths = useMemo(() => {
    const months = new Set<string>();
    traineeAttendance.forEach(r => {
      const m = String(r.date).slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) months.add(m);
    });
    return [...months].sort((a, b) => b.localeCompare(a));
  }, [traineeAttendance]);

  const filteredAttendance = useMemo(() => {
    return traineeAttendance.filter(r => {
      if (attendanceFilter !== 'all' && r.status !== attendanceFilter) return false;
      if (
        attendanceMonthFilter !== 'all' &&
        !String(r.date).startsWith(attendanceMonthFilter)
      ) {
        return false;
      }
      return true;
    });
  }, [traineeAttendance, attendanceFilter, attendanceMonthFilter]);

  const attendanceSummary = useMemo(() => {
    let hadir = 0;
    let terlambat = 0;
    let izin = 0;
    let sakit = 0;
    let alpha = 0;
    let pending = 0;
    let verified = 0;
    let totalLateMinutes = 0;

    traineeAttendance.forEach(r => {
      if (r.status === 'hadir') hadir++;
      else if (r.status === 'terlambat') terlambat++;
      else if (r.status === 'izin') izin++;
      else if (r.status === 'sakit') sakit++;
      else if (r.status === 'alpha') alpha++;

      if (r.verificationStatus === 'pending') pending++;
      else if (r.verificationStatus === 'verified') verified++;

      totalLateMinutes += Number(r.lateMinutes || 0);
    });

    const totalPresent = hadir + terlambat;
    const total = traineeAttendance.length;
    const rate = total > 0 ? Math.round((totalPresent / total) * 100) : 0;

    return {
      hadir,
      terlambat,
      izin,
      sakit,
      alpha,
      pending,
      verified,
      totalPresent,
      total,
      rate,
      totalLateMinutes,
    };
  }, [traineeAttendance]);

  const traineeLeaves = useMemo(() => {
    if (!trainee) return [];
    return leaveRequests
      .filter(l => l.userId === trainee.id)
      .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
  }, [leaveRequests, trainee]);

  const traineeSubmissions = useMemo(() => {
    if (!trainee) return [];
    return missionSubmissions
      .filter(s => s.traineeId === trainee.id)
      .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
  }, [missionSubmissions, trainee]);

  const kejuruanMissions = useMemo(() => {
    if (!trainee) return [];
    return missions.filter(
      m =>
        m.kejuruanId === trainee.kejuruanId ||
        (trainee.kejuruanName &&
          m.kejuruanName.trim().toLowerCase() === trainee.kejuruanName.trim().toLowerCase())
    );
  }, [missions, trainee]);

  const unsubmittedMissions = useMemo(() => {
    const submittedIds = new Set(traineeSubmissions.map(s => s.missionId));
    return kejuruanMissions.filter(m => !submittedIds.has(m.id));
  }, [kejuruanMissions, traineeSubmissions]);

  const traineeReports = useMemo(() => {
    if (!trainee) return [];
    return dailyReports
      .filter(r => r.traineeId === trainee.id)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }, [dailyReports, trainee]);

  const pointsBreakdown = useMemo(() => {
    if (!trainee) {
      return { net: 0, earned: 0, latePenalty: 0, absentPenalty: 0, approvedCount: 0 };
    }
    const approvedSubs = traineeSubmissions.filter(s => s.status === 'approved');
    const earned = approvedSubs.reduce((sum, s) => sum + Number(s.points || 0), 0);
    const latePenalty = getLatePenaltyPoints(trainee.id);
    const absentPenalty = getAbsentPenaltyPoints(trainee.id);
    const net = getUserPoints(trainee.id);
    return {
      net,
      earned,
      latePenalty,
      absentPenalty,
      approvedCount: approvedSubs.length,
    };
  }, [trainee, traineeSubmissions, getLatePenaltyPoints, getAbsentPenaltyPoints, getUserPoints]);

  const otherNotes = useMemo(() => {
    const items: Array<{ id: string; date: string; source: string; text: string; meta?: string }> = [];

    traineeAttendance.forEach(r => {
      if (r.notes && r.notes.trim()) {
        items.push({
          id: `att-note-${r.id}`,
          date: r.date,
          source: 'Catatan Presensi',
          text: r.notes,
          meta: r.checkInTime ? `Masuk ${r.checkInTime} WIB (${r.status})` : r.status,
        });
      }
      if (r.rejectionReason && r.rejectionReason.trim()) {
        items.push({
          id: `att-rej-${r.id}`,
          date: r.date,
          source: 'Alasan Penolakan Presensi',
          text: r.rejectionReason,
          meta: [getVerificationMethodLabel(r) !== '-' ? `Metode: ${getVerificationMethodLabel(r)}` : null, r.verifiedBy ? `Oleh ${r.verifiedBy}` : null].filter(Boolean).join(' · ') || undefined,
        });
      }
    });

    traineeSubmissions.forEach(s => {
      if (s.notes && s.notes.trim()) {
        items.push({
          id: `sub-note-${s.id}`,
          date: String(s.submittedAt || '').slice(0, 10),
          source: `Catatan Tugas: ${s.missionTitle}`,
          text: s.notes,
          meta: s.status === 'approved' ? 'Disetujui' : s.status === 'rejected' ? 'Ditolak' : 'Menunggu Review',
        });
      }
      if (s.feedback && s.feedback.trim()) {
        items.push({
          id: `sub-fb-${s.id}`,
          date: String(s.reviewedAt || s.submittedAt || '').slice(0, 10),
          source: `Feedback Tugas: ${s.missionTitle}`,
          text: s.feedback,
          meta: s.reviewedBy ? `Oleh ${s.reviewedBy}` : undefined,
        });
      }
    });

    traineeLeaves.forEach(l => {
      if (l.reviewNotes && l.reviewNotes.trim()) {
        items.push({
          id: `leave-fb-${l.id}`,
          date: String(l.reviewedAt || l.startDate).slice(0, 10),
          source: `Catatan Review ${l.type.toUpperCase()}`,
          text: l.reviewNotes,
          meta: l.reviewedBy ? `Oleh ${l.reviewedBy}` : undefined,
        });
      }
    });

    return items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }, [traineeAttendance, traineeSubmissions, traineeLeaves]);

  if (!trainee || !canInspect) return null;

  const statusBadge = (status: AttendanceStatus) => {
    if (status === 'hadir') return 'bg-[#EAF2F8] text-[#28618F]';
    if (status === 'terlambat') return 'bg-[#FFF5E6] text-[#C05621]';
    if (status === 'izin' || status === 'sakit') return 'bg-[#EEF5FA] text-[#4C83B5]';
    return 'bg-[#FCF3F6] text-[#B84469]';
  };

  const modalContent = (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-label={`Profil Peserta ${trainee.name}`}
        onClick={onClose}
      >
        <div
          className="w-full max-w-5xl rounded-2xl border border-[#E4EAF0] bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
          onClick={e => e.stopPropagation()}
        >
          {/* Header Banner */}
          <div className="bg-gradient-to-r from-[#123B59] via-[#1B4F75] to-[#28618F] px-5 py-5 text-white">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <Avatar
                  src={trainee.avatar}
                  name={trainee.name}
                  className="h-16 w-16 sm:h-18 sm:w-18 rounded-2xl object-cover border-2 border-white/30 shadow-md shrink-0 text-xl"
                />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold tracking-[.13em] uppercase text-[#A9C7DE]">
                      PROFIL & EVALUASI PESERTA
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        trainee.status === 'active'
                          ? 'bg-emerald-400/20 text-emerald-200 border border-emerald-300/30'
                          : 'bg-rose-400/20 text-rose-200 border border-rose-300/30'
                      }`}
                    >
                      {trainee.status === 'active' ? 'Akun Aktif' : 'Nonaktif'}
                    </span>
                    {trainee.enrollmentStatus && (
                      <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-white">
                        Batch: {ENROLLMENT_LABELS[trainee.enrollmentStatus] || trainee.enrollmentStatus}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold truncate">{trainee.name}</h2>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#D5E6F4]">
                    <span className="font-mono">NIM: {trainee.nim}</span>
                    <span className="inline-flex items-center gap-1">
                      <GraduationCap className="h-3.5 w-3.5 text-[#A9C7DE]" />
                      <span>{trainee.kejuruanName || kejuruan?.name || 'Kejuruan belum diatur'}</span>
                    </span>
                    {trainee.batchName && (
                      <span className="inline-flex items-center gap-1">
                        <Layers className="h-3.5 w-3.5 text-[#A9C7DE]" />
                        <span>{trainee.batchName}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-white/10 hover:bg-white/20 p-2 text-white transition cursor-pointer shrink-0"
                aria-label="Tutup profil peserta"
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
                  Poin Hall of Fame
                </p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">
                  {pointsBreakdown.net} Pts{' '}
                  <span className="text-xs font-normal text-[#D5E6F4]">
                    ({pointsBreakdown.approvedCount} misi)
                  </span>
                </p>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A9C7DE]">
                  Izin & Sakit
                </p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">
                  {traineeLeaves.length}{' '}
                  <span className="text-xs font-normal text-[#D5E6F4]">pengajuan</span>
                </p>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A9C7DE]">
                  Laporan Harian
                </p>
                <p className="mt-0.5 text-lg font-bold tabular-nums">
                  {traineeReports.length}{' '}
                  <span className="text-xs font-normal text-[#D5E6F4]">laporan</span>
                </p>
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto border-b border-[#E4EAF0] bg-[#F8FAFB] px-4 py-2 shrink-0">
            {[
              { id: 'overview' as const, label: 'Data Diri & Ringkasan', icon: UserRound },
              {
                id: 'attendance' as const,
                label: `Semua Presensi (${traineeAttendance.length})`,
                icon: CalendarCheck,
              },
              {
                id: 'missions' as const,
                label: `Tugas & Misi (${traineeSubmissions.length})`,
                icon: Award,
              },
              {
                id: 'leaves' as const,
                label: `Keterangan Izin (${traineeLeaves.length})`,
                icon: CalendarOff,
              },
              {
                id: 'reports' as const,
                label: `Laporan & Catatan (${traineeReports.length + otherNotes.length})`,
                icon: FileText,
              },
            ].map(tab => {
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
            {/* TAB 1: OVERVIEW & DATA DIRI */}
            {activeTab === 'overview' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Personal Data Card */}
                  <section className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                      Informasi Data Diri Peserta
                    </h3>
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Nama Lengkap</dt>
                        <dd className="mt-0.5 font-bold text-[#123B59]">{trainee.name}</dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">NIM / Kode Login</dt>
                        <dd className="mt-0.5 font-mono font-bold text-[#123B59]">
                          {trainee.nim}
                          {trainee.loginCode && trainee.loginCode !== trainee.nim
                            ? ` (${trainee.loginCode})`
                            : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Program Kejuruan</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59]">
                          {trainee.kejuruanName || kejuruan?.name || '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Instruktur / Mentor</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59]">
                          {kejuruan?.mentorName || '-'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Batch & Kepesertaan</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59]">
                          {trainee.batchName || 'Belum ditetapkan'}{' '}
                          {trainee.enrollmentStatus
                            ? `(${ENROLLMENT_LABELS[trainee.enrollmentStatus] || trainee.enrollmentStatus})`
                            : ''}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Tanggal Bergabung</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59] inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-[#4C83B5]" />
                          <span>{trainee.joinedDate ? formatIndonesianDate(trainee.joinedDate.slice(0, 10)) : '-'}</span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] font-semibold text-[#6F7F8D] uppercase">Nomor Telepon</dt>
                        <dd className="mt-0.5 font-semibold text-[#123B59] inline-flex items-center gap-1">
                          <Phone className="h-3.5 w-3.5 text-[#4C83B5]" />
                          <span>{trainee.phone || 'Belum diisi'}</span>
                        </dd>
                      </div>
                    </dl>
                  </section>

                  {/* Evaluation Summary Card */}
                  <section className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                      Ringkasan Penilaian & Kedisiplinan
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
                        <span className="text-[#6F7F8D]">Poin Misi Disetujui</span>
                        <span className="font-bold text-emerald-700 font-mono">+{pointsBreakdown.earned} Pts</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#6F7F8D]">Penalti Keterlambatan ({attendanceSummary.totalLateMinutes} menit)</span>
                        <span className="font-bold text-[#C05621] font-mono">-{pointsBreakdown.latePenalty} Pts</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#6F7F8D]">Penalti Tidak Absen</span>
                        <span className="font-bold text-[#B84469] font-mono">-{pointsBreakdown.absentPenalty} Pts</span>
                      </div>
                      <div className="border-t border-[#E4EAF0] pt-1.5 flex items-center justify-between">
                        <span className="font-bold text-[#123B59]">Total Poin Bersih</span>
                        <span className="font-black text-[#123B59] font-mono">{pointsBreakdown.net} Pts</span>
                      </div>
                    </div>
                  </section>
                </div>

                {/* Recent Activity Snapshots */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-2xl border border-[#E4EAF0] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-[#123B59]">Presensi Terakhir</h4>
                      <button
                        type="button"
                        onClick={() => setActiveTab('attendance')}
                        className="text-[11px] font-bold text-[#4C83B5] hover:underline cursor-pointer"
                      >
                        Lihat semua ({traineeAttendance.length})
                      </button>
                    </div>
                    {traineeAttendance.length === 0 ? (
                      <p className="text-xs text-[#6F7F8D] italic py-4 text-center">
                        Belum ada data presensi tercatat.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#E4EAF0]">
                        {traineeAttendance.slice(0, 4).map(r => (
                          <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-bold text-[#123B59]">
                                {formatShortDate(r.date)} · {r.checkInTime ? `${r.checkInTime} WIB` : '-'}
                              </p>
                              <p className="text-[11px] text-[#6F7F8D] truncate">
                                {r.workMode || 'WFO'} · {r.notes || r.location || '-'}
                              </p>
                            </div>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold capitalize shrink-0 ${statusBadge(r.status)}`}>
                              {r.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-[#E4EAF0] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-[#123B59]">Catatan & Aktivitas Terbaru</h4>
                      <button
                        type="button"
                        onClick={() => setActiveTab('reports')}
                        className="text-[11px] font-bold text-[#4C83B5] hover:underline cursor-pointer"
                      >
                        Lihat semua
                      </button>
                    </div>
                    {otherNotes.length === 0 && traineeReports.length === 0 ? (
                      <p className="text-xs text-[#6F7F8D] italic py-4 text-center">
                        Belum ada catatan atau laporan harian.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#E4EAF0]">
                        {otherNotes.slice(0, 4).map(note => (
                          <div key={note.id} className="py-2.5 text-xs space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#28618F] text-[11px]">{note.source}</span>
                              <span className="text-[10px] text-[#6F7F8D] font-mono">{note.date}</span>
                            </div>
                            <p className="text-[#123B59] line-clamp-2">{note.text}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: ALL ATTENDANCE RECORDS */}
            {activeTab === 'attendance' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={attendanceMonthFilter}
                      onChange={e => setAttendanceMonthFilter(e.target.value)}
                      className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2 text-xs font-bold text-[#123B59] outline-none"
                    >
                      <option value="all">Semua Bulan</option>
                      {attendanceMonths.map(m => (
                        <option key={m} value={m}>
                          Bulan {m}
                        </option>
                      ))}
                    </select>
                    <select
                      value={attendanceFilter}
                      onChange={e => setAttendanceFilter(e.target.value as 'all' | AttendanceStatus)}
                      className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2 text-xs font-bold text-[#123B59] outline-none"
                    >
                      <option value="all">Semua Status ({traineeAttendance.length})</option>
                      <option value="hadir">Hadir ({attendanceSummary.hadir})</option>
                      <option value="terlambat">Terlambat ({attendanceSummary.terlambat})</option>
                      <option value="izin">Izin ({attendanceSummary.izin})</option>
                      <option value="sakit">Sakit ({attendanceSummary.sakit})</option>
                      <option value="alpha">Alpha ({attendanceSummary.alpha})</option>
                    </select>
                  </div>

                  <div className="text-[11px] text-[#6F7F8D]">
                    Menampilkan <strong className="text-[#123B59]">{filteredAttendance.length}</strong> dari{' '}
                    <strong className="text-[#123B59]">{traineeAttendance.length}</strong> riwayat presensi
                  </div>
                </div>

                <div className="rounded-2xl border border-[#E4EAF0] overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-[#F8FAFB] border-b border-[#E4EAF0] text-[10px] font-bold uppercase text-[#6F7F8D]">
                          <th className="py-3 px-3.5">Tanggal</th>
                          <th className="py-3 px-3">Masuk / Pulang</th>
                          <th className="py-3 px-3">Status</th>
                          <th className="py-3 px-3">Verifikasi</th>
                          <th className="py-3 px-3">Lokasi & Bukti Foto</th>
                          <th className="py-3 px-3.5">Catatan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4EAF0]">
                        {filteredAttendance.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-[#6F7F8D] italic">
                              Tidak ada riwayat presensi sesuai filter.
                            </td>
                          </tr>
                        ) : (
                          filteredAttendance.map(rec => {
                            const coords = rec.checkInCoordinates || rec.coordinates;
                            return (
                              <tr key={rec.id} className="hover:bg-[#F8FAFB]/60">
                                <td className="py-3 px-3.5 whitespace-nowrap">
                                  <div className="font-bold text-[#123B59]">
                                    {formatIndonesianDate(rec.date)}
                                  </div>
                                  <div className="text-[10px] text-[#6F7F8D] font-mono">
                                    {rec.workMode || 'WFO'}
                                  </div>
                                </td>
                                <td className="py-3 px-3 font-mono whitespace-nowrap text-[#123B59]">
                                  <div>Masuk: {rec.checkInTime ? `${rec.checkInTime} WIB` : '-'}</div>
                                  <div className="text-[11px] text-[#6F7F8D]">
                                    Pulang: {rec.checkOutTime ? `${rec.checkOutTime} WIB` : '-'}
                                  </div>
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  <span
                                    className={`rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${statusBadge(
                                      rec.status
                                    )}`}
                                  >
                                    {rec.status}
                                  </span>
                                  {Number(rec.lateMinutes || 0) > 0 && (
                                    <div className="mt-1 text-[10px] text-[#C05621] font-semibold">
                                      Telat {rec.lateMinutes} mnt (-{rec.latePenaltyPoints || 0} pts)
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3">
                                  {rec.verificationStatus === 'verified' ? (
                                    <div className="space-y-0.5">
                                      <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF2F8] px-2 py-0.5 text-[10px] font-bold text-[#28618F]">
                                        <CheckCircle2 className="h-3 w-3 text-[#4C83B5]" />
                                        {getVerificationStatusLabel(rec)}
                                      </span>
                                      <div className="text-[10px] text-[#6F7F8D]">Metode: {getVerificationMethodLabel(rec)}</div>
                                      {rec.verifiedBy && (
                                        <div className="text-[10px] text-[#6F7F8D]">Oleh: {rec.verifiedBy}</div>
                                      )}
                                    </div>
                                  ) : rec.verificationStatus === 'pending' ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF5E6] px-2 py-0.5 text-[10px] font-bold text-[#C05621]">
                                      <Clock className="h-3 w-3" />
                                      Menunggu
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FCF3F6] px-2 py-0.5 text-[10px] font-bold text-[#B84469]">
                                      <XCircle className="h-3 w-3" />
                                      Ditolak
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3">
                                  <div className="space-y-1 max-w-[200px]">
                                    {rec.location && (
                                      <p className="text-[11px] text-[#123B59] line-clamp-2 inline-flex items-start gap-1">
                                        <MapPin className="h-3 w-3 text-[#4C83B5] shrink-0 mt-0.5" />
                                        <span>{rec.location}</span>
                                      </p>
                                    )}
                                    <div className="flex flex-wrap gap-2 text-[10px] font-semibold">
                                      {coords && (
                                        <a
                                          href={`https://www.google.com/maps?q=${coords.lat},${coords.lng}`}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-[#28618F] hover:underline"
                                        >
                                          Check-in Maps
                                        </a>
                                      )}
                                      {rec.checkOutCoordinates && (
                                        <a
                                          href={`https://www.google.com/maps?q=${rec.checkOutCoordinates.lat},${rec.checkOutCoordinates.lng}`}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-[#28618F] hover:underline"
                                        >
                                          Check-out Maps
                                        </a>
                                      )}
                                      {rec.photoUrl && (
                                        <button
                                          type="button"
                                          onClick={() => setPhotoPreviewRecord(rec)}
                                          className="text-[#4C83B5] hover:underline cursor-pointer inline-flex items-center gap-1"
                                        >
                                          <Camera className="h-3 w-3" />
                                          <span>Foto Absen</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 px-3.5 text-[11px] text-[#6F7F8D] max-w-[240px]">
                                  <p>{rec.notes || '-'}</p>
                                  {rec.earlyLeave && rec.earlyLeaveReason && (
                                    <p className="mt-1 text-amber-700 font-semibold">
                                      Pulang awal: {rec.earlyLeaveReason}
                                    </p>
                                  )}
                                  {rec.correctionReason && (
                                    <p className="mt-1 text-[#28618F] font-semibold">
                                      Alasan koreksi: {rec.correctionReason}
                                    </p>
                                  )}
                                  {rec.rejectionReason && (
                                    <p className="mt-1 text-[#B84469] font-semibold">
                                      Alasan tolak: {rec.rejectionReason}
                                    </p>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void toggleRecordAudit(rec.id)}
                                    className="mt-1.5 text-[10px] font-bold text-[#4C83B5] hover:underline cursor-pointer"
                                  >
                                    {auditRecordId === rec.id ? 'Tutup Jejak Audit' : 'Lihat Jejak Audit'}
                                  </button>
                                  {auditRecordId === rec.id && (
                                    <div className="mt-2 rounded-lg border border-[#E4EAF0] bg-[#F8FAFB] p-2 space-y-1.5">
                                      {auditLoadingId === rec.id ? (
                                        <p className="text-[10px] text-[#6F7F8D]">Memuat audit...</p>
                                      ) : (auditsByRecordId[rec.id] || []).length === 0 ? (
                                        <p className="text-[10px] text-[#6F7F8D]">Belum ada jejak audit.</p>
                                      ) : (
                                        (auditsByRecordId[rec.id] || []).map((log: any, idx: number) => (
                                          <div key={log.id || idx} className="border-l-2 border-[#C8DCEB] pl-2 text-[10px] text-[#123B59]">
                                            <p className="font-bold uppercase">{String(log.action || '').replace(/_/g, ' ')}</p>
                                            <p className="text-[#6F7F8D]">{log.actorName || 'Sistem'} · {log.createdAt || '-'}</p>
                                            {log.reason && <p className="text-[#28618F]">Alasan: {log.reason}</p>}
                                          </div>
                                        ))
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: MISSIONS / TUGAS */}
            {activeTab === 'missions' && (
              <div className="space-y-5">
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                    Tugas / Misi yang Dikumpulkan ({traineeSubmissions.length})
                  </h3>
                  {traineeSubmissions.length === 0 ? (
                    <div className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-6 text-center text-xs text-[#6F7F8D] italic">
                      Peserta ini belum mengumpulkan tugas / misi.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {traineeSubmissions.map(sub => (
                        <div
                          key={sub.id}
                          className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-[#123B59]">
                                {sub.missionTitle}
                              </span>
                              <span className="rounded-full bg-[#EAF2F8] px-2 py-0.5 text-[10px] font-bold text-[#28618F] font-mono">
                                +{sub.points} Pts
                              </span>
                            </div>
                            <p className="text-xs text-[#6F7F8D]">
                              Dikumpulkan: {String(sub.submittedAt || '').slice(0, 16).replace('T', ' ')}
                              {sub.reviewedBy ? ` · Direview oleh ${sub.reviewedBy}` : ''}
                            </p>
                            {sub.notes && (
                              <p className="text-xs text-[#123B59] bg-white rounded-lg border border-[#E4EAF0] px-2.5 py-1.5">
                                Catatan peserta: {sub.notes}
                              </p>
                            )}
                            {sub.feedback && (
                              <p className="text-xs text-[#28618F] italic">
                                Feedback penilai: "{sub.feedback}"
                              </p>
                            )}
                            {sub.submissionLink && (
                              <a
                                href={sub.submissionLink}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-bold text-[#28618F] hover:underline"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                <span>Buka Tautan Tugas</span>
                              </a>
                            )}
                          </div>

                          <div className="shrink-0">
                            {sub.status === 'approved' ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Disetujui
                              </span>
                            ) : sub.status === 'rejected' ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#FCF3F6] border border-[#E3C4D0] px-3 py-1 text-xs font-bold text-[#B84469]">
                                <XCircle className="h-3.5 w-3.5" />
                                Ditolak
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF5E6] border border-amber-200 px-3 py-1 text-xs font-bold text-[#C05621]">
                                <Clock className="h-3.5 w-3.5" />
                                Menunggu Review
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {unsubmittedMissions.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#6F7F8D]">
                      Misi Kejuruan yang Belum Dikerjakan ({unsubmittedMissions.length})
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {unsubmittedMissions.map(m => (
                        <div
                          key={m.id}
                          className="rounded-xl border border-dashed border-[#C8DCEB] bg-white p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#123B59]">{m.title}</span>
                            <span className="font-mono font-bold text-[#4C83B5]">{m.points} Pts</span>
                          </div>
                          <p className="text-[11px] text-[#6F7F8D]">
                            Tenggat: {m.dueDate} · Status: {m.status}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: LEAVE REQUESTS / KETERANGAN IZIN */}
            {activeTab === 'leaves' && (
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                  Riwayat Keterangan Izin & Sakit ({traineeLeaves.length})
                </h3>
                {traineeLeaves.length === 0 ? (
                  <div className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-6 text-center text-xs text-[#6F7F8D] italic">
                    Peserta ini belum pernah mengajukan izin atau sakit.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {traineeLeaves.map(leave => (
                      <div
                        key={leave.id}
                        className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                                leave.type === 'sakit'
                                  ? 'bg-[#FCF3F6] text-[#B84469]'
                                  : 'bg-[#EAF2F8] text-[#28618F]'
                              }`}
                            >
                              {leave.type}
                            </span>
                            <span className="font-bold text-[#123B59]">
                              {formatShortDate(leave.startDate)} – {formatShortDate(leave.endDate)} ({leave.daysCount} hari)
                            </span>
                          </div>
                          {leave.status === 'approved' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              Disetujui
                            </span>
                          ) : leave.status === 'rejected' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FCF3F6] border border-[#E3C4D0] px-2.5 py-0.5 text-[10px] font-bold text-[#B84469]">
                              <XCircle className="h-3 w-3" />
                              Ditolak
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF5E6] border border-amber-200 px-2.5 py-0.5 text-[10px] font-bold text-[#C05621]">
                              <AlertTriangle className="h-3 w-3" />
                              Menunggu Persetujuan
                            </span>
                          )}
                        </div>

                        <p className="text-[#123B59] bg-white rounded-xl border border-[#E4EAF0] p-2.5">
                          <strong className="text-[#6F7F8D]">Keterangan:</strong> {leave.reason}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6F7F8D]">
                          <span>
                            Diajukan: {String(leave.submittedAt || '').slice(0, 10)}
                            {leave.reviewedBy ? ` · Ditinjau oleh ${leave.reviewedBy}` : ''}
                          </span>
                          {leave.attachmentUrl && (
                            <a
                              href={resolveAssetUrl(leave.attachmentUrl)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-bold text-[#28618F] hover:underline"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Lihat Lampiran ({leave.attachmentName || 'Bukti'})</span>
                            </a>
                          )}
                        </div>

                        {leave.reviewNotes && (
                          <p className="text-[11px] text-[#28618F] italic">
                            Catatan review: "{leave.reviewNotes}"
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 5: DAILY REPORTS & OTHER NOTES */}
            {activeTab === 'reports' && (
              <div className="space-y-5">
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                    Laporan Kegiatan Harian ({traineeReports.length})
                  </h3>
                  {traineeReports.length === 0 ? (
                    <div className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-6 text-center text-xs text-[#6F7F8D] italic">
                      Belum ada laporan harian yang dikirim oleh peserta ini.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {traineeReports.map(rep => (
                        <div
                          key={rep.id}
                          className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-4 flex flex-col sm:flex-row gap-4 text-xs"
                        >
                          {rep.photoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setReportPhotoPreview({
                                  url: rep.photoUrl!,
                                  title: `Laporan ${trainee.name} · ${formatIndonesianDate(rep.date)}`,
                                })
                              }
                              className="shrink-0 rounded-xl overflow-hidden border border-[#E4EAF0] hover:opacity-90 transition cursor-pointer self-start"
                            >
                              <img
                                src={rep.photoUrl}
                                alt={`Laporan ${rep.date}`}
                                className="h-24 w-32 object-cover"
                              />
                            </button>
                          )}
                          <div className="flex-1 space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-[#123B59]">
                                {formatIndonesianDate(rep.date)}
                              </span>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                  rep.status === 'approved'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : rep.status === 'rejected'
                                    ? 'bg-[#FCF3F6] text-[#B84469]'
                                    : 'bg-[#FFF5E6] text-[#C05621]'
                                }`}
                              >
                                {rep.status === 'approved'
                                  ? 'Disetujui'
                                  : rep.status === 'rejected'
                                  ? 'Perlu Revisi'
                                  : 'Menunggu Review'}
                              </span>
                            </div>
                            <p className="text-[#123B59] leading-relaxed">{rep.description}</p>
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#6F7F8D]">
                              {rep.submissionLink && (
                                <a
                                  href={rep.submissionLink}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 font-bold text-[#28618F] hover:underline"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Tautan Tugas</span>
                                </a>
                              )}
                              {rep.reviewedBy && <span>Direview oleh {rep.reviewedBy}</span>}
                            </div>
                            {rep.reviewNotes && (
                              <p className="text-[11px] italic text-[#28618F]">
                                Catatan mentor: "{rep.reviewNotes}"
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5] inline-flex items-center gap-1.5">
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>Catatan Peserta Lainnya ({otherNotes.length})</span>
                  </h3>
                  {otherNotes.length === 0 ? (
                    <div className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-6 text-center text-xs text-[#6F7F8D] italic">
                      Tidak ada catatan tambahan.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E4EAF0] rounded-2xl border border-[#E4EAF0] bg-white">
                      {otherNotes.map(item => (
                        <div key={item.id} className="p-3.5 text-xs space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-[#28618F]">{item.source}</span>
                            <span className="font-mono text-[10px] text-[#6F7F8D]">
                              {item.date} {item.meta ? `· ${item.meta}` : ''}
                            </span>
                          </div>
                          <p className="text-[#123B59]">{item.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <AttendancePhotoPreviewModal
        record={photoPreviewRecord}
        onClose={() => setPhotoPreviewRecord(null)}
      />

      {reportPhotoPreview && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          onClick={() => setReportPhotoPreview(null)}
        >
          <div
            className="w-full max-w-xl rounded-2xl border border-[#E4EAF0] bg-white overflow-hidden shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E4EAF0] px-4 py-3 bg-[#F8FAFB]">
              <h4 className="text-xs font-bold text-[#123B59]">{reportPhotoPreview.title}</h4>
              <button
                type="button"
                onClick={() => setReportPhotoPreview(null)}
                className="rounded-lg p-1 text-[#6F7F8D] hover:bg-[#E4EAF0] hover:text-[#123B59] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="bg-slate-950 flex items-center justify-center max-h-[75vh]">
              <img
                src={reportPhotoPreview.url}
                alt={reportPhotoPreview.title}
                className="max-h-[75vh] w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
