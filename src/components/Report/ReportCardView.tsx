import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  GraduationCap,
  LoaderCircle,
  RefreshCw,
  Trophy,
  Users,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { api } from '../../services/api';
import { TraineeReportCard } from '../../types';
import { getMentorKejuruanIds } from '../../utils/mentorKejuruan';
import { PageHeader } from '../PageHeader';

const formatDate = (value?: string) => {
  if (!value) return '-';
  const date = new Date(`${value.slice(0, 10)}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
};

const gradeColor = (grade?: string) => {
  switch ((grade || '').toUpperCase()) {
    case 'A':
      return 'bg-emerald-600';
    case 'B':
      return 'bg-[#28618F]';
    case 'C':
      return 'bg-amber-600';
    case 'D':
      return 'bg-rose-600';
    default:
      return 'bg-[#123B59]';
  }
};

type EvaluationSection = 'evaluasi' | 'rapot';

export const ReportCardView: React.FC = () => {
  const { currentUser, users, kejuruanList, attendanceRecords, leaveRequests, missionSubmissions, dailyReports, getUserPoints, getLatePenaltyPoints, getAbsentPenaltyPoints } = useApp();
  const isTrainee = currentUser.role === 'trainee';
  const [activeSection, setActiveSection] = useState<EvaluationSection>('evaluasi');
  const [reportCards, setReportCards] = useState<TraineeReportCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [batchFilter, setBatchFilter] = useState('all');
  const [traineeFilter, setTraineeFilter] = useState('all');
  const [evaluationBatchFilter, setEvaluationBatchFilter] = useState('all');

  const loadReportCards = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api.getReportCards();
      setReportCards(result.reportCards || []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Gagal memuat rapot.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadReportCards(); }, [loadReportCards]);

  const mentorKejuruanIds = currentUser.role === 'mentor' ? getMentorKejuruanIds(currentUser, kejuruanList) : [];

  // Mentor hanya melihat rapot peserta binaannya (kejuruan yang dia pegang).
  // Peserta/admin mengikuti data dari server. Scoping server tetap menjadi
  // batas utama; ini pertahanan kedua di tampilan.
  const scopedCards = useMemo(() => {
    if (currentUser.role !== 'mentor') return reportCards;
    return reportCards.filter(card => {
      if (card.kejuruanId && mentorKejuruanIds.includes(card.kejuruanId)) return true;
      if (currentUser.kejuruanName && card.kejuruanName === currentUser.kejuruanName) return true;
      return false;
    });
  }, [reportCards, currentUser.role, currentUser.kejuruanName, mentorKejuruanIds]);

  const batchOptions = useMemo(
    () => [...new Set(scopedCards.map(card => card.batchName).filter((value): value is string => Boolean(value)))]
      .sort((a, b) => a.localeCompare(b, 'id-ID')),
    [scopedCards]
  );
  const traineeOptions = useMemo(() => {
    const map = new Map<string, string>();
    scopedCards.forEach(card => {
      if (card.traineeId) map.set(card.traineeId, card.traineeName);
    });
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'id-ID'));
  }, [scopedCards]);

  const visibleCards = useMemo(() => scopedCards.filter(card => {
    if (batchFilter !== 'all' && (card.batchName || '') !== batchFilter) return false;
    if (traineeFilter !== 'all' && card.traineeId !== traineeFilter) return false;
    return true;
  }), [scopedCards, batchFilter, traineeFilter]);

  const classAverage = visibleCards.length
    ? Math.round(visibleCards.reduce((total, card) => total + card.finalPoints, 0) / visibleCards.length)
    : 0;
  const averageAttendance = visibleCards.length
    ? Math.round(visibleCards.reduce((total, card) => total + card.attendanceRate, 0) / visibleCards.length)
    : 0;

  const visibleTrainees = useMemo(() => users.filter(u => {
    if (u.role !== 'trainee' || u.status === 'inactive' || u.enrollmentStatus === 'withdrawn') return false;
    if (isTrainee) return u.id === currentUser.id;
    if (currentUser.role === 'mentor') {
      if (u.kejuruanId && mentorKejuruanIds.includes(u.kejuruanId)) return true;
      if (currentUser.kejuruanName && u.kejuruanName === currentUser.kejuruanName) return true;
      return false;
    }
    return true;
  }), [users, isTrainee, currentUser.id, currentUser.role, currentUser.kejuruanName, mentorKejuruanIds]);

  const evaluationBatchOptions = useMemo(() => [...new Set(visibleTrainees.map(u => u.batchName).filter((value): value is string => Boolean(value)))]
    .sort((a, b) => a.localeCompare(b, 'id-ID')), [visibleTrainees]);

  const evaluationRows = useMemo(() => {
    const filtered = visibleTrainees.filter(u => evaluationBatchFilter === 'all' || u.batchName === evaluationBatchFilter);
    return filtered.map(trainee => {
      const records = attendanceRecords.filter(r => r.userId === trainee.id);
      const hadir = records.filter(r => r.status === 'hadir').length;
      const telat = records.filter(r => r.status === 'terlambat').length;
      const izin = records.filter(r => r.status === 'izin').length;
      const sakit = records.filter(r => r.status === 'sakit').length;
      const alpha = records.filter(r => r.status === 'alpha').length;
      const total = records.length;
      const attendanceRate = total > 0 ? Math.round(((hadir + telat) / total) * 100) : 0;
      const approvedSubs = missionSubmissions.filter(s => s.traineeId === trainee.id && s.status === 'approved');
      // Gunakan poin snapshot dari submission, bukan angka katalog yang bisa berubah.
      const missionPoints = approvedSubs.reduce((sum, s) => sum + (Number(s.points) || 0), 0);
      const completedMissions = approvedSubs.length;
      const latePenalty = getLatePenaltyPoints(trainee.id);
      const absentPenalty = getAbsentPenaltyPoints(trainee.id);
      const netPoints = getUserPoints(trainee.id);
      const notes = [
        ...dailyReports.filter(r => r.traineeId === trainee.id && r.reviewNotes).map(r => ({
          date: String(r.date || '').slice(0, 10),
          source: 'Laporan harian',
          text: r.reviewNotes || '',
        })),
        ...missionSubmissions.filter(s => s.traineeId === trainee.id && s.feedback).map(s => ({
          date: String(s.submittedAt || '').slice(0, 10),
          source: `Misi ${s.missionTitle || 'peserta'}`,
          text: s.feedback || '',
        })),
        ...leaveRequests.filter(l => l.userId === trainee.id && l.reviewNotes).map(l => ({
          date: String(l.reviewedAt || '').slice(0, 10) || String(l.startDate || '').slice(0, 10),
          source: `Pengajuan ${l.type === 'sakit' ? 'sakit' : 'izin'}`,
          text: l.reviewNotes || '',
        })),
        ...attendanceRecords.filter(r => r.userId === trainee.id && r.notes).map(r => ({
          date: String(r.date || '').slice(0, 10),
          source: 'Presensi',
          text: r.notes || '',
        })),
      ]
        .filter(note => note.text.trim())
        .sort((a, b) => a.date.localeCompare(b.date));
      return {
        trainee,
        hadir,
        telat,
        izin,
        sakit,
        alpha,
        total,
        attendanceRate,
        missionPoints,
        completedMissions,
        latePenalty,
        absentPenalty,
        netPoints,
        notes: notes.slice(-3).reverse(),
      };
    }).sort((a, b) => b.netPoints - a.netPoints || b.attendanceRate - a.attendanceRate);
  }, [
    visibleTrainees,
    evaluationBatchFilter,
    attendanceRecords,
    missionSubmissions,
    dailyReports,
    leaveRequests,
    getUserPoints,
    getLatePenaltyPoints,
    getAbsentPenaltyPoints,
  ]);

  return (
    <section className="w-full min-w-0 space-y-5">
      <PageHeader
        eyebrow="RAPOT & EVALUASI"
        title={isTrainee ? 'Rapot & Evaluasi Saya' : 'Rapot & Evaluasi Peserta'}
        description={isTrainee
          ? 'Pantau evaluasi kehadiran & misi secara berjalan, lalu lihat rapot akhir saat batch selesai.'
          : 'Pantau evaluasi peserta magang (berjalan) dan rapot akhir batch dalam satu tempat.'}
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveSection('evaluasi')}
          className={`rounded-xl px-4 py-2.5 text-xs font-bold transition ${activeSection === 'evaluasi' ? 'bg-[#123B59] text-white' : 'border border-[#D6E3EE] bg-white text-[#28618F] hover:bg-[#F4F8FB]'}`}
        >
          Evaluasi Peserta
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('rapot')}
          className={`rounded-xl px-4 py-2.5 text-xs font-bold transition ${activeSection === 'rapot' ? 'bg-[#123B59] text-white' : 'border border-[#D6E3EE] bg-white text-[#28618F] hover:bg-[#F4F8FB]'}`}
        >
          Rapot Akhir
        </button>
      </div>

      {activeSection === 'evaluasi' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
            <p className="text-sm font-bold text-[#123B59]">Evaluasi Berjalan per Peserta</p>
            <p className="mt-1 text-xs text-[#6F7F8D]">Ringkasan kehadiran dan progres misi peserta. Gunakan ini untuk memantau perkembangan sebelum rapot akhir batch diterbitkan.</p>
          </div>

          {/* Peserta hanya melihat evaluasinya sendiri, jadi filter batch tidak
              diperlukan. Mentor/admin tetap bisa menyaring lintas batch
              (mentor hanya batch-batch binaannya). */}
          {!isTrainee && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-bold text-[#28618F]">Filter batch:</label>
              <select
                value={evaluationBatchFilter}
                onChange={event => setEvaluationBatchFilter(event.target.value)}
                className="rounded-xl border border-[#DCE4EA] bg-white px-3 py-2 text-xs font-semibold text-[#123B59] outline-none focus:border-[#4C83B5]"
              >
                <option value="all">Semua batch</option>
                {evaluationBatchOptions.map(batch => <option key={batch} value={batch}>{batch}</option>)}
              </select>
            </div>
          )}

          {evaluationRows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#D6E3EE] bg-[#F8FAFB] px-6 py-10 text-center">
              <p className="text-sm font-semibold text-[#123B59]">Belum ada data evaluasi peserta.</p>
              <p className="mt-1 text-xs text-[#6F7F8D]">Data evaluasi akan muncul otomatis ketika sudah ada peserta dan catatan presensi/misi.</p>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {evaluationRows.map(({ trainee, hadir, telat, izin, sakit, alpha, total, attendanceRate, missionPoints, completedMissions, latePenalty, absentPenalty, netPoints, notes }) => (
                <article key={trainee.id} className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[#123B59]">{trainee.name}</p>
                      <p className="mt-0.5 truncate text-[11px] text-[#6F7F8D]">{trainee.kejuruanName || 'Kejuruan belum diatur'}{trainee.batchName ? ` · ${trainee.batchName}` : ''}</p>
                    </div>
                    <span className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-bold text-white ${attendanceRate >= 90 ? 'bg-emerald-600' : attendanceRate >= 75 ? 'bg-[#28618F]' : 'bg-amber-600'}`}>
                      {attendanceRate}% hadir
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-xl bg-[#F8FAFB] px-3 py-2"><span className="block text-[#6F7F8D]">Poin Misi</span><span className="font-bold text-[#123B59]">{missionPoints}</span></div>
                    <div className="rounded-xl bg-[#F8FAFB] px-3 py-2"><span className="block text-[#6F7F8D]">Misi Selesai</span><span className="font-bold text-[#123B59]">{completedMissions}</span></div>
                    <div className="rounded-xl bg-[#F8FAFB] px-3 py-2"><span className="block text-[#6F7F8D]">Hadir/Telat</span><span className="font-bold text-[#123B59]">{hadir}/{telat}</span></div>
                    <div className="rounded-xl bg-[#F8FAFB] px-3 py-2"><span className="block text-[#6F7F8D]">Izin/Sakit/Alpha</span><span className="font-bold text-[#123B59]">{izin}/{sakit}/{alpha}</span></div>
                    <div className="rounded-xl bg-[#F8FAFB] px-3 py-2"><span className="block text-[#6F7F8D]">Penalti Telat</span><span className="font-bold text-[#123B59]">-{latePenalty}</span></div>
                    <div className="rounded-xl bg-[#F8FAFB] px-3 py-2"><span className="block text-[#6F7F8D]">Penalti Tidak Hadir</span><span className="font-bold text-[#123B59]">-{absentPenalty}</span></div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-xl bg-[#F8FAFB] px-3 py-2"><span className="block text-[#6F7F8D]">Poin Bersih</span><span className="font-bold text-[#123B59]">{netPoints}</span></div>
                    <div className="rounded-xl bg-[#F8FAFB] px-3 py-2"><span className="block text-[#6F7F8D]">Total Catatan</span><span className="font-bold text-[#123B59]">{total}</span></div>
                  </div>
                  {notes.length > 0 && (
                    <div className="mt-3 rounded-xl bg-[#F8FAFB] px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Catatan Terakhir</p>
                      <ul className="mt-1 space-y-1">
                        {notes.map((note, index) => (
                          <li key={index} className="text-[11px] leading-4 text-[#6F7F8D]">
                            <span className="font-bold text-[#123B59]">{note.source}</span> {note.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}

          <div className="rounded-2xl border border-[#D6E3EE] bg-[#F4F8FB] px-4 py-3 text-xs text-[#28618F]">
            Catatan: ini adalah evaluasi berjalan. Rapot akhir resmi tetap muncul di tab <button type="button" className="font-bold underline underline-offset-2" onClick={() => setActiveSection('rapot')}>Rapot Akhir</button> setelah batch selesai.
          </div>
        </div>
      )}

      {activeSection === 'rapot' && (<>
      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</div>}

      {!isTrainee && (
        <div className="grid gap-3 sm:grid-cols-3">
          <article className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Jumlah Rapot</span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tabular-nums text-[#123B59]">{visibleCards.length}</span>
              <Users className="h-4 w-4 text-[#4C83B5]" />
            </div>
          </article>
          <article className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Rata-rata Poin Akhir</span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tabular-nums text-[#28618F]">{classAverage}</span>
              <BarChart3 className="h-4 w-4 text-[#4C83B5]" />
            </div>
          </article>
          <article className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Rata-rata Kehadiran</span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tabular-nums text-[#123B59]">{averageAttendance}%</span>
              <GraduationCap className="h-4 w-4 text-[#4C83B5]" />
            </div>
          </article>
        </div>
      )}

      <div className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {!isTrainee && (
            <>
              <select
                value={batchFilter}
                onChange={event => setBatchFilter(event.target.value)}
                className="rounded-xl border border-[#DCE4EA] bg-white px-3 py-2 text-xs font-semibold text-[#123B59] outline-none focus:border-[#4C83B5]"
              >
                <option value="all">Semua batch</option>
                {batchOptions.map(batch => <option key={batch} value={batch}>{batch}</option>)}
              </select>
              <select
                value={traineeFilter}
                onChange={event => setTraineeFilter(event.target.value)}
                className="rounded-xl border border-[#DCE4EA] bg-white px-3 py-2 text-xs font-semibold text-[#123B59] outline-none focus:border-[#4C83B5]"
              >
                <option value="all">Semua peserta</option>
                {traineeOptions.map(trainee => <option key={trainee.id} value={trainee.id}>{trainee.name}</option>)}
              </select>
            </>
          )}
          <button
            type="button"
            onClick={() => void loadReportCards()}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4EA] px-3 py-1.5 text-[11px] font-bold text-[#28618F] hover:bg-[#F5FAFE]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Muat ulang
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-[#E4EAF0] bg-white p-10 text-sm font-semibold text-[#6F7F8D]">
          <LoaderCircle className="h-5 w-5 animate-spin" /> Memuat rapot...
        </div>
      ) : visibleCards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#C7D3DD] bg-white p-10 text-center text-sm text-[#6F7F8D]">
          <BarChart3 className="mx-auto mb-2 h-8 w-8 text-[#4C83B5]" />
          {isTrainee
            ? 'Rapot belum tersedia. Rapot tampil setelah batch Anda selesai dan dievaluasi.'
            : 'Belum ada rapot pada filter ini.'}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {visibleCards.map(card => (
            <article key={card.id} className="rounded-2xl border border-[#E4EAF0] bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#123B59]">{isTrainee ? (card.batchName || 'Rapot Magang') : card.traineeName}</h3>
                  <p className="text-[11px] font-medium text-[#6F7F8D]">
                    {isTrainee ? '' : `${card.batchName || 'Batch'} · `}
                    {formatDate(card.periodStart)} — {formatDate(card.periodEnd)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {card.grade && (
                    <span className={`rounded-lg px-2.5 py-1 text-xs font-bold text-white ${gradeColor(card.grade)}`}>
                      Nilai {card.grade}
                    </span>
                  )}
                  {card.batchRank ? (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-700">
                      <Trophy className="h-3 w-3" /> #{card.batchRank}{card.batchSize ? `/${card.batchSize}` : ''}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border border-[#E4EAF0] bg-[#F8FAFB] px-2 py-1.5">
                  <div className="text-sm font-bold tabular-nums text-[#123B59]">{card.attendanceRate}%</div>
                  <div className="text-[10px] font-semibold text-[#6F7F8D]">Kehadiran</div>
                </div>
                <div className="rounded-lg border border-[#E4EAF0] bg-[#F8FAFB] px-2 py-1.5">
                  <div className="text-sm font-bold tabular-nums text-[#123B59]">{card.finalPoints}</div>
                  <div className="text-[10px] font-semibold text-[#6F7F8D]">Poin Akhir</div>
                </div>
                <div className="rounded-lg border border-[#E4EAF0] bg-[#F8FAFB] px-2 py-1.5">
                  <div className="text-sm font-bold tabular-nums text-[#123B59]">{card.alphaDays}</div>
                  <div className="text-[10px] font-semibold text-[#6F7F8D]">Hari Alpha</div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-medium text-[#6F7F8D]">
                <span>Hadir: <strong className="text-[#123B59]">{card.presentDays}</strong></span>
                <span>Terlambat: <strong className="text-[#123B59]">{card.lateDays}</strong></span>
                <span>Izin: <strong className="text-[#123B59]">{card.leaveDays}</strong></span>
                <span>Sakit: <strong className="text-[#123B59]">{card.sickDays}</strong></span>
                <span>Poin misi: <strong className="text-[#123B59]">{card.missionPoints}</strong></span>
                <span>Penalti Telat: <strong className="text-[#123B59]">{card.latePenaltyPoints}</strong></span>
                <span>Penalti Tidak Hadir: <strong className="text-[#123B59]">{card.absentPenaltyPoints}</strong></span>
              </div>
              {typeof card.payload?.finalScore === 'number' && (
                <p className="mt-1 text-[11px] font-medium text-[#6F7F8D]">
                  Nilai akhir (finalScore): <strong className="text-[#123B59]">{card.payload.finalScore}</strong>
                </p>
              )}

              {card.summary && (
                <p className="mt-3 rounded-lg bg-[#F8FAFB] px-3 py-2 text-[11px] leading-5 text-[#6F7F8D]">{card.summary}</p>
              )}
            </article>
          ))}
        </div>
      )}
      </>
      )}
    </section>
  );
};
