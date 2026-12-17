import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarRange,
  Plus,
  Pencil,
  Trash2,
  Users,
  Search,
  X,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  UserPlus,
  GraduationCap,
  ArrowRightLeft,
  CalendarDays,
  Check,
  Award,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from '../PageHeader';
import { Avatar } from '../Avatar';
import { api } from '../../services/api';
import { Batch, BatchStatus, User } from '../../types';

interface BatchFormState {
  id?: string;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  status: BatchStatus;
}

const localDateString = (date: Date = new Date()) => {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
};

const addDays = (value: string, days: number) => {
  const date = new Date(`${value}T00:00:00`);
  date.setDate(date.getDate() + days);
  return localDateString(date);
};

const statusLabel: Record<BatchStatus, string> = {
  planned: 'Direncanakan',
  aktif: 'Aktif',
  selesai: 'Selesai',
  keluar: 'Keluar',
};

const statusBadgeClass = (status: BatchStatus) => {
  if (status === 'aktif') return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
  if (status === 'selesai') return 'bg-[#EAF2F8] text-[#28618F] border border-[#CFE1EE]';
  if (status === 'keluar') return 'bg-rose-50 text-rose-700 border border-rose-200';
  return 'bg-amber-50 text-amber-700 border border-amber-200';
};

const formatDate = (value?: string) => {
  if (!value) return '-';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
};

const emptyForm = (code: string): BatchFormState => {
  const start = localDateString();
  return {
    code,
    name: `Batch ${code.replace(/^BATCH-/i, '')}`,
    startDate: start,
    endDate: addDays(start, 28),
    status: 'planned',
  };
};

