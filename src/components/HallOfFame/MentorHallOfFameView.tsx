import React, { useState } from 'react';
import { Award, CalendarCheck, Crown, History, Info, RotateCcw, Target, Trophy, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { api } from '../../services/api';
import { MentorHallOfFameEntry } from '../../types';
import { PageHeader } from '../PageHeader';
import { Avatar } from '../Avatar';
import { useVisibleInterval } from '../../hooks/useVisibleInterval';

interface MentorHallOfFameViewProps {
  embedded?: boolean;
}

const formatPoints = (value: number) => Number(value.toFixed(1)).toLocaleString('id-ID');

const formatDateTime = (value: string) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const MentorHallOfFameView: React.FC<MentorHallOfFameViewProps> = ({ embedded = false }) => {
  const { currentUser, resetTraineeHallOfFamePoints } = useApp();
  const [rankings, setRankings] = useState<MentorHallOfFameEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isResettingPoints, setIsResettingPoints] = useState(false);
  const [selectedMentor, setSelectedMentor] = useState<MentorHallOfFameEntry | null>(null);

  useVisibleInterval(async () => {
    try {
      const result = await api.getMentorHallOfFame();
      setRankings(result.mentors);
      setLoadError('');
    } catch (error) {
      console.error('Error loading mentor hall of fame:', error);
      setLoadError(error instanceof Error ? error.message : 'Gagal memuat peringkat mentor.');
    } finally {
      setIsLoading(false);
    }
  }, 15000, true);

  const handleResetPoints = async () => {
    if (isResettingPoints) return;
    if (!window.confirm('Nolkan seluruh poin peserta di Hall of Fame? Riwayat submission dan presensi mentor tetap tersimpan.')) return;
    setIsResettingPoints(true);
    try {
      const result = await resetTraineeHallOfFamePoints();
      if (!result.success) {
        window.alert(result.message);
        return;
      }
      window.alert(result.message);
    } finally {
      setIsResettingPoints(false);
    }
  };

  const header = !embedded ? (
    <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <PageHeader
        eyebrow="APRESIASI KINERJA"
        title="Hall of Fame Mentor"
        description="Peringkat mentor dihitung transparan dari poin misi, kehadiran, dan penalti."
      />
      {currentUser.role === 'admin' && (
        <button
          type="button"
          onClick={handleResetPoints}
          disabled={isResettingPoints}
          className="inline-flex items-center justify-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-600 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RotateCcw className={`h-4 w-4 ${isResettingPoints ? 'animate-spin' : ''}`} />
          {isResettingPoints ? 'Mereset Poin...' : 'Reset Poin Peserta'}
        </button>
      )}
    </div>
  ) : null;

  return (
    <div className="space-y-6 animate-fade-in">
      {header}

      <div className="rounded-2xl border border-sky-100 bg-sky-50/70 p-4 text-sm text-[#35556B]">
        <div className="flex items-start gap-3">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
          <div className="space-y-1">
            <p className="font-bold text-[#123B59]">Rumus Hall of Fame Mentor</p>
            <p>
              <span className="font-semibold">Total HOF</span> = (<span className="font-semibold">Skor Misi</span> × 70%) + (<span className="font-semibold">Skor Kehadiran</span> × 30%) − <span className="font-semibold">Penalti</span>.
            </p>
            <p>
              <span className="font-semibold">Poin Misi</span> = Σ(poin submission disetujui ÷ jumlah peserta aktif kejuruan misi). <span className="font-semibold">Skor Misi</span> dinormalisasi 0-100 terhadap poin misi mentor tertinggi.
            </p>
            <p>
              <span className="font-semibold">Skor Kehadiran</span> = persentase hari hadir pada hari kerja (sejak 1 Oktober 2026/tanggal bergabung), tidak menghitung libur, cuti khusus, dan izin/sakit disetujui. <span className="font-semibold">Penalti</span> saat ini 0.
            </p>
          </div>
        </div>
      </div>

      {loadError && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {loadError}
        </div>
      )}

      {isLoading ? (
        <div className="rounded-[2rem] border border-gray-100 bg-white p-10 text-center text-sm font-semibold text-[#6F7F8D] shadow-sm">
          Memuat peringkat mentor...
        </div>
      ) : rankings.length === 0 ? (
        <div className="rounded-[2rem] border border-gray-100 bg-white p-12 text-center shadow-sm">
          <Trophy className="mx-auto mb-4 h-16 w-16 text-gray-200" />
          <h3 className="text-lg font-bold text-[#123B59]">Belum Ada Data Mentor</h3>
          <p className="mt-1 text-sm text-[#6F7F8D]">Peringkat mentor akan muncul setelah data mentor tersedia.</p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            {rankings.slice(0, 3).map((item, index) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setSelectedMentor(item)}
                className="rounded-[2rem] border border-amber-100 bg-white p-6 text-left shadow-sm transition hover:border-amber-200 hover:shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-widest text-amber-500">Rank #{index + 1}</span>
                  {index === 0 ? <Crown className="h-5 w-5 text-amber-500" /> : <Award className="h-5 w-5 text-slate-400" />}
                </div>
                <div className="mt-4 flex items-center gap-3">
                  <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-[#123B59] text-lg font-black text-white">
                    <Avatar src={item.avatar} name={item.name} className="h-full w-full text-lg" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-base font-bold text-[#123B59]">{item.name}</p>
                    <p className="truncate text-sm text-[#6F7F8D]">{item.kejuruanName || 'Belum ada kejuruan'}</p>
                  </div>
                </div>
                <p className="mt-4 text-2xl font-black text-amber-600">{formatPoints(item.totalPoints)} <span className="text-sm font-bold text-amber-500">Pts</span></p>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl bg-emerald-50 px-3 py-2">
                    <p className="font-semibold text-emerald-700">Misi</p>
                    <p className="font-bold text-emerald-800">{formatPoints(item.missionPoints)} poin</p>
                  </div>
                  <div className="rounded-xl bg-sky-50 px-3 py-2">
                    <p className="font-semibold text-sky-700">Kehadiran</p>
                    <p className="font-bold text-sky-800">{formatPoints(item.attendanceRate)}%</p>
                  </div>
                </div>
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-[2rem] border border-gray-100 bg-white shadow-sm">
            <div className="grid grid-cols-12 gap-4 border-b border-gray-100 bg-[#FAFBFC] px-6 py-4 text-xs font-black uppercase tracking-wider text-[#6F7F8D]">
              <div className="col-span-1">Rank</div>
              <div className="col-span-4">Mentor</div>
              <div className="col-span-2 text-right">Misi</div>
              <div className="col-span-2 text-right">Kehadiran</div>
              <div className="col-span-3 text-right">Total HOF</div>
            </div>
            <div className="divide-y divide-gray-50">
              {rankings.map((item, index) => (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => setSelectedMentor(item)}
                  className="grid w-full grid-cols-12 gap-4 px-6 py-4 text-left transition hover:bg-[#FAFBFC]"
                >
                  <div className="col-span-1 font-bold text-[#123B59]">#{index + 1}</div>
                  <div className="col-span-4 min-w-0">
                    <p className="truncate font-bold text-[#123B59]">{item.name}</p>
                    <p className="truncate text-xs text-[#6F7F8D]">{item.kejuruanName || 'Belum ada kejuruan'} • {item.completedMissionsCount} misi disetujui</p>
                  </div>
                  <div className="col-span-2 text-right">
                    <p className="font-bold text-emerald-700">{formatPoints(item.missionPoints)}</p>
                    <p className="text-[11px] text-[#6F7F8D]">Skor {formatPoints(item.missionScore)}</p>
                  </div>
                  <div className="col-span-2 text-right">
                    <p className="font-bold text-sky-700">{formatPoints(item.attendanceRate)}%</p>
                    <p className="text-[11px] text-[#6F7F8D]">Skor {formatPoints(item.attendanceScore)}</p>
                  </div>
                  <div className="col-span-3 text-right">
                    <p className="text-sm font-black text-amber-600">{formatPoints(item.totalPoints)} Pts</p>
                    <p className="text-[11px] text-[#6F7F8D]">Penalti 0</p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {selectedMentor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => setSelectedMentor(null)}>
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-[2rem] bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 px-6 py-5">
              <div className="flex items-center gap-3">
                <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-[#123B59] text-lg font-black text-white">
                  <Avatar src={selectedMentor.avatar} name={selectedMentor.name} className="h-full w-full text-lg" />
                </div>
                <div>
                  <h3 className="text-xl font-black text-[#123B59]">{selectedMentor.name}</h3>
                  <p className="text-sm text-[#6F7F8D]">{selectedMentor.kejuruanName || 'Belum ada kejuruan'} • NIM {selectedMentor.nim}</p>
                </div>
              </div>
              <button type="button" onClick={() => setSelectedMentor(null)} className="rounded-xl p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-6 px-6 py-6">
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-700">Total HOF</p>
                  <p className="mt-1 text-2xl font-black text-amber-700">{formatPoints(selectedMentor.totalPoints)}</p>
                </div>
                <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Poin Misi</p>
                  <p className="mt-1 text-2xl font-black text-emerald-700">{formatPoints(selectedMentor.missionPoints)}</p>
                  <p className="text-xs text-emerald-700">Skor {formatPoints(selectedMentor.missionScore)} / 70</p>
                </div>
                <div className="rounded-2xl border border-sky-100 bg-sky-50 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-sky-700">Kehadiran</p>
                  <p className="mt-1 text-2xl font-black text-sky-700">{formatPoints(selectedMentor.attendanceRate)}%</p>
                  <p className="text-xs text-sky-700">Skor {formatPoints(selectedMentor.attendanceScore)} / 30</p>
                </div>
                <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-gray-600">Penalti</p>
                  <p className="mt-1 text-2xl font-black text-gray-700">0</p>
                  <p className="text-xs text-gray-600">Tidak ada penalti</p>
                </div>
              </div>

              <div className="rounded-2xl border border-[#E4EAF0] bg-[#FAFBFC] p-4 text-sm text-[#35556B]">
                <p className="font-bold text-[#123B59]">Rincian Perhitungan</p>
                <div className="mt-3 space-y-2">
                  <div className="flex items-start justify-between gap-4">
                    <span><span className="font-semibold">Poin Misi</span> = Σ(poin submission disetujui ÷ peserta aktif kejuruan)</span>
                    <span className="font-bold text-emerald-700">{formatPoints(selectedMentor.missionPoints)}</span>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <span><span className="font-semibold">Skor Misi</span> = normalisasi poin misi × 70%</span>
                    <span className="font-bold text-emerald-700">{formatPoints(selectedMentor.missionScore)}</span>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <span><span className="font-semibold">Kehadiran</span> = {selectedMentor.presentDays} hadir / {selectedMentor.totalWorkDays} hari kerja</span>
                    <span className="font-bold text-sky-700">{formatPoints(selectedMentor.attendanceRate)}%</span>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <span><span className="font-semibold">Skor Kehadiran</span> = persentase kehadiran × 30%</span>
                    <span className="font-bold text-sky-700">{formatPoints(selectedMentor.attendanceScore)}</span>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <span><span className="font-semibold">Penalti</span></span>
                    <span className="font-bold text-gray-700">0</span>
                  </div>
                  <div className="flex items-start justify-between gap-4 border-t border-[#E4EAF0] pt-2 font-bold text-[#123B59]">
                    <span>Total HOF = Skor Misi + Skor Kehadiran − Penalti</span>
                    <span className="text-amber-600">{formatPoints(selectedMentor.totalPoints)}</span>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-[#E4EAF0] p-4">
                  <div className="flex items-center gap-2 text-[#123B59]">
                    <Target className="h-4 w-4" />
                    <p className="font-bold">Poin Misi</p>
                  </div>
                  <p className="mt-2 text-sm text-[#6F7F8D]">Poin diperoleh dari submission misi yang disetujui. Nilai per submission adalah poin misi dibagi jumlah peserta aktif pada kejuruan misi saat dihitung.</p>
                  <p className="mt-3 text-sm font-semibold text-[#123B59]">{selectedMentor.completedMissionsCount} submission disetujui • {formatPoints(selectedMentor.missionPoints)} poin misi</p>
                </div>
                <div className="rounded-2xl border border-[#E4EAF0] p-4">
                  <div className="flex items-center gap-2 text-[#123B59]">
                    <CalendarCheck className="h-4 w-4" />
                    <p className="font-bold">Kehadiran</p>
                  </div>
                  <p className="mt-2 text-sm text-[#6F7F8D]">Dihitung dari hari kerja sejak 1 Oktober 2026 atau tanggal bergabung. Hari libur/cuti khusus dan izin/sakit disetujui tidak dihitung sebagai hari kerja aktif.</p>
                  <p className="mt-3 text-sm font-semibold text-[#123B59]">{selectedMentor.presentDays} hadir dari {selectedMentor.totalWorkDays} hari kerja</p>
                </div>
              </div>

              <div>
                <div className="mb-3 flex items-center gap-2 text-[#123B59]">
                  <History className="h-4 w-4" />
                  <p className="font-bold">Riwayat Perubahan Poin Misi</p>
                </div>
                {selectedMentor.pointHistory.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-gray-200 bg-[#FAFBFC] p-4 text-sm text-[#6F7F8D]">
                    Belum ada riwayat perubahan poin misi.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedMentor.pointHistory.map(entry => (
                      <div key={`${entry.id}-${entry.date}`} className="flex items-start justify-between gap-4 rounded-2xl border border-gray-100 bg-[#FAFBFC] px-4 py-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#123B59]">{entry.title}</p>
                          <p className="text-sm text-[#6F7F8D]">{entry.detail}</p>
                          <p className="mt-1 text-xs text-[#8A99A6]">{formatDateTime(entry.date)}</p>
                        </div>
                        <div className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${entry.kind === 'mission_approved' ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-200 text-gray-700'}`}>
                          {entry.kind === 'mission_approved' ? `+${formatPoints(entry.points)}` : '0'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};