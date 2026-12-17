import React, { useEffect, useMemo, useState } from 'react';
import { PenLine } from 'lucide-react';
import { AttendanceRecord, AttendanceStatus, User } from '../../types';

interface AttendanceCorrectionModalProps {
  trainee: User;
  initialDate: string;
  initialStatus?: AttendanceStatus;
  maxDate: string;
  canCancelApproval?: boolean;
  records?: AttendanceRecord[];
  onClose: () => void;
  onSubmit: (date: string, status: AttendanceStatus, reason: string) => void;
  onCancelApproval?: (date: string, reason: string) => void;
}

const STATUS_OPTIONS: Array<{ value: AttendanceStatus; label: string }> = [
  { value: 'hadir', label: 'Hadir' },
  { value: 'terlambat', label: 'Terlambat' },
  { value: 'izin', label: 'Izin' },
  { value: 'sakit', label: 'Sakit' },
  { value: 'alpha', label: 'Alpha' },
];

/**
 * Modal koreksi presensi untuk admin dan mentor.
 * Alasan wajib diisi agar setiap perubahan tercatat pada audit log.
 */
export const AttendanceCorrectionModal: React.FC<AttendanceCorrectionModalProps> = ({
  trainee,
  initialDate,
  initialStatus,
  maxDate,
  canCancelApproval,
  records = [],
  onClose,
  onSubmit,
  onCancelApproval,
}) => {
  const [date, setDate] = useState(initialDate);
  const [status, setStatus] = useState<AttendanceStatus>(initialStatus || 'hadir');
  const [reason, setReason] = useState('');

  useEffect(() => {
    setDate(initialDate);
    setStatus(initialStatus || 'hadir');
  }, [initialDate, initialStatus, trainee.id]);

  const selectedRecord = useMemo(
    () => records.find(r => r.userId === trainee.id && String(r.date).slice(0, 10) === date),
    [records, trainee.id, date]
  );
  const currentVerificationStatus = selectedRecord?.verificationStatus;

  const canSubmit = !!date && reason.trim().length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D2F47]/50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Koreksi presensi"
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
              <PenLine className="h-3.5 w-3.5" /> KOREKSI PRESENSI
            </p>
            <h3 className="mt-1 text-lg font-bold text-[#123B59]">{trainee.name}</h3>
            <p className="mt-1 text-xs text-[#6F7F8D]">
              Ubah status presensi pada tanggal yang dipilih. Alasan wajib diisi dan tercatat sebagai jejak audit.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xs font-bold text-[#6F7F8D] hover:bg-[#F4F6F8] cursor-pointer"
            aria-label="Tutup"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="recap-correction-date" className="block text-xs font-bold text-[#123B59]">
              Tanggal
            </label>
            <input
              id="recap-correction-date"
              type="date"
              value={date}
              max={maxDate}
              onChange={event => setDate(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="recap-correction-status" className="block text-xs font-bold text-[#123B59]">
              Status Baru
            </label>
            <select
              id="recap-correction-status"
              value={status}
              onChange={event => setStatus(event.target.value as AttendanceStatus)}
              className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3 py-2 text-xs font-semibold text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
            >
              {STATUS_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
        </div>

        <label htmlFor="recap-correction-reason" className="mt-3 block text-xs font-bold text-[#123B59]">
          Alasan Koreksi
        </label>
        <textarea
          id="recap-correction-reason"
          value={reason}
          onChange={event => setReason(event.target.value)}
          rows={4}
          maxLength={1000}
          placeholder="Contoh: Peserta sudah check-in tetapi tercatat alpha karena kendala jaringan."
          className="mt-1.5 w-full resize-none rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
        />

        {canCancelApproval && currentVerificationStatus && currentVerificationStatus !== 'pending' && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-[11px] font-semibold text-amber-800">
              Status verifikasi saat ini: <span className="font-bold">{currentVerificationStatus === 'verified' ? 'Disetujui' : 'Ditolak'}</span>. Admin dapat membatalkan persetujuan ini (status kembali ke pending, riwayat tetap tercatat) dan peserta akan menerima notifikasi.
            </p>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E4EAF0] bg-white px-4 py-2.5 text-xs font-bold text-[#6F7F8D] hover:bg-[#F8FAFB] cursor-pointer"
          >
            Tutup
          </button>
          {canCancelApproval && currentVerificationStatus && currentVerificationStatus !== 'pending' && onCancelApproval && (
            <button
              type="button"
              onClick={() => {
                const trimmed = reason.trim();
                if (!trimmed) {
                  alert('Isi alasan pembatalan persetujuan terlebih dahulu.');
                  return;
                }
                const ok = window.confirm('Batalkan persetujuan presensi ini? Status akan kembali ke pending dan peserta akan menerima notifikasi.');
                if (!ok) return;
                onCancelApproval(date, trimmed);
              }}
              disabled={reason.trim().length === 0}
              className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              Batalkan Persetujuan
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (!canSubmit) return;
              onSubmit(date, status, reason.trim());
            }}
            disabled={!canSubmit}
            className="rounded-xl bg-[#123B59] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#0D2F47] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            Simpan Koreksi
          </button>
        </div>
      </div>
    </div>
  );
};