export const BatchManagementView: React.FC = () => {
  const { users, refreshUsers } = useApp();

  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'success' | 'error'>('success');

  const [searchQuery, setSearchQuery] = useState('');
  const [batchForm, setBatchForm] = useState<BatchFormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Batch | null>(null);
  const [manageBatch, setManageBatch] = useState<Batch | null>(null);
  const [addSearch, setAddSearch] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);

  const showToast = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    setToastMessage(message);
    setToastTone(tone);
    window.setTimeout(() => setToastMessage(null), 4500);
  }, []);

  const loadBatches = useCallback(async () => {
    try {
      const result = await api.getBatches();
      if (!result.success) {
        showToast(result.message || 'Gagal memuat daftar batch.', 'error');
        return;
      }
      setBatches(result.batches);
      setManageBatch(previous =>
        previous ? result.batches.find(batch => batch.id === previous.id) || null : null
      );
    } catch (error: any) {
      showToast(error?.message || 'Gagal memuat daftar batch.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const trainees = useMemo(
    () => users.filter(user => user.role === 'trainee'),
    [users]
  );

  const unassignedTrainees = useMemo(
    () => trainees
      .filter(trainee => !trainee.batchId)
      .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [trainees]
  );

  const filteredBatches = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return batches;
    return batches.filter(batch =>
      batch.code.toLowerCase().includes(query) ||
      batch.name.toLowerCase().includes(query) ||
      batch.status.toLowerCase().includes(query)
    );
  }, [batches, searchQuery]);

  const totalEnrolled = useMemo(
    () => batches.reduce((total, batch) => total + batch.enrollmentCount, 0),
    [batches]
  );

  const activeBatches = useMemo(
    () => batches.filter(batch => batch.status === 'aktif').length,
    [batches]
  );

  const nextBatchCode = useMemo(() => {
    const numbers = batches
      .map(batch => Number((batch.code.match(/(\d+)/) || [])[1] || 0))
      .filter(number => Number.isFinite(number));
    const highest = numbers.length ? Math.max(...numbers) : 0;
    return `BATCH-${highest + 1}`;
  }, [batches]);

  const enrolledIdsInManagedBatch = useMemo(
    () => new Set((manageBatch?.enrollments || []).map(enrollment => enrollment.userId)),
    [manageBatch]
  );

  const availableTrainees = useMemo(() => {
    const query = addSearch.trim().toLowerCase();
    return trainees
      .filter(trainee => !enrolledIdsInManagedBatch.has(trainee.id))
      .filter(trainee => {
        if (!query) return true;
        return (
          trainee.name.toLowerCase().includes(query) ||
          trainee.nim.toLowerCase().includes(query) ||
          (trainee.kejuruanName || '').toLowerCase().includes(query) ||
          (trainee.batchName || '').toLowerCase().includes(query)
        );
      })
      .sort((a, b) => {
        const aUnassigned = a.batchId ? 1 : 0;
        const bUnassigned = b.batchId ? 1 : 0;
        if (aUnassigned !== bUnassigned) return aUnassigned - bUnassigned;
        return a.name.localeCompare(b.name, 'id');
      });
  }, [addSearch, enrolledIdsInManagedBatch, trainees]);

  const closeBatchForm = () => {
    if (busy) return;
    setBatchForm(null);
  };

  const openCreateForm = (preset?: { code?: string; name?: string }) => {
    setBatchForm({
      ...emptyForm(nextBatchCode),
      ...(preset?.code ? { code: preset.code } : {}),
      ...(preset?.name ? { name: preset.name } : {}),
    });
  };

  const openEditForm = (batch: Batch) => {
    setBatchForm({
      id: batch.id,
      code: batch.code,
      name: batch.name,
      startDate: batch.startDate,
      endDate: batch.endDate,
      status: batch.status,
    });
  };

  const handleSubmitBatch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!batchForm) return;

    if (!batchForm.code.trim() || !batchForm.name.trim()) {
      showToast('Kode dan nama batch wajib diisi.', 'error');
      return;
    }
    if (batchForm.endDate < batchForm.startDate) {
      showToast('Tanggal selesai tidak boleh sebelum tanggal mulai.', 'error');
      return;
    }

    setBusy(true);
    try {
      const payload = {
        code: batchForm.code.trim().toUpperCase(),
        name: batchForm.name.trim(),
        startDate: batchForm.startDate,
        endDate: batchForm.endDate,
        status: batchForm.status,
      };
      const result = batchForm.id
        ? await api.updateBatch(batchForm.id, payload)
        : await api.createBatch(payload);

      if (!result.success) {
        showToast(result.message || 'Gagal menyimpan batch.', 'error');
        return;
      }

      showToast(result.message);
      setBatchForm(null);
      await loadBatches();
    } catch (error: any) {
      showToast(error?.message || 'Gagal menyimpan batch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBatch = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const result = await api.deleteBatch(deleteTarget.id);
      if (!result.success) {
        showToast(result.message || 'Gagal menghapus batch.', 'error');
        return;
      }
      showToast(result.message);
      setDeleteTarget(null);
      await loadBatches();
      await refreshUsers();
    } catch (error: any) {
      showToast(error?.message || 'Gagal menghapus batch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleSelectedUser = (userId: string) => {
    setSelectedUserIds(previous =>
      previous.includes(userId)
        ? previous.filter(id => id !== userId)
        : [...previous, userId]
    );
  };

  const handleEnrollSelected = async () => {
    if (!manageBatch || !selectedUserIds.length) return;
    setBusy(true);
    try {
      const result = await api.enrollTraineesInBatch(manageBatch.id, selectedUserIds);
      if (!result.success) {
        showToast(result.message || 'Gagal memasukkan peserta ke batch.', 'error');
        return;
      }
      showToast(result.message);
      setSelectedUserIds([]);
      setAddSearch('');
      await loadBatches();
      await refreshUsers();
    } catch (error: any) {
      showToast(error?.message || 'Gagal memasukkan peserta ke batch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEnrollment = async (trainee: User) => {
    if (!manageBatch) return;
    setBusy(true);
    try {
      const result = await api.removeTraineeFromBatch(manageBatch.id, trainee.id);
      if (!result.success) {
        showToast(result.message || 'Gagal mengeluarkan peserta dari batch.', 'error');
        return;
      }
      showToast(`${trainee.name} dikeluarkan dari ${manageBatch.code}.`);
      await loadBatches();
      await refreshUsers();
    } catch (error: any) {
      showToast(error?.message || 'Gagal mengeluarkan peserta dari batch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFinalizeBatch = async (batch: Batch) => {
    if (batch.status !== 'aktif') {
      showToast('Hanya batch berstatus Aktif yang dapat diselesaikan.', 'error');
      return;
    }
    const confirmed = window.confirm(
      `Selesaikan ${batch.code} sekarang?\n\nBatch akan ditandai selesai, presensi dinonaktifkan, rapot dibuat, dan sertifikat penghargaan peserta terbaik diterbitkan otomatis.`
    );
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await api.finalizeBatch(batch.id);
      if (!result.success) {
        showToast(result.message || 'Gagal menyelesaikan batch.', 'error');
        return;
      }
      showToast(result.message);
      await loadBatches();
      await refreshUsers();
    } catch (error: any) {
      showToast(error?.message || 'Gagal menyelesaikan batch.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCloseManage = () => {
    if (busy) return;
    setManageBatch(null);
    setSelectedUserIds([]);
    setAddSearch('');
  };

  return (
    <div className="space-y-6">
      {toastMessage && (
        <div
          className={`fixed bottom-7 left-1/2 z-[70] -translate-x-1/2 rounded-xl px-5 py-3 text-xs font-bold text-white shadow-xl flex items-center gap-2 ${
            toastTone === 'success' ? 'bg-[#0D2F47]' : 'bg-rose-600'
          }`}
        >
          {toastTone === 'success'
            ? <CheckCircle2 className="h-4 w-4 text-[#A9C7DE]" />
            : <AlertTriangle className="h-4 w-4" />}
          <span>{toastMessage}</span>
        </div>
      )}

      <PageHeader
        eyebrow="ADMINISTRASI BATCH PESERTA"
        title="Kelola Batch & Penempatan Peserta"
        description="Buat batch baru, atur periode, dan masukkan peserta yang belum memiliki batch."
      />

      {/* Summary + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid flex-1 grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="surface rounded-2xl border border-[#E4EAF0] px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Total Batch</p>
            <p className="mt-1 text-xl font-extrabold text-[#123B59] tabular-nums">{batches.length}</p>
          </div>
          <div className="surface rounded-2xl border border-[#E4EAF0] px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Batch Aktif</p>
            <p className="mt-1 text-xl font-extrabold text-emerald-600 tabular-nums">{activeBatches}</p>
          </div>
          <div className="surface rounded-2xl border border-[#E4EAF0] px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6F7F8D]">Peserta Terdaftar</p>
            <p className="mt-1 text-xl font-extrabold text-[#28618F] tabular-nums">{totalEnrolled}</p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Belum Ada Batch</p>
            <p className="mt-1 text-xl font-extrabold text-amber-700 tabular-nums">{unassignedTrainees.length}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => openCreateForm()}
          className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#123B59] px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-[#0D2F47]"
        >
          <Plus className="h-4 w-4 text-[#A9C7DE]" />
          <span>Buat Batch</span>
        </button>
      </div>

      {/* Unassigned trainees */}
      <section className="rounded-3xl border border-[#E4EAF0] bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="rounded-xl bg-amber-50 p-2 text-amber-600">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#123B59]">Peserta Belum Memiliki Batch</h2>
              <p className="mt-0.5 text-xs text-[#6F7F8D]">
                {unassignedTrainees.length
                  ? `${unassignedTrainees.length} peserta belum ditempatkan. Buat batch lalu masukkan mereka dari tombol Kelola Peserta.`
                  : 'Semua peserta sudah memiliki batch.'}
              </p>
            </div>
          </div>
          {unassignedTrainees.length > 0 && (
            <button
              type="button"
              onClick={() => openCreateForm()}
              className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2 text-xs font-bold text-[#123B59] transition hover:bg-[#EAF2F8]"
            >
              <UserPlus className="h-4 w-4 text-[#4C83B5]" />
              <span>Buat Batch & Tempatkan</span>
            </button>
          )}
        </div>

        {unassignedTrainees.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {unassignedTrainees.slice(0, 18).map(trainee => (
              <span
                key={trainee.id}
                className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-[11px] font-semibold text-amber-800"
              >
                <Avatar
                  src={trainee.avatar}
                  name={trainee.name}
                  className="h-5 w-5 rounded-full object-cover text-[9px]"
                />
                <span>{trainee.name}</span>
                <span className="font-mono text-[10px] text-amber-600">{trainee.nim}</span>
              </span>
            ))}
            {unassignedTrainees.length > 18 && (
              <span className="inline-flex items-center rounded-full border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-1.5 text-[11px] font-semibold text-[#6F7F8D]">
                +{unassignedTrainees.length - 18} peserta lainnya
              </span>
            )}
          </div>
        )}
      </section>

      {/* Batch list */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#123B59]">Daftar Batch</h2>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6F7F8D]" />
            <input
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
              placeholder="Cari kode atau nama batch..."
              className="w-full rounded-xl border border-[#E4EAF0] bg-white py-2 pl-9 pr-3 text-xs text-[#123B59] outline-none transition focus:border-[#4C83B5]"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-[#E4EAF0] py-12 text-xs font-semibold text-[#6F7F8D]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Memuat data batch...</span>
          </div>
        ) : filteredBatches.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E4EAF0] py-12 text-center">
            <CalendarRange className="mx-auto h-8 w-8 text-[#A9C7DE]" />
            <p className="mt-2 text-xs font-semibold text-[#6F7F8D]">
              {searchQuery ? 'Batch tidak ditemukan.' : 'Belum ada batch. Buat batch pertama Anda.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {filteredBatches.map(batch => (
              <article
                key={batch.id}
                className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-xs transition hover:border-[#A9C7DE]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-[#EAF2F8] px-2 py-0.5 font-mono text-[10px] font-bold text-[#28618F]">
                        {batch.code}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass(batch.status)}`}>
                        {statusLabel[batch.status]}
                      </span>
                    </div>
                    <h3 className="mt-1.5 truncate text-sm font-bold text-[#123B59]">{batch.name}</h3>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#6F7F8D]">
                      <CalendarDays className="h-3.5 w-3.5 text-[#4C83B5]" />
                      <span>{formatDate(batch.startDate)} – {formatDate(batch.endDate)}</span>
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditForm(batch)}
                      className="rounded-lg p-2 text-[#4C83B5] transition hover:bg-[#EAF2F8] hover:text-[#123B59] cursor-pointer"
                      title={`Edit batch ${batch.code}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(batch)}
                      className="rounded-lg p-2 text-rose-500 transition hover:bg-rose-50 cursor-pointer"
                      title={`Hapus batch ${batch.code}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-2 text-center">
                  <div>
                    <p className="text-sm font-extrabold text-[#123B59] tabular-nums">{batch.enrollmentCount}</p>
                    <p className="text-[10px] font-semibold text-[#6F7F8D]">Terdaftar</p>
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-emerald-600 tabular-nums">{batch.activeCount}</p>
                    <p className="text-[10px] font-semibold text-[#6F7F8D]">Aktif</p>
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-[#28618F] tabular-nums">{batch.graduatedCount}</p>
                    <p className="text-[10px] font-semibold text-[#6F7F8D]">Lulus</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setManageBatch(batch);
                    setSelectedUserIds([]);
                    setAddSearch('');
                  }}
                  className="mt-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#123B59] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#0D2F47]"
                >
                  <Users className="h-4 w-4 text-[#A9C7DE]" />
                  <span>Kelola Peserta ({batch.enrollmentCount})</span>
                </button>

                {batch.status === 'aktif' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleFinalizeBatch(batch)}
                    className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700 transition hover:bg-amber-100 disabled:opacity-60"
                    title="Selesaikan batch, buat rapot & sertifikat penghargaan"
                  >
                    <Award className="h-4 w-4" />
                    <span>Selesaikan Batch & Beri Penghargaan</span>
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Create / edit batch modal */}
      {batchForm && createPortal(
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-xs sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={batchForm.id ? 'Edit batch' : 'Buat batch baru'}
          onClick={closeBatchForm}
        >
          <form
            onSubmit={handleSubmitBatch}
            onClick={event => event.stopPropagation()}
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#E4EAF0] bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#123B59] to-[#28618F] px-5 py-4 text-white">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#A9C7DE]">
                  {batchForm.id ? 'PERBARUI DATA BATCH' : 'BATCH BARU'}
                </p>
                <h2 className="mt-1 text-lg font-bold">
                  {batchForm.id ? `Edit ${batchForm.code}` : 'Buat Batch Baru'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeBatchForm}
                className="cursor-pointer rounded-xl bg-white/10 p-2 text-white transition hover:bg-white/20"
                aria-label="Tutup form batch"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[11px] font-bold text-[#123B59]">Kode Batch</span>
                  <input
                    value={batchForm.code}
                    onChange={event => setBatchForm(previous => previous ? { ...previous, code: event.target.value.toUpperCase() } : previous)}
                    placeholder="BATCH-6"
                    className="mt-1 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2.5 font-mono text-xs font-bold text-[#123B59] outline-none transition focus:border-[#4C83B5]"
                    required
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-[#123B59]">Nama Batch</span>
                  <input
                    value={batchForm.name}
                    onChange={event => setBatchForm(previous => previous ? { ...previous, name: event.target.value } : previous)}
                    placeholder="Batch 6"
                    className="mt-1 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2.5 text-xs font-semibold text-[#123B59] outline-none transition focus:border-[#4C83B5]"
                    required
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-[#123B59]">Tanggal Mulai</span>
                  <input
                    type="date"
                    value={batchForm.startDate}
                    onChange={event => setBatchForm(previous => previous ? { ...previous, startDate: event.target.value } : previous)}
                    className="mt-1 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2.5 text-xs font-semibold text-[#123B59] outline-none transition focus:border-[#4C83B5]"
                    required
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold text-[#123B59]">Tanggal Selesai</span>
                  <input
                    type="date"
                    value={batchForm.endDate}
                    onChange={event => setBatchForm(previous => previous ? { ...previous, endDate: event.target.value } : previous)}
                    className="mt-1 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2.5 text-xs font-semibold text-[#123B59] outline-none transition focus:border-[#4C83B5]"
                    required
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-[11px] font-bold text-[#123B59]">Status Batch</span>
                <select
                  value={batchForm.status}
                  onChange={event => setBatchForm(previous => previous ? { ...previous, status: event.target.value as BatchStatus } : previous)}
                  className="mt-1 w-full cursor-pointer rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2.5 text-xs font-semibold text-[#123B59] outline-none transition focus:border-[#4C83B5]"
                >
                  <option value="planned">Direncanakan</option>
                  <option value="aktif">Aktif</option>
                  <option value="selesai">Selesai</option>
                  <option value="keluar">Keluar</option>
                </select>
              </label>

              <p className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2.5 text-[11px] leading-relaxed text-[#6F7F8D]">
                Batch dengan status <strong className="text-[#123B59]">Aktif</strong> dan periode yang mencakup hari ini
                akan otomatis digunakan saat akun peserta baru dibuat atau diimpor.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#E4EAF0] bg-[#F8FAFB] px-5 py-3">
              <button
                type="button"
                onClick={closeBatchForm}
                className="cursor-pointer rounded-xl border border-[#E4EAF0] bg-white px-4 py-2 text-xs font-bold text-[#6F7F8D] transition hover:bg-[#F8FAFB]"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#123B59] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0D2F47] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>{batchForm.id ? 'Simpan Perubahan' : 'Buat Batch'}</span>
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Manage participants modal */}
      {manageBatch && createPortal(
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-xs sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`Kelola peserta batch ${manageBatch.code}`}
          onClick={handleCloseManage}
        >
          <div
            onClick={event => event.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E4EAF0] bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#123B59] to-[#28618F] px-5 py-4 text-white">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#A9C7DE]">
                  KELOLA PESERTA BATCH
                </p>
                <h2 className="mt-1 flex flex-wrap items-center gap-2 text-lg font-bold">
                  <span>{manageBatch.name}</span>
                  <span className="rounded-lg bg-white/15 px-2 py-0.5 font-mono text-[10px] font-bold">
                    {manageBatch.code}
                  </span>
                </h2>
                <p className="mt-1 text-[11px] text-[#D5E6F4]">
                  {formatDate(manageBatch.startDate)} – {formatDate(manageBatch.endDate)} · {manageBatch.enrollmentCount} peserta terdaftar
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseManage}
                className="cursor-pointer rounded-xl bg-white/10 p-2 text-white transition hover:bg-white/20"
                aria-label="Tutup kelola peserta"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Enrolled list */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                      Peserta Terdaftar
                    </h3>
                    <span className="rounded-full bg-[#EAF2F8] px-2.5 py-1 text-[10px] font-bold text-[#28618F]">
                      {manageBatch.enrollments.length} peserta
                    </span>
                  </div>

                  {manageBatch.enrollments.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-[#E4EAF0] py-10 text-center text-xs italic text-[#6F7F8D]">
                      Belum ada peserta pada batch ini. Tambahkan dari panel sebelah.
                    </p>
                  ) : (
                    <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
                      {manageBatch.enrollments.map(enrollment => (
                        <div
                          key={enrollment.id}
                          className="flex items-center gap-2.5 rounded-xl border border-[#E4EAF0] bg-white p-2.5"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EAF2F8] text-[#28618F]">
                            <GraduationCap className="h-4 w-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-bold text-[#123B59]">{enrollment.userName}</p>
                            <p className="truncate text-[10px] text-[#6F7F8D]">
                              <span className="font-mono">{enrollment.userNim}</span>
                              {enrollment.kejuruanName ? ` · ${enrollment.kejuruanName}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const trainee = users.find(user => user.id === enrollment.userId);
                              if (trainee) void handleRemoveEnrollment(trainee);
                            }}
                            disabled={busy}
                            className="shrink-0 cursor-pointer rounded-lg p-1.5 text-rose-500 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                            title={`Keluarkan ${enrollment.userName} dari batch`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Add participants */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#4C83B5]">
                      Tambah Peserta
                    </h3>
                    <span className="text-[10px] font-semibold text-[#6F7F8D]">
                      {selectedUserIds.length} dipilih
                    </span>
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6F7F8D]" />
                    <input
                      value={addSearch}
                      onChange={event => setAddSearch(event.target.value)}
                      placeholder="Cari nama, NIM, atau kejuruan..."
                      className="w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] py-2 pl-9 pr-3 text-xs text-[#123B59] outline-none transition focus:border-[#4C83B5]"
                    />
                  </div>

                  <div className="max-h-[42vh] space-y-2 overflow-y-auto rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-2">
                    {availableTrainees.length === 0 ? (
                      <p className="py-8 text-center text-xs italic text-[#6F7F8D]">
                        Semua peserta sudah terdaftar pada batch ini.
                      </p>
                    ) : (
                      availableTrainees.map(trainee => {
                        const checked = selectedUserIds.includes(trainee.id);
                        return (
                          <label
                            key={trainee.id}
                            className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 transition ${
                              checked
                                ? 'border-[#4C83B5] bg-[#EAF2F8]'
                                : 'border-[#E4EAF0] bg-white hover:border-[#A9C7DE]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSelectedUser(trainee.id)}
                              className="h-4 w-4 accent-[#28618F]"
                            />
                            <Avatar
                              src={trainee.avatar}
                              name={trainee.name}
                              className="h-8 w-8 rounded-lg border border-[#E4EAF0] object-cover text-[11px]"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-[#123B59]">{trainee.name}</p>
                              <p className="truncate text-[10px] text-[#6F7F8D]">
                                <span className="font-mono">{trainee.nim}</span>
                                {trainee.kejuruanName ? ` · ${trainee.kejuruanName}` : ''}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold ${
                                trainee.batchName
                                  ? 'bg-[#F4F6F8] text-[#6F7F8D]'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {trainee.batchName || 'Belum ada batch'}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedUserIds(
                          availableTrainees
                            .filter(trainee => !trainee.batchId)
                            .map(trainee => trainee.id)
                        )
                      }
                      disabled={!availableTrainees.some(trainee => !trainee.batchId)}
                      className="cursor-pointer text-[11px] font-bold text-[#4C83B5] transition hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Pilih semua yang belum punya batch
                    </button>
                    <button
                      type="button"
                      onClick={handleEnrollSelected}
                      disabled={busy || selectedUserIds.length === 0}
                      className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#123B59] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#0D2F47] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5 text-[#A9C7DE]" />}
                      <span>Tambahkan {selectedUserIds.length || ''} Peserta</span>
                    </button>
                  </div>
                </section>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E4EAF0] bg-[#F8FAFB] px-5 py-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#6F7F8D]">
                <ArrowRightLeft className="h-3.5 w-3.5 text-[#4C83B5]" />
                Peserta yang sudah punya batch lain akan dipindahkan ke batch ini.
              </span>
              <button
                type="button"
                onClick={handleCloseManage}
                className="cursor-pointer rounded-xl border border-[#E4EAF0] bg-white px-4 py-2 text-xs font-bold text-[#123B59] transition hover:bg-[#F8FAFB]"
              >
                Selesai
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Delete confirmation */}
      {deleteTarget && createPortal(
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-xs sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`Hapus batch ${deleteTarget.code}`}
          onClick={() => !busy && setDeleteTarget(null)}
        >
          <div
            onClick={event => event.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E4EAF0] bg-white shadow-2xl"
          >
            <div className="flex items-start gap-3 p-5">
              <span className="rounded-xl bg-rose-50 p-2.5 text-rose-600">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#123B59]">Hapus {deleteTarget.code}?</h3>
                <p className="mt-1 text-xs leading-relaxed text-[#6F7F8D]">
                  Batch <strong className="text-[#123B59]">{deleteTarget.name}</strong> akan dihapus permanen.
                  Batch yang masih memiliki peserta tidak dapat dihapus.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[#E4EAF0] bg-[#F8FAFB] px-5 py-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={busy}
                className="cursor-pointer rounded-xl border border-[#E4EAF0] bg-white px-4 py-2 text-xs font-bold text-[#6F7F8D] transition hover:bg-[#F8FAFB] disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteBatch}
                disabled={busy}
                className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                <span>Hapus Batch</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
