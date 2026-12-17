import React from 'react';
import { X, MapPin, Clock, ExternalLink, ShieldCheck } from 'lucide-react';
import { AttendanceRecord } from '../../types';
import { formatShortDate } from '../../utils/dateUtils';
import { getVerificationMethodLabel, getVerificationStatusLabel } from '../../utils/attendanceVerification';

interface AttendancePhotoPreviewModalProps {
  record: AttendanceRecord | null;
  onClose: () => void;
}

export const AttendancePhotoPreviewModal: React.FC<AttendancePhotoPreviewModalProps> = ({
  record,
  onClose,
}) => {
  if (!record || !record.photoUrl) return null;

  const coords = record.checkInCoordinates || record.coordinates;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Foto Presensi ${record.userName}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-[#E4EAF0] bg-white shadow-2xl overflow-hidden"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E4EAF0] px-4 py-3 bg-[#F8FAFB]">
          <div>
            <p className="text-[10px] font-bold tracking-[.12em] text-[#4C83B5] uppercase">
              BUKTI FOTO PRESENSI · {record.workMode || 'WFO'}
            </p>
            <h3 className="text-sm font-bold text-[#123B59]">
              {record.userName} ({record.userNim})
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6F7F8D] hover:bg-[#E4EAF0] hover:text-[#123B59] transition cursor-pointer"
            aria-label="Tutup pratinjau foto"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="bg-slate-950 flex items-center justify-center max-h-[68vh] overflow-hidden">
          <img
            src={record.photoUrl}
            alt={`Foto presensi ${record.userName}`}
            className="max-h-[68vh] w-full object-contain"
          />
        </div>

        <div className="px-4 py-3 bg-[#F8FAFB] border-t border-[#E4EAF0] space-y-2 text-xs text-[#6F7F8D]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1 font-semibold text-[#123B59]">
                <Clock className="h-3.5 w-3.5 text-[#4C83B5]" />
                <span>
                  {formatShortDate(record.date)} · {record.checkInTime || '-'} WIB
                </span>
              </span>
              {record.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-[#4C83B5]" />
                  <span>{record.location}</span>
                </span>
              )}
            </div>
            {coords && (
              <a
                href={`https://www.google.com/maps?q=${coords.lat},${coords.lng}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-bold text-[#28618F] hover:underline"
              >
                <span>Buka Maps</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1 font-semibold text-[#123B59]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#4C83B5]" />
              <span>{getVerificationStatusLabel(record)}</span>
            </span>
            <span>Metode verifikasi: <span className="font-semibold text-[#123B59]">{getVerificationMethodLabel(record)}</span></span>
            {record.verifiedBy && <span>Oleh: <span className="font-semibold text-[#123B59]">{record.verifiedBy}</span></span>}
          </div>
          {record.earlyLeave && record.earlyLeaveReason && (
            <p className="text-[11px] font-semibold text-amber-700">
              Pulang lebih awal: {record.earlyLeaveReason}
            </p>
          )}
          {record.correctionReason && (
            <p className="text-[11px] font-semibold text-[#28618F]">
              Alasan koreksi: {record.correctionReason}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
