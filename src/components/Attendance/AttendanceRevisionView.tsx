import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  LoaderCircle,
  PenLine,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { api } from '../../services/api';
import { AttendanceRevisionRequest, AttendanceStatus } from '../../types';
import { promptCancelApprovalReason } from '../../utils/cancelApproval';
import { PageHeader } from '../PageHeader';

const STATUS_OPTIONS: AttendanceStatus[] = ['hadir', 'terlambat', 'izin', 'sakit', 'alpha'];

const statusBadge = (status: string) => {
  switch (status) {
    case 'hadir':
      return 'bg-[#EAF2F8] text-[#28618F]';
    case 'terlambat':
      return 'bg-[#FFF5E6] text-[#C05621]';
    case 'izin':
    case 'sakit':
      return 'bg-[#EEF5FA] text-[#4C83B5]';
    case 'alpha':
      return 'bg-[#FCF3F6] text-[#B84469]';
    default:
      return 'bg-[#F4F6F8] text-[#6F7F8D]';
  }
};

const requestBadge = (status: string) => {
  switch (status) {
    case 'approved':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'rejected':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'cancelled':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-amber-50 text-amber-700 border-amber-200';
  }
};

const statusLabel = (status: string) => {
  if (status === 'approved') return 'Disetujui';
  if (status === 'rejected') return 'Ditolak';
  if (status === 'cancelled') return 'Dibatalkan';
  return 'Menunggu Review';
};

