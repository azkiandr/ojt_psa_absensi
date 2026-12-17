import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  Users,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Check,
  GraduationCap,
  Camera,
} from 'lucide-react';
import { getTodayDateString, formatIndonesianDate, getCurrentTimeWIB, isWeekend } from '../../utils/dateUtils';
import { AttendanceRecord, AttendanceStatus, User } from '../../types';
import { getKejuruanFilterOptions, matchesKejuruanFilter } from '../../utils/kejuruanCodes';
import { DEFAULT_PAGE_SIZE, Pagination } from '../Pagination';
import { PageHeader } from '../PageHeader';
import { Avatar } from '../Avatar';
import { useVisibleInterval } from '../../hooks/useVisibleInterval';
import { AttendancePhotoPreviewModal } from '../Attendance/AttendancePhotoPreviewModal';
import { TraineeProfileModal } from '../Trainee/TraineeProfileModal';
import { MentorProfileModal } from '../Mentor/MentorProfileModal';
import { getVerificationMethodLabel, getVerificationStatusLabel } from '../../utils/attendanceVerification';

export const AdminDashboard: React.FC = () => {
  const {
    currentUser,
    users,
    refreshUsers,
    kejuruanList,
    attendanceRecords,
    refreshAttendanceRecords,
    verifyAttendance,
    markAttendanceStatus,
    manualAddOrUpdateAttendance,
    absenceReports,
    dailyReports,
    reviewAbsenceReport
  } = useApp();

  const today = getTodayDateString();
  const isHoliday = isWeekend(today);
  const [selectedKejuruanFilter, setSelectedKejuruanFilter] = useState<string>('all');
  const [activeAdminView, setActiveAdminView] = useState<'mentors' | 'trainees'>('mentors');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [mentorPage, setMentorPage] = useState(1);
  const [mentorPageSize, setMentorPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [previewRecord, setPreviewRecord] = useState<AttendanceRecord | null>(null);
  const [selectedTraineeProfile, setSelectedTraineeProfile] = useState<User | null>(null);
  const [selectedMentorProfile, setSelectedMentorProfile] = useState<User | null>(null);
  const [correctingTrainee, setCorrectingTrainee] = useState<User | null>(null);
  const [correctingDate, setCorrectingDate] = useState(today);
  const [correctingStatus, setCorrectingStatus] = useState<AttendanceStatus>('hadir');
  const [correctionReasonText, setCorrectionReasonText] = useState('');
  const [absenceReviewNotes, setAbsenceReviewNotes] = useState<Record<string, string>>({});

  useVisibleInterval(refreshAttendanceRecords, 60_000, true, false);

  // A normal login starts with only the signed-in user in AppContext. Fetch
  // the complete admin-visible roster whenever this dashboard is opened.
  useEffect(() => {
    void refreshUsers();
  }, [refreshUsers]);

  const isActiveUser = (u: User) =>
    u.status === 'active' && u.enrollmentStatus !== 'graduated' && u.enrollmentStatus !== 'withdrawn';

  const mentors = useMemo(
    () => users.filter(u => u.role === 'mentor' && isActiveUser(u)),
    [users]
  );
  const trainees = useMemo(
    () => users.filter(u => u.role === 'trainee' && isActiveUser(u)),
    [users]
  );
  const smartCreativeProgramIds = useMemo(() => kejuruanList
    .filter(kj => kj.category === 'Smart Creative' ||
      kj.name.includes('Generative AI') ||
      kj.name.includes('Konten Visual untuk Sosial Media') ||
      kj.name.includes('Optimalisasi Pemasaran Melalui Media Sosial'))
    .map(kj => kj.id), [kejuruanList]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  // Mentor attendance records today
  const mentorTodayRecords = useMemo(() => {
    return mentors.map(mentor => {
      const record = attendanceRecords.find(r => r.userId === mentor.id && r.date === today);
      return {
        mentor,
        record
      };
    });
  }, [mentors, attendanceRecords, today]);
  const mentorTotalPages = Math.max(1, Math.ceil(mentorTodayRecords.length / mentorPageSize));
  const currentMentorPage = Math.min(mentorPage, mentorTotalPages);
  const mentorStartIndex = (currentMentorPage - 1) * mentorPageSize;
  const paginatedMentorRecords = useMemo(
    () => mentorTodayRecords.slice(mentorStartIndex, mentorStartIndex + mentorPageSize),
    [mentorTodayRecords, mentorStartIndex, mentorPageSize]
  );

  useEffect(() => {
    setMentorPage(1);
  }, [mentorPageSize]);

  // Mentor stats
  const mentorStats = useMemo(() => {
    if (isHoliday) {
      return { total: mentors.length, hadir: 0, pendingVerification: 0, verified: 0, belumAbsen: 0 };
    }

    let hadir = 0;
    let pendingVerification = 0;
    let verified = 0;
    let belumAbsen = 0;

    mentorTodayRecords.forEach(({ record }) => {
      if (!record || !record.checkInTime) {
        belumAbsen++;
      } else {
        hadir++;
        if (record.verificationStatus === 'pending') {
          pendingVerification++;
        } else if (record.verificationStatus === 'verified') {
          verified++;
        }
      }
    });

    return {
      total: mentors.length,
      hadir,
      pendingVerification,
      verified,
      belumAbsen
    };
  }, [mentorTodayRecords, mentors.length, isHoliday]);

  // Trainee attendance records today
  const traineeTodayRecords = useMemo(() => {
    return attendanceRecords.filter(r => r.date === today && r.userRole !== 'mentor');
  }, [attendanceRecords, today]);

  const traineeMetrics = useMemo(() => {
    const totalTrainees = trainees.length;
    if (isHoliday) {
      return {
        totalTrainees,
        hadirTepat: 0,
        terlambat: 0,
        izin: 0,
        sakit: 0,
        belumAbsen: 0,
        totalHadir: 0,
        attendanceRate: 0
      };
    }

    let hadirTepat = 0;
    let terlambat = 0;
    let izin = 0;
    let sakit = 0;

    traineeTodayRecords.forEach(r => {
      if (r.status === 'hadir') hadirTepat++;
      else if (r.status === 'terlambat') terlambat++;
      else if (r.status === 'izin') izin++;
      else if (r.status === 'sakit') sakit++;
    });

    const totalRecorded = hadirTepat + terlambat + izin + sakit;
    const belumAbsen = Math.max(0, totalTrainees - totalRecorded);
    const totalHadir = hadirTepat + terlambat;
    const attendanceRate = totalTrainees > 0 ? Math.round((totalHadir / totalTrainees) * 100) : 0;

    return {
      totalTrainees,
      hadirTepat,
      terlambat,
      izin,
      sakit,
      belumAbsen,
      totalHadir,
      attendanceRate
    };
  }, [trainees.length, traineeTodayRecords, isHoliday]);

  const dailyReportMetrics = useMemo(() => {
    const todayReports = dailyReports.filter(report => report.date === today);
    return {
      total: todayReports.length,
      pending: todayReports.filter(report => report.status === 'pending').length,
      approved: todayReports.filter(report => report.status === 'approved').length,
      rejected: todayReports.filter(report => report.status === 'rejected').length,
    };
  }, [dailyReports, today]);

  // Kejuruan statistics for trainees
  const kejuruanStats = useMemo(() => {
    const stats = kejuruanList.map(kj => {
      const normalizedProgramName = kj.name.trim().toLocaleLowerCase();
      const kjTrainees = trainees.filter(t =>
        t.kejuruanId === kj.id || t.kejuruanName?.trim().toLocaleLowerCase() === normalizedProgramName
      );
      const traineeIds = new Set(kjTrainees.map(trainee => trainee.id));
      const kjRecords = traineeTodayRecords.filter(r =>
        traineeIds.has(r.userId) || r.kejuruanId === kj.id || r.kejuruanName?.trim().toLocaleLowerCase() === normalizedProgramName
      );
      const present = kjRecords.filter(r => r.status === 'hadir' || r.status === 'terlambat').length;
      const rate = kjTrainees.length > 0 ? Math.round((present / kjTrainees.length) * 100) : 0;

      return {
        kejuruan: kj,
        totalTrainees: kjTrainees.length,
        presentCount: present,
        rate
      };
    });

    const smartCreativePrograms = stats.filter(stat => smartCreativeProgramIds.includes(stat.kejuruan.id));
    if (smartCreativePrograms.length < 2) return stats;

    const totalTrainees = smartCreativePrograms.reduce((total, stat) => total + stat.totalTrainees, 0);
    const presentCount = smartCreativePrograms.reduce((total, stat) => total + stat.presentCount, 0);
    const smartCreativeIds = new Set(smartCreativePrograms.map(stat => stat.kejuruan.id));
    return [
      ...stats.filter(stat => !smartCreativeIds.has(stat.kejuruan.id)),
      {
        kejuruan: {
          id: 'smart-creative',
          name: 'Smart Creative',
          code: 'SCR',
          category: 'Smart Creative',
          color: '#059669',
          description: 'Program Smart Creative yang mencakup tiga kejuruan.'
        },
        totalTrainees,
        presentCount,
        rate: totalTrainees > 0 ? Math.round((presentCount / totalTrainees) * 100) : 0
      }
    ];
  }, [kejuruanList, smartCreativeProgramIds, trainees, traineeTodayRecords]);

  const getProgramMentorLabel = (programName: string) => {
    const name = programName.toLowerCase();
    if (name === 'smart creative') return 'Mas Dzikri';
    if (name.includes('sistem informasi pariwisata')) return 'Ayu / Vanesha';
    if (name.includes('generative ai') || name.includes('konten visual untuk sosial media') || name.includes('optimalisasi pemasaran melalui media sosial')) return 'Mas Dzikri (Smart Creative)';
    if (name.includes('node.js') || name.includes('react')) return 'Fadil';
    if (name.includes('integrasi bangunan cerdas')) return 'Davy';
    return 'Manajemen';
  };

  const findMentorForProgram = (program: { id: string; name: string; mentorId?: string; mentorName?: string }) => {
    if (program.mentorId) {
      const byId = mentors.find(mentor => mentor.id === program.mentorId);
      if (byId) return byId;
    }

    const namesToMatch = [program.mentorName, getProgramMentorLabel(program.name)]
      .filter((name): name is string => Boolean(name && name.trim()));

    for (const rawName of namesToMatch) {
      const normalized = rawName.trim().toLowerCase();
      const exact = mentors.find(mentor => mentor.name.trim().toLowerCase() === normalized);
      if (exact) return exact;

      const firstToken = normalized.split(/[\/()]/)[0]?.trim();
      if (firstToken) {
        const partial = mentors.find(mentor => mentor.name.trim().toLowerCase().includes(firstToken));
        if (partial) return partial;
      }
    }

    return undefined;
  };

  // Handle Admin approving a mentor's check-in
  const handleVerifyMentor = (recordId: string, mentorName: string) => {
    verifyAttendance(recordId, 'verified');
    showToast(`Presensi Mentor ${mentorName} berhasil diverifikasi!`);
  };

  const handleVerifyTrainee = (recordId: string, traineeName: string) => {
    verifyAttendance(recordId, 'verified');
    showToast(`Presensi ${traineeName} berhasil diverifikasi oleh Admin.`);
  };

  const handleMarkTraineePresent = (traineeId: string, traineeName: string, recordId?: string) => {
    const record = traineeTodayRecords.find(item => item.id === recordId);
    manualAddOrUpdateAttendance(
      traineeId,
      today,
      'hadir',
      record?.checkInTime || '08:00:00',
      'Presensi hadir diinput oleh Administrator'
    );
    showToast(`Presensi ${traineeName} ditetapkan hadir oleh Admin.`);
  };

  // Handle Admin changing mentor status
  const handleSetMentorStatus = (
    mentorId: string,
    existingRecordId: string | undefined,
    status: AttendanceStatus
  ) => {
    if (existingRecordId) {
      markAttendanceStatus(existingRecordId, status, 'verified');
    } else {
      const currentTime = status === 'hadir' || status === 'terlambat' ? getCurrentTimeWIB() : undefined;
      manualAddOrUpdateAttendance(
        mentorId,
        today,
        status,
        currentTime,
        `Ditetapkan langsung oleh Administrator`
      );
    }
    showToast(`Status kehadiran mentor diperbarui ke: ${status.toUpperCase()}`);
  };

  // Approve all pending mentors
  const handleApproveAllPendingMentors = () => {
    const pending = mentorTodayRecords.filter(m => m.record && m.record.verificationStatus === 'pending');
    pending.forEach(m => {
      if (m.record) {
        verifyAttendance(m.record.id, 'verified');
      }
    });
    showToast(`Semua presensi mentor (${pending.length}) berhasil diverifikasi!`);
  };

  // Koreksi presensi oleh Admin (termasuk tanggal sebelumnya) dengan alasan eksplisit.
  const handleCorrectTraineeAttendance = (
    traineeId: string,
    date: string,
    status: AttendanceStatus,
    correctionReason: string
  ) => {
    const reason = correctionReason.trim();
    if (!reason) {
      showToast('Alasan koreksi wajib diisi.');
      return;
    }
    const existing = attendanceRecords.find(record => record.userId === traineeId && record.date === date);
    if (existing) {
      markAttendanceStatus(existing.id, status, 'verified', reason);
    } else {
      manualAddOrUpdateAttendance(
        traineeId,
        date,
        status,
        status === 'hadir' || status === 'terlambat' ? '08:00:00' : undefined,
        `Koreksi presensi: ${reason}`,
        reason
      );
    }
    const target = users.find(user => user.id === traineeId);
    showToast(`Koreksi presensi ${target?.name || 'peserta'} (${date}): ${status.toUpperCase()}`);
    setCorrectingTrainee(null);
    setCorrectionReasonText('');
  };

  // Tindak lanjut laporan absensi peserta.
  const handleReviewAbsenceReport = (id: string, status: 'resolved' | 'dismissed') => {
    const notes = absenceReviewNotes[id]?.trim();
    void reviewAbsenceReport(id, status, notes).then(result => showToast(result.message));
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-7 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#0D2F47] px-5 py-3 text-center text-sm font-bold text-white shadow-xl flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2">
          <Check className="w-4 h-4 text-[#A9C7DE]" />
          <span>{toastMessage}</span>
        </div>
      )}

      <PageHeader
        eyebrow="DASHBOARD ADMIN"
        title={`Selamat datang, ${currentUser.name}`}
        description={isHoliday
          ? `Hari libur akhir pekan · ${formatIndonesianDate(today)}. Mentor dan peserta tidak perlu melakukan presensi.`
          : `Presensi magang harian · ${formatIndonesianDate(today)}`}
        showNotifications
      />

      {/* Segmented View Switcher: Verifikasi Mentor vs Rekap Peserta */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E4EAF0] pb-3">
        <div className="flex flex-wrap items-center gap-1 bg-[#F4F6F8] p-1 rounded-xl border border-[#E4EAF0]">
          <button
            onClick={() => setActiveAdminView('mentors')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-2 ${
              activeAdminView === 'mentors'
                ? 'bg-[#123B59] text-white shadow-xs'
                : 'text-[#6F7F8D] hover:text-[#123B59]'
            }`}
          >
            <GraduationCap className="w-3.5 h-3.5 text-[#A9C7DE]" />
            <span>Verifikasi Mentor ({mentorStats.total})</span>
            {mentorStats.pendingVerification > 0 && (
              <span className="px-2 py-0.2 rounded-full bg-[#D95B83] text-white font-bold text-[10px]">
                {mentorStats.pendingVerification}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveAdminView('trainees')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-2 ${
              activeAdminView === 'trainees'
                ? 'bg-[#123B59] text-white shadow-xs'
                : 'text-[#6F7F8D] hover:text-[#123B59]'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-[#A9C7DE]" />
            <span>Monitoring Peserta ({traineeMetrics.totalTrainees})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeAdminView === 'mentors' && mentorStats.pendingVerification > 0 && (
            <button
              type="button"
              onClick={handleApproveAllPendingMentors}
              className="px-4 py-2 rounded-xl bg-[#123B59] hover:bg-[#0D2F47] text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-sm"
            >
              <Check className="w-3.5 h-3.5 text-[#A9C7DE]" />
              <span>Setujui Semua Pending ({mentorStats.pendingVerification})</span>
            </button>
          )}
        </div>
      </div>

      {/* VIEW 1: VERIFIKASI MENTOR */}
      {activeAdminView === 'mentors' && (
        <div className="space-y-6">
          {/* Mentor Metrics Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#6F7F8D] uppercase tracking-wider block">
                Total Instruktur Mentor
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#123B59]">
                  {mentorStats.total}
                </span>
                <span className="text-xs text-[#6F7F8D]">orang</span>
              </div>
            </article>

            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#4C83B5] uppercase tracking-wider block">
                Mentor Hadir Hari Ini
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#28618F]">
                  {isHoliday ? 'Libur' : mentorStats.hadir}
                </span>
                {!isHoliday && <span className="text-xs text-[#6F7F8D]">tercatat</span>}
              </div>
            </article>

            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#D95B83] uppercase tracking-wider block">
                Menunggu Verifikasi Admin
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#B84469]">
                  {mentorStats.pendingVerification}
                </span>
                <span className="text-xs text-[#6F7F8D]">perlu aksi</span>
              </div>
            </article>

            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#4C83B5] uppercase tracking-wider block">
                Telah Diverifikasi
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#4C83B5]">
                  {mentorStats.verified}
                </span>
                <span className="text-xs text-[#6F7F8D]">selesai</span>
              </div>
            </article>
          </div>

          {/* Table: Mentor Attendance & Verification List */}
          <div className="surface rounded-2xl border border-[#E4EAF0] overflow-hidden shadow-sm">
            <div className="p-4 sm:p-5 border-b border-[#E4EAF0] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5] uppercase">
                  VERIFIKASI TINGKAT 1
                </p>
                <h2 className="text-base font-bold text-[#123B59]">
                  Daftar Presensi Instruktur & Mentor Kejuruan
                </h2>
              </div>
              <span className="rounded-full bg-[#EAF2F8] px-3 py-1 text-xs font-bold text-[#28618F]">
                {mentorTodayRecords.length} Mentor Terdaftar
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4EAF0] text-[#6F7F8D] text-[10px] font-bold tracking-wide uppercase bg-[#F8FAFB]">
                    <th className="py-3 px-4">Instruktur / Mentor</th>
                    <th className="py-3 px-3">Kejuruan</th>
                    <th className="py-3 px-3">Jam Masuk</th>
                    <th className="py-3 px-3">Status Absen</th>
                    <th className="py-3 px-3">Status Verifikasi Admin</th>
                    <th className="py-3 px-4 text-right">Aksi Administrator</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4EAF0]">
                  {paginatedMentorRecords.map(({ mentor, record }) => {
                    const isPending = record && record.verificationStatus === 'pending';
                    const isVerified = record && record.verificationStatus === 'verified';
                    const notCheckedIn = !record || !record.checkInTime;

                    return (
                      <tr key={mentor.id} className="hover:bg-[#F8FAFB]/60 transition">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2.5">
                            <Avatar
                              src={mentor.avatar}
                              name={mentor.name}
                              className="w-8 h-8 rounded-xl object-cover border border-[#E4EAF0] text-[11px]"
                            />
                            <div>
                              <button
                                type="button"
                                onClick={() => setSelectedMentorProfile(mentor)}
                                className="text-left group cursor-pointer"
                                title={`Lihat profil instruktur ${mentor.name}`}
                              >
                                <div className="font-bold text-[#123B59] group-hover:text-[#28618F] group-hover:underline">
                                  {mentor.name}
                                </div>
                                <div className="text-[10px] text-[#6F7F8D] font-mono">
                                  NIP: {mentor.nim} · <span className="text-[#4C83B5] font-sans font-semibold">Profil</span>
                                </div>
                              </button>
                              {record && <div className="mt-1 flex flex-wrap gap-x-2 text-[10px]">
                                <span className="font-bold text-[#28618F]">{record.workMode || 'WFO'}</span>
                                {(record.checkInCoordinates || record.coordinates) && (
                                  <a
                                    className="text-[#28618F] hover:underline"
                                    target="_blank"
                                    rel="noreferrer"
                                    href={`https://www.google.com/maps?q=${(record.checkInCoordinates || record.coordinates)!.lat},${(record.checkInCoordinates || record.coordinates)!.lng}`}
                                  >
                                    Check-in Maps
                                  </a>
                                )}
                                {record.checkOutCoordinates && (
                                  <a
                                    className="text-[#28618F] hover:underline"
                                    target="_blank"
                                    rel="noreferrer"
                                    href={`https://www.google.com/maps?q=${record.checkOutCoordinates.lat},${record.checkOutCoordinates.lng}`}
                                  >
                                    Check-out Maps
                                  </a>
                                )}
                                {record.photoUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewRecord(record)}
                                    className="text-[#4C83B5] font-semibold hover:underline cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <Camera className="w-3 h-3" />
                                    <span>Foto Absen</span>
                                  </button>
                                )}
                              </div>}
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-3 font-semibold text-[#123B59]">
                          <button
                            type="button"
                            onClick={() => setSelectedMentorProfile(mentor)}
                            className="text-left text-[#28618F] hover:underline cursor-pointer"
                            title={`Lihat profil instruktur ${mentor.name}`}
                          >
                            {mentor.kejuruanName || '-'}
                          </button>
                        </td>

                        <td className="py-3.5 px-3 font-mono text-[#123B59] tabular-nums">
                          {record?.checkInTime ? `${record.checkInTime} WIB` : (
                            <span className="text-[#6F7F8D] italic">{isHoliday ? 'Hari Libur' : 'Belum hadir'}</span>
                          )}
                        </td>

                        <td className="py-3.5 px-3">
                          {record ? (
                            <span
                              className={`rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${
                                record.status === 'hadir'
                                  ? 'bg-[#EAF2F8] text-[#28618F]'
                                  : record.status === 'terlambat'
                                  ? 'bg-[#FFF5E6] text-[#C05621]'
                                  : record.status === 'izin' || record.status === 'sakit'
                                  ? 'bg-[#EEF5FA] text-[#4C83B5]'
                                  : 'bg-[#FCF3F6] text-[#B84469]'
                              }`}
                            >
                              {record.status}
                            </span>
                          ) : (
                            <span className="inline-flex whitespace-nowrap rounded-lg px-2 py-1 text-[10px] font-bold bg-[#F4F6F8] text-[#6F7F8D]">
                              {isHoliday ? 'Hari Libur' : 'Belum Absen'}
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-3">
                          {notCheckedIn ? (
                            <span className="text-[#6F7F8D] text-[11px]">{isHoliday ? 'Tidak diperlukan' : 'Menunggu Check-In'}</span>
                          ) : isPending ? (
                            <span className="inline-flex items-center gap-1 font-bold text-[10px] bg-[#FFF5E6] text-[#C05621] px-2.5 py-1 rounded-full border border-amber-200">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>Menunggu Verifikasi Admin</span>
                            </span>
                          ) : isVerified ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 text-[#28618F] bg-[#EAF2F8] font-bold text-[10px] px-2.5 py-1 rounded-full">
                                <CheckCircle2 className="w-3 h-3 shrink-0 text-[#4C83B5]" />
                                <span>{record ? getVerificationStatusLabel(record) : 'Terverifikasi'}</span>
                              </span>
                              {record && (
                                <div className="text-[10px] text-[#6F7F8D] truncate">
                                  Metode: {getVerificationMethodLabel(record)}
                                </div>
                              )}
                              {record?.verifiedBy && (
                                <div className="text-[10px] text-[#6F7F8D] truncate">
                                  Oleh: {record.verifiedBy}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#B84469] font-bold text-[11px]">Ditolak</span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {isPending && record && (
                              <button
                                type="button"
                                onClick={() => handleVerifyMentor(record.id, mentor.name)}
                                className="px-3 py-1.5 rounded-xl bg-[#123B59] hover:bg-[#0D2F47] text-white font-bold text-xs transition cursor-pointer flex items-center gap-1 shadow-xs"
                                title="Setujui Kehadiran Mentor"
                              >
                                <Check className="w-3 h-3" />
                                <span>Verifikasi</span>
                              </button>
                            )}

                            {!isHoliday && <>
                            {/* Quick Select Status Badges */}
                            <button
                              type="button"
                              onClick={() => handleSetMentorStatus(mentor.id, record?.id, 'hadir')}
                              className={`w-6 h-6 rounded-lg text-[10px] font-bold transition cursor-pointer flex items-center justify-center ${
                                record?.status === 'hadir' && isVerified
                                  ? 'bg-[#EAF2F8] text-[#28618F] ring-1 ring-[#4C83B5]'
                                  : 'text-[#6F7F8D] hover:bg-[#F4F6F8]'
                              }`}
                              title="Tandai Hadir"
                            >
                              H
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetMentorStatus(mentor.id, record?.id, 'terlambat')}
                              className={`w-6 h-6 rounded-lg text-[10px] font-bold transition cursor-pointer flex items-center justify-center ${
                                record?.status === 'terlambat' && isVerified
                                  ? 'bg-[#FFF5E6] text-[#C05621] ring-1 ring-amber-400'
                                  : 'text-[#6F7F8D] hover:bg-[#F4F6F8]'
                              }`}
                              title="Tandai Terlambat"
                            >
                              T
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetMentorStatus(mentor.id, record?.id, 'izin')}
                              className={`w-6 h-6 rounded-lg text-[10px] font-bold transition cursor-pointer flex items-center justify-center ${
                                record?.status === 'izin' && isVerified
                                  ? 'bg-[#EEF5FA] text-[#4C83B5] ring-1 ring-[#4C83B5]'
                                  : 'text-[#6F7F8D] hover:bg-[#F4F6F8]'
                              }`}
                              title="Tandai Izin"
                            >
                              I
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetMentorStatus(mentor.id, record?.id, 'sakit')}
                              className={`w-6 h-6 rounded-lg text-[10px] font-bold transition cursor-pointer flex items-center justify-center ${
                                record?.status === 'sakit' && isVerified
                                  ? 'bg-[#EEF5FA] text-[#4C83B5] ring-1 ring-[#4C83B5]'
                                  : 'text-[#6F7F8D] hover:bg-[#F4F6F8]'
                              }`}
                              title="Tandai Sakit"
                            >
                              S
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetMentorStatus(mentor.id, record?.id, 'alpha')}
                              className={`w-6 h-6 rounded-lg text-[10px] font-bold transition cursor-pointer flex items-center justify-center ${
                                record?.status === 'alpha' && isVerified
                                  ? 'bg-[#FCF3F6] text-[#B84469] ring-1 ring-[#D95B83]'
                                  : 'text-[#6F7F8D] hover:bg-[#F4F6F8]'
                              }`}
                              title="Tandai Alpha"
                            >
                              A
                            </button>
                            </>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={currentMentorPage}
              totalPages={mentorTotalPages}
              totalItems={mentorTodayRecords.length}
              pageSize={mentorPageSize}
              startIndex={mentorStartIndex}
              itemLabel="mentor"
              onPageChange={setMentorPage}
              onPageSizeChange={setMentorPageSize}
            />
          </div>
        </div>
      )}

      {/* VIEW 2: MONITORING PESERTA (TRAINEES) */}
      {activeAdminView === 'trainees' && (
        <div className="space-y-6">
          {/* Laporan absensi peserta */}
          {absenceReports.length > 0 && (
            <section className="surface rounded-2xl border border-[#E4EAF0] p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5] uppercase">LAPORAN PESERTA</p>
                  <h2 className="text-base font-bold text-[#123B59]">Laporan Absensi & Kendala</h2>
                  <p className="mt-0.5 text-xs text-[#6F7F8D]">
                    Peserta yang tidak sempat presensi dapat melapor. Tinjau laporan, lalu koreksi status bila disetujui.
                  </p>
                </div>
                <span className="rounded-full bg-[#FCF3F6] px-3 py-1 text-xs font-bold text-[#B84469]">
                  {absenceReports.filter(report => report.status === 'open').length} menunggu
                </span>
              </div>

              <div className="mt-3 space-y-2">
                {[...absenceReports]
                  .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)))
                  .slice(0, 8)
                  .map(report => (
                    <div key={report.id} className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#123B59]">
                            {report.userName}{' '}
                            <span className="font-mono text-[10px] text-[#6F7F8D]">{report.userNim}</span>
                          </p>
                          <p className="text-[11px] text-[#6F7F8D]">
                            {formatIndonesianDate(report.date)} · dikirim {report.submittedAt}
                          </p>
                          <p className="mt-1 text-xs text-[#123B59]">{report.reason}</p>
                          {report.reviewedBy && (
                            <p className="mt-1 text-[10px] text-[#6F7F8D]">
                              Ditinjau: {report.reviewedBy}
                              {report.reviewedAt ? ` · ${report.reviewedAt}` : ''}
                              {report.reviewNotes ? ` · ${report.reviewNotes}` : ''}
                            </p>
                          )}
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                            report.status === 'open'
                              ? 'bg-[#FFF5E6] text-[#C05621]'
                              : report.status === 'resolved'
                                ? 'bg-[#E7F6EE] text-[#1F7A4D]'
                                : 'bg-[#F4F6F8] text-[#6F7F8D]'
                          }`}
                        >
                          {report.status === 'open' ? 'Menunggu' : report.status === 'resolved' ? 'Ditindaklanjuti' : 'Ditutup'}
                        </span>
                      </div>

                      {report.status === 'open' && (
                        <>
                          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              value={absenceReviewNotes[report.id] || ''}
                              onChange={event => setAbsenceReviewNotes(prev => ({ ...prev, [report.id]: event.target.value }))}
                              placeholder="Catatan tindak lanjut (opsional)"
                              className="flex-1 rounded-lg border border-[#E4EAF0] bg-white px-3 py-2 text-[11px] text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                            />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleReviewAbsenceReport(report.id, 'resolved')}
                                className="rounded-lg bg-[#123B59] hover:bg-[#0D2F47] px-2.5 py-1.5 text-[10px] font-bold text-white transition cursor-pointer"
                              >
                                Tindak Lanjuti
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReviewAbsenceReport(report.id, 'dismissed')}
                                className="rounded-lg border border-[#E4EAF0] bg-white hover:bg-[#F4F6F8] px-2.5 py-1.5 text-[10px] font-bold text-[#6F7F8D] transition cursor-pointer"
                              >
                                Tutup
                              </button>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const target = users.find(user => user.id === report.userId) || null;
                              setCorrectingTrainee(target);
                              setCorrectingDate(report.date);
                              setCorrectingStatus('hadir');
                              setCorrectionReasonText(report.reason);
                            }}
                            className="mt-2 text-[11px] font-bold text-[#28618F] hover:underline cursor-pointer"
                          >
                            Koreksi presensi tanggal ini
                          </button>
                        </>
                      )}
                    </div>
                  ))}
              </div>
            </section>
          )}

          {/* Trainee Metrics Overview */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#6F7F8D] uppercase tracking-wider block">
                Total Peserta Pelatihan
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#123B59]">
                  {traineeMetrics.totalTrainees}
                </span>
                <span className="text-xs text-[#6F7F8D]">siswa</span>
              </div>
            </article>

            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#4C83B5] uppercase tracking-wider block">
                Tingkat Kehadiran
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#4C83B5]">
                  {isHoliday ? 'Libur' : `${traineeMetrics.attendanceRate}%`}
                </span>
                {!isHoliday && <span className="text-xs text-[#6F7F8D]">
                  ({traineeMetrics.totalHadir}/{traineeMetrics.totalTrainees})
                </span>}
              </div>
            </article>

            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#4C83B5] uppercase tracking-wider block">
                Hadir Tepat / Terlambat
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#28618F]">
                  {traineeMetrics.hadirTepat}
                </span>
                <span className="text-xs font-mono text-[#C05621]">/ {traineeMetrics.terlambat} T</span>
              </div>
            </article>

            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#D95B83] uppercase tracking-wider block">
                Izin / Sakit / Belum
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#4C83B5]">
                  {traineeMetrics.izin + traineeMetrics.sakit}
                </span>
                <span className="text-xs text-[#6F7F8D]">/ {traineeMetrics.belumAbsen} belum</span>
              </div>
            </article>

            <article className="surface soft-hover rounded-2xl p-4 sm:p-5 border border-[#E4EAF0]">
              <span className="text-[10px] font-bold text-[#7A4FB0] uppercase tracking-wider block">
                Laporan Hari Ini
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-bold tabular-nums text-[#7A4FB0]">
                  {dailyReportMetrics.total}
                </span>
                <span className="text-xs text-[#6F7F8D]">
                  masuk · {dailyReportMetrics.pending} menunggu
                </span>
              </div>
              <div className="mt-1 text-[10px] text-[#6F7F8D]">
                {dailyReportMetrics.approved} disetujui · {dailyReportMetrics.rejected} revisi
              </div>
            </article>
          </div>

          {/* Kejuruan Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {kejuruanStats.map(stat => {
              const programMentor = findMentorForProgram(stat.kejuruan);
              const mentorLabel = getProgramMentorLabel(stat.kejuruan.name);

              return (
                <div
                  key={stat.kejuruan.id}
                  onClick={() => setSelectedKejuruanFilter(stat.kejuruan.id)}
                  className={`p-3.5 rounded-2xl border transition cursor-pointer soft-hover ${
                    selectedKejuruanFilter === stat.kejuruan.id
                      ? 'border-[#4C83B5] bg-[#EAF2F8]'
                      : 'border-[#E4EAF0] bg-white hover:border-[#A9C7DE]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#123B59] truncate">
                      {stat.kejuruan.code}
                    </span>
                    <span className="font-bold text-[#4C83B5]">
                      {isHoliday ? 'Libur' : `${stat.rate}%`}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#6F7F8D] truncate mt-1">
                    {stat.kejuruan.name}
                  </div>
                  <div className="text-[10px] text-[#6F7F8D] mt-1">
                    Mentor:{' '}
                    {programMentor ? (
                      <button
                        type="button"
                        onClick={event => {
                          event.stopPropagation();
                          setSelectedMentorProfile(programMentor);
                        }}
                        className="font-bold text-[#28618F] hover:underline cursor-pointer"
                        title={`Lihat profil instruktur ${programMentor.name}`}
                      >
                        {mentorLabel}
                      </button>
                    ) : (
                      <strong className="text-[#123B59]">{mentorLabel}</strong>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Filter & Trainee Attendance Table */}
          <div className="surface rounded-2xl border border-[#E4EAF0] overflow-hidden shadow-sm">
            <div className="p-4 sm:p-5 border-b border-[#E4EAF0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5] uppercase">
                  MONITORING GLOBAL
                </p>
                <h2 className="text-base font-bold text-[#123B59]">
                  Monitoring Kehadiran Peserta & Verifikasi Mentor
                </h2>
                <p className="text-xs text-[#6F7F8D] mt-0.5">
                  Diverifikasi langsung oleh instruktur mentor masing-masing kejuruan.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs font-bold text-[#123B59]">Filter Kejuruan:</label>
                <select
                  value={selectedKejuruanFilter}
                  onChange={e => setSelectedKejuruanFilter(e.target.value)}
                  className="text-xs py-2 px-3 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-semibold outline-none focus:border-[#4C83B5]"
                >
                  <option value="all">Semua Kejuruan</option>
                  {kejuruanList.filter(kj => kj.category === 'Smart Creative').map(kj => (
                    <option key={`${kj.id}-group`} value={kj.id}>SCR - Semua Smart Creative</option>
                  ))}
                  {getKejuruanFilterOptions(kejuruanList).map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4EAF0] text-[#6F7F8D] text-[10px] font-bold tracking-wide uppercase bg-[#F8FAFB]">
                    <th className="py-3 px-4">Nama Peserta</th>
                    <th className="py-3 px-3">Kejuruan</th>
                    <th className="py-3 px-3">Jam Masuk</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Status Verifikasi</th>
                    <th className="py-3 px-4">Catatan</th>
                    <th className="py-3 px-4 text-right">Aksi Admin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4EAF0]">
                  {trainees
                    .filter(t => matchesKejuruanFilter(selectedKejuruanFilter, kejuruanList, t.kejuruanId, t.kejuruanName))
                    .map(trainee => {
                      const record = traineeTodayRecords.find(r => r.userId === trainee.id);
                      const isPending = record && record.verificationStatus === 'pending';
                      const isVerified = record && record.verificationStatus === 'verified';

                      return (
                        <tr key={trainee.id} className="hover:bg-[#F8FAFB]/60 transition">
                          <td className="py-3 px-4">
                              <button
                                type="button"
                                onClick={() => setSelectedTraineeProfile(trainee)}
                                className="flex items-center gap-2.5 text-left group cursor-pointer"
                                title="Klik untuk melihat profil lengkap & semua data peserta"
                              >
                                <Avatar
                                  src={trainee.avatar}
                                  name={trainee.name}
                                  className="w-7 h-7 rounded-xl object-cover border border-[#E4EAF0] group-hover:border-[#4C83B5] transition text-[10px]"
                                />
                                <div>
                                  <div className="font-bold text-[#123B59] group-hover:text-[#28618F] group-hover:underline">
                                    {trainee.name}
                                  </div>
                                  <div className="text-[10px] text-[#6F7F8D] font-mono">
                                    {trainee.nim} · <span className="text-[#4C83B5] font-sans font-semibold">Profil</span>
                                  </div>
                                </div>
                              </button>
                              <div className="pl-9.5">
                                {record && <div className="mt-1 flex flex-wrap gap-x-2 text-[10px]">
                                  <span className="font-bold text-[#28618F]">{record.workMode || 'WFO'}</span>
                                  {(record.checkInCoordinates || record.coordinates) && <a className="text-[#28618F] hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${(record.checkInCoordinates || record.coordinates)!.lat},${(record.checkInCoordinates || record.coordinates)!.lng}`}>Check-in Maps</a>}
                                  {record.checkOutCoordinates && <a className="text-[#28618F] hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${record.checkOutCoordinates.lat},${record.checkOutCoordinates.lng}`}>Check-out Maps</a>}
                                  {record.photoUrl && (
                                    <button
                                      type="button"
                                      onClick={() => setPreviewRecord(record)}
                                      className="text-[#4C83B5] font-semibold hover:underline cursor-pointer inline-flex items-center gap-1"
                                    >
                                      <Camera className="w-3 h-3" />
                                      <span>Foto Absen</span>
                                    </button>
                                  )}
                                </div>}
                              </div>
                          </td>

                          <td className="py-3 px-3 font-medium text-[#123B59]">
                            {trainee.kejuruanName?.split(' ')[0] || '-'}
                          </td>

                          <td className="py-3 px-3 font-mono text-[#123B59] tabular-nums">
                            {record?.checkInTime ? `${record.checkInTime} WIB` : '-'}
                          </td>

                          <td className="py-3 px-3">
                            {record ? (
                              <span
                                className={`rounded-full px-2.5 py-1 text-[10px] font-bold capitalize ${
                                  record.status === 'hadir'
                                    ? 'bg-[#EAF2F8] text-[#28618F]'
                                    : record.status === 'terlambat'
                                    ? 'bg-[#FFF5E6] text-[#C05621]'
                                    : record.status === 'izin' || record.status === 'sakit'
                                    ? 'bg-[#EEF5FA] text-[#4C83B5]'
                                    : 'bg-[#FCF3F6] text-[#B84469]'
                                }`}
                              >
                                {record.status}
                              </span>
                            ) : (
                              <span className="rounded-full px-2.5 py-1 text-[10px] font-bold bg-[#F4F6F8] text-[#6F7F8D]">
                                Belum Presensi
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3">
                            {record ? (
                              isPending ? (
                                <span className="text-[#C05621] bg-[#FFF5E6] font-bold text-[10px] px-2.5 py-1 rounded-full flex items-center gap-1 w-fit">
                                  <Clock className="w-3 h-3 shrink-0" />
                                  <span>Menunggu Verifikasi Mentor</span>
                                </span>
                              ) : isVerified ? (
                                <div className="space-y-0.5">
                                  <span className="text-[#28618F] bg-[#EAF2F8] font-bold text-[10px] px-2.5 py-1 rounded-full flex items-center gap-1 w-fit">
                                    <CheckCircle2 className="w-3 h-3 shrink-0 text-[#4C83B5]" />
                                    <span>{getVerificationStatusLabel(record)}</span>
                                  </span>
                                  <div className="text-[10px] text-[#6F7F8D] truncate">
                                    Metode: {getVerificationMethodLabel(record)}
                                  </div>
                                  {record.verifiedBy && (
                                    <div className="text-[10px] text-[#6F7F8D] truncate">
                                      Oleh: {record.verifiedBy}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[#B84469] font-bold text-[11px]">Ditolak</span>
                              )
                            ) : (
                              <span className="text-[#6F7F8D] text-[11px]">-</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-[#6F7F8D] text-[11px] truncate max-w-[200px]">
                            {record?.notes || '-'}
                          </td>

                          <td className="py-3 px-4 text-right">
                            {!isHoliday && (
                              <div className="inline-flex items-center gap-1.5">
                                {record && record.verificationStatus !== 'verified' && (
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyTrainee(record.id, trainee.name)}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#123B59] hover:bg-[#0D2F47] text-white font-bold text-[10px] transition cursor-pointer"
                                    title="Verifikasi presensi peserta sebagai Admin"
                                  >
                                    Verifikasi
                                  </button>
                                )}
                                {(!record || record.status !== 'hadir' || record.verificationStatus !== 'verified') && (
                                  <button
                                    type="button"
                                    onClick={() => handleMarkTraineePresent(trainee.id, trainee.name, record?.id)}
                                    className="px-2.5 py-1.5 rounded-lg border border-[#A9C7DE] bg-[#EAF2F8] text-[#28618F] hover:bg-[#DCEBF5] font-bold text-[10px] transition cursor-pointer"
                                    title="Input atau koreksi menjadi hadir; dibebaskan dari penalti keterlambatan"
                                  >
                                    Tandai Hadir
                                  </button>
                                )}
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setCorrectingTrainee(trainee);
                                setCorrectingDate(today);
                                setCorrectingStatus(record?.status || 'hadir');
                                setCorrectionReasonText('');
                              }}
                              className="mt-1.5 w-full rounded-lg border border-[#E4EAF0] bg-white px-2.5 py-1.5 text-[10px] font-bold text-[#28618F] transition hover:bg-[#F8FAFB] cursor-pointer"
                              title="Koreksi status presensi (termasuk tanggal sebelumnya) dengan alasan dan jejak audit"
                            >
                              Koreksi Status
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <AttendancePhotoPreviewModal
        record={previewRecord}
        onClose={() => setPreviewRecord(null)}
      />

      <TraineeProfileModal
        trainee={selectedTraineeProfile}
        onClose={() => setSelectedTraineeProfile(null)}
      />

      <MentorProfileModal
        mentor={selectedMentorProfile}
        onClose={() => setSelectedMentorProfile(null)}
        onOpenTrainee={trainee => {
          setSelectedMentorProfile(null);
          setSelectedTraineeProfile(trainee);
        }}
      />

      {correctingTrainee && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D2F47]/50 p-4"
          onClick={() => setCorrectingTrainee(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">KOREKSI PRESENSI</p>
                <h3 className="mt-1 text-lg font-bold text-[#123B59]">{correctingTrainee.name}</h3>
                <p className="mt-1 text-xs text-[#6F7F8D]">
                  Ubah status presensi pada tanggal yang dipilih. Alasan wajib diisi dan tercatat sebagai jejak audit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCorrectingTrainee(null)}
                className="rounded-lg px-2 py-1 text-xs font-bold text-[#6F7F8D] hover:bg-[#F4F6F8] cursor-pointer"
                aria-label="Tutup"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="correction-date" className="block text-xs font-bold text-[#123B59]">
                  Tanggal
                </label>
                <input
                  id="correction-date"
                  type="date"
                  value={correctingDate}
                  max={today}
                  onChange={event => setCorrectingDate(event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="correction-status" className="block text-xs font-bold text-[#123B59]">
                  Status Baru
                </label>
                <select
                  id="correction-status"
                  value={correctingStatus}
                  onChange={event => setCorrectingStatus(event.target.value as AttendanceStatus)}
                  className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2 text-xs font-semibold text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                >
                  <option value="hadir">Hadir</option>
                  <option value="terlambat">Terlambat</option>
                  <option value="izin">Izin</option>
                  <option value="sakit">Sakit</option>
                  <option value="alpha">Alpha</option>
                </select>
              </div>
            </div>

            <label htmlFor="correction-reason" className="mt-3 block text-xs font-bold text-[#123B59]">
              Alasan Koreksi
            </label>
            <textarea
              id="correction-reason"
              value={correctionReasonText}
              onChange={event => setCorrectionReasonText(event.target.value)}
              rows={4}
              placeholder="Contoh: Peserta sakit dan laporan terlambat diverifikasi."
              className="mt-1.5 w-full resize-none rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
            />

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCorrectingTrainee(null)}
                className="rounded-xl border border-[#E4EAF0] bg-white px-4 py-2.5 text-xs font-bold text-[#6F7F8D] hover:bg-[#F8FAFB] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!correctingTrainee) return;
                  handleCorrectTraineeAttendance(
                    correctingTrainee.id,
                    correctingDate,
                    correctingStatus,
                    correctionReasonText
                  );
                }}
                disabled={!correctionReasonText.trim() || !correctingDate}
                className="rounded-xl bg-[#123B59] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#0D2F47] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              >
                Simpan Koreksi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