export const AttendanceRevisionView: React.FC = () => {
  const { currentUser, setActiveTab } = useApp();
  const isTrainee = currentUser.role === 'trainee';
  const [requests, setRequests] = useState<AttendanceRevisionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    attendanceDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }),
    requestedStatus: 'hadir' as AttendanceStatus,
    reason: '',
  });

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api.getAttendanceRevisions();
      setRequests(result.requests || []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Gagal memuat pengajuan revisi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadRequests(); }, [loadRequests]);

  const visibleRequests = useMemo(
    () => (statusFilter === 'all' ? requests : requests.filter(request => request.status === statusFilter)),
    [requests, statusFilter]
  );

  const pendingCount = requests.filter(request => request.status === 'pending').length;

  const submitRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (form.reason.trim().length < 5) {
      setError('Jelaskan alasan revisi minimal 5 karakter.');
      return;
    }
    setSaving(true);
    try {
      const result = await api.createAttendanceRevision({
        attendanceDate: form.attendanceDate,
        requestedStatus: form.requestedStatus,
        reason: form.reason.trim(),
      });
      setNotice(result.message);
      setForm(previous => ({ ...previous, reason: '' }));
      await loadRequests();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Gagal mengirim pengajuan revisi.');
    } finally {
      setSaving(false);
    }
  };

  const review = async (request: AttendanceRevisionRequest, status: 'approved' | 'rejected') => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await api.reviewAttendanceRevision(
        request.id,
        status,
        reviewNotes[request.id]?.trim() || ''
      );
      setNotice(result.message);
      await loadRequests();
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : 'Gagal menyimpan hasil review.');
    } finally {
      setSaving(false);
    }
  };

  const cancelApproval = async (request: AttendanceRevisionRequest) => {
    const reason = promptCancelApprovalReason(
      `revisi presensi ${request.userName || 'peserta'} tanggal ${request.attendanceDate}`
    );
    if (!reason) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await api.cancelAttendanceRevisionApproval(request.id, reason);
      setNotice(result.message);
      await loadRequests();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : 'Gagal membatalkan persetujuan revisi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="w-full min-w-0 space-y-5">
      <PageHeader
        eyebrow="REVISI PRESENSI"
        title={isTrainee ? 'Ajukan Revisi Presensi' : 'Review Revisi Presensi'}
        description={isTrainee
          ? 'Ajukan koreksi bila status presensi Anda keliru (mis. salah tercatat izin atau tidak tercatat hadir). Pengajuan akan direview mentor/admin.'
          : 'Tinjau pengajuan revisi dari peserta. Persetujuan akan memperbarui presensi dan tercatat pada audit log.'}
      />

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">{notice}</div>}

      {!isTrainee && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#D6E3EE] bg-[#F5FAFE] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#28618F] ring-1 ring-[#D6E3EE]">
              <PenLine className="h-4 w-4" />
            </span>
            <div>
              <p className="text-sm font-bold text-[#123B59]">Koreksi langsung tanpa pengajuan</p>
              <p className="mt-0.5 text-[11px] leading-5 text-[#6F7F8D]">
                Buka Rekapitulasi Presensi, tekan tombol <span className="font-bold">Koreksi</span> pada baris peserta,
                lalu pilih tanggal, status baru, dan isi alasan. Perubahan langsung tersimpan pada audit log.
                Untuk batch yang sudah selesai, koreksi hanya dapat dilakukan admin.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('rekap')}
            className="shrink-0 rounded-xl bg-[#123B59] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#0D2F47]"
          >
            Buka Rekapitulasi
          </button>
        </div>
      )}

      {isTrainee && (
        <form onSubmit={submitRequest} className="rounded-2xl border border-[#E4EAF0] bg-white p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF2F8] text-[#28618F]">
              <ClipboardCheck className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 className="font-bold text-[#123B59]">Buat Pengajuan Baru</h2>
              <p className="text-[11px] text-[#6F7F8D]">Hanya untuk tanggal yang sudah berjalan dan memiliki catatan presensi.</p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold text-[#6F7F8D]">Tanggal presensi
              <input
                type="date"
                required
                max={new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })}
                value={form.attendanceDate}
                onChange={event => setForm({ ...form, attendanceDate: event.target.value })}
                className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
              />
            </label>
            <label className="text-xs font-bold text-[#6F7F8D]">Status yang benar
              <select
                value={form.requestedStatus}
                onChange={event => setForm({ ...form, requestedStatus: event.target.value as AttendanceStatus })}
                className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
              >
                {STATUS_OPTIONS.map(status => (
                  <option key={status} value={status}>{status.toUpperCase()}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold text-[#6F7F8D] sm:col-span-1">Alasan revisi
              <input
                type="text"
                required
                maxLength={1000}
                value={form.reason}
                onChange={event => setForm({ ...form, reason: event.target.value })}
                placeholder="Contoh: Sudah check-in tetapi tercatat alpha"
                className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#123B59] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#0D2F47] disabled:opacity-60"
            >
              {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Kirim Pengajuan
            </button>
          </div>
        </form>
      )}

      <div className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: `Semua (${requests.length})` },
              { id: 'pending', label: `Menunggu (${pendingCount})` },
              { id: 'approved', label: 'Disetujui' },
              { id: 'rejected', label: 'Ditolak' },
              { id: 'cancelled', label: 'Dibatalkan' },
            ].map(option => (
              <button
                key={option.id}
                type="button"
                onClick={() => setStatusFilter(option.id)}
                className={`rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
                  statusFilter === option.id ? 'bg-[#123B59] text-white' : 'bg-[#F4F6F8] text-[#6F7F8D] hover:text-[#123B59]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void loadRequests()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4EA] px-3 py-1.5 text-[11px] font-bold text-[#28618F] hover:bg-[#F5FAFE]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Muat ulang
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-[#E4EAF0] bg-white p-10 text-sm font-semibold text-[#6F7F8D]">
          <LoaderCircle className="h-5 w-5 animate-spin" /> Memuat pengajuan...
        </div>
      ) : visibleRequests.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#C7D3DD] bg-white p-10 text-center text-sm text-[#6F7F8D]">
          <ClipboardCheck className="mx-auto mb-2 h-8 w-8 text-[#4C83B5]" />
          {isTrainee ? 'Belum ada pengajuan revisi.' : 'Tidak ada pengajuan revisi pada filter ini.'}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleRequests.map(request => (
            <article key={request.id} className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-[#123B59]">
                      {isTrainee ? `Presensi ${request.attendanceDate}` : request.userName || request.userId}
                    </h3>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${requestBadge(request.status)}`}>
                      {statusLabel(request.status)}
                    </span>
                  </div>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6F7F8D]">
                    <CalendarDays className="h-3.5 w-3.5" />
                    {request.attendanceDate}
                    {!isTrainee && request.userNim ? ` · ${request.userNim}` : ''}
                    {!isTrainee && request.kejuruanName ? ` · ${request.kejuruanName}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] font-bold">
                  <span className={`rounded-md px-2 py-0.5 ${statusBadge(request.currentStatus)}`}>{request.currentStatus.toUpperCase()}</span>
                  <span className="text-[#6F7F8D]">→</span>
                  <span className={`rounded-md px-2 py-0.5 ${statusBadge(request.requestedStatus)}`}>{request.requestedStatus.toUpperCase()}</span>
                </div>
              </div>

              <p className="mt-2 rounded-lg bg-[#F8FAFB] px-3 py-2 text-[11px] leading-5 text-[#6F7F8D]">
                Alasan peserta: {request.reason}
              </p>

              {request.reviewedByName && (
                <p className="mt-1.5 text-[10px] font-medium text-[#6F7F8D]">
                  Direview oleh {request.reviewedByName}{request.reviewNotes ? ` · Catatan: ${request.reviewNotes}` : ''}
                </p>
              )}

              {!isTrainee && currentUser.role === 'admin' && ['approved', 'rejected'].includes(request.status) && (
                <div className="mt-3 flex justify-end border-t border-[#EEF1F4] pt-3">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void cancelApproval(request)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-[11px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Batalkan Persetujuan
                  </button>
                </div>
              )}

              {!isTrainee && request.status === 'pending' && request.requiresAdminReview && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold leading-5 text-amber-700">
                  Batch {request.completedBatchName || 'ini'} sudah selesai. Pengajuan ini wajib direview admin.
                </div>
              )}

              {!isTrainee && request.status === 'pending' && !request.requiresAdminReview && (
                <div className="mt-3 flex flex-col gap-2 border-t border-[#EEF1F4] pt-3 sm:flex-row sm:items-center">
                  <input
                    value={reviewNotes[request.id] || ''}
                    onChange={event => setReviewNotes(previous => ({ ...previous, [request.id]: event.target.value }))}
                    placeholder="Catatan review (opsional)"
                    className="min-w-0 flex-1 rounded-xl border border-[#DCE4EA] px-3 py-2 text-xs font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void review(request, 'approved')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void review(request, 'rejected')}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 px-3 py-2 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Tolak
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
