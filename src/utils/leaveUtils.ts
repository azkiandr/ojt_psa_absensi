import { LeaveRequest } from '../types';
import { INDONESIAN_MONTHS, getTodayDateString } from './dateUtils';

const DAY_MS = 86_400_000;

const parseDate = (value: string): number => Date.parse(`${String(value).slice(0, 10)}T00:00:00Z`);

const isWorkday = (timestamp: number): boolean => {
  const day = new Date(timestamp).getUTCDay();
  return day !== 0 && day !== 6;
};

/**
 * Hitung jumlah hari kerja (Senin-Jumat) pada rentang tanggal.
 * Izin setengah hari dihitung 0,5 hari.
 */
export function countLeaveDays(startDate: string, endDate: string, halfDay = false): number {
  if (halfDay) {
    const date = parseDate(startDate);
    return Number.isFinite(date) && isWorkday(date) ? 0.5 : 0;
  }
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  let total = 0;
  for (let cursor = start, guard = 0; cursor <= end && guard < 400; cursor += DAY_MS, guard += 1) {
    if (isWorkday(cursor)) total += 1;
  }
  return total;
}

/** Hitung porsi hari izin pada rentang tanggal yang jatuh di bulan tertentu. */
export function countLeaveDaysInMonthRange(
  startDate: string,
  endDate: string,
  halfDay: boolean,
  year: number,
  month: number
): number {
  const monthStart = Date.UTC(year, month - 1, 1);
  const monthEnd = Date.UTC(year, month, 0);

  if (halfDay) {
    const date = parseDate(startDate);
    if (!Number.isFinite(date) || date < monthStart || date > monthEnd || !isWorkday(date)) return 0;
    return 0.5;
  }

  const start = Math.max(parseDate(startDate), monthStart);
  const end = Math.min(parseDate(endDate), monthEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;

  let total = 0;
  for (let cursor = start, guard = 0; cursor <= end && guard < 400; cursor += DAY_MS, guard += 1) {
    if (isWorkday(cursor)) total += 1;
  }
  return total;
}

/** Hitung porsi hari izin sebuah pengajuan yang jatuh pada bulan tertentu. */
export function countLeaveDaysInMonth(request: LeaveRequest, year: number, month: number): number {
  return countLeaveDaysInMonthRange(request.startDate, request.endDate, Boolean(request.halfDay), year, month);
}

export type LeaveUsageLevel = 'safe' | 'warning' | 'exceeded';

export interface LeaveUsage {
  year: number;
  month: number;
  monthLabel: string;
  maxDays: number;
  approvedDays: number;
  pendingDays: number;
  totalDays: number;
  remainingDays: number;
  projectedRemainingDays: number;
  level: LeaveUsageLevel;
}

const normalizeMaxDays = (value: number | undefined): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 3;
  return Math.min(31, Math.max(0, Math.floor(parsed)));
};

/**
 * Ringkasan pemakaian izin/sakit peserta pada bulan berjalan.
 * Peringatan diberikan jika total pengajuan (disetujui + menunggu) mendekati
 * atau melewati batas maksimal.
 */
export function getLeaveUsage(
  userId: string,
  requests: LeaveRequest[],
  maxDaysPerMonth: number | undefined,
  referenceDate = getTodayDateString(),
  excludeLeaveId?: string
): LeaveUsage {
  const [year, month] = referenceDate.split('-').map(Number);
  const maxDays = normalizeMaxDays(maxDaysPerMonth);
  let approvedDays = 0;
  let pendingDays = 0;

  requests.forEach(request => {
    if (request.userId !== userId) return;
    if (excludeLeaveId && request.id === excludeLeaveId) return;
    if (request.status !== 'approved' && request.status !== 'pending') return;
    const days = countLeaveDaysInMonth(request, year, month);
    if (days <= 0) return;
    if (request.status === 'approved') approvedDays += days;
    else pendingDays += days;
  });

  const totalDays = approvedDays + pendingDays;
  const remainingDays = maxDays - approvedDays;
  const projectedRemainingDays = maxDays - totalDays;
  const level: LeaveUsageLevel = projectedRemainingDays < 0
    ? 'exceeded'
    : projectedRemainingDays <= 1
      ? 'warning'
      : 'safe';

  return {
    year,
    month,
    monthLabel: `${INDONESIAN_MONTHS[month - 1] || ''} ${year}`,
    maxDays,
    approvedDays,
    pendingDays,
    totalDays,
    remainingDays,
    projectedRemainingDays,
    level,
  };
}

export type LeaveConflictCode =
  | 'ACTIVE_PENDING_EXISTS'
  | 'ACTIVE_PENDING_OVERLAP'
  | 'APPROVED_OVERLAP'
  | 'DUPLICATE_PENDING_CONTENT';

export interface LeaveConflict {
  code: LeaveConflictCode;
  existingRequest: LeaveRequest;
  message: string;
}

export function normalizeLeaveReason(value: string): string {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const formatLeaveRangeLabel = (startDate: string, endDate: string): string => {
  const start = String(startDate).slice(0, 10);
  const end = String(endDate).slice(0, 10);
  return end && end !== start ? `${start} s/d ${end}` : start;
};

/**
 * Deteksi pengajuan izin/sakit aktif (pending/approved) yang bertumpuk tanggal
 * atau duplikat konten dengan pengajuan yang sedang dibuat/diubah.
 * Pengajuan berstatus 'cancelled' atau 'rejected' tidak memblokir pengajuan baru.
 */
export function findLeaveConflict(
  requests: LeaveRequest[],
  params: {
    userId: string;
    type: 'izin' | 'sakit';
    startDate: string;
    endDate: string;
    reason?: string;
    excludeId?: string;
    blockAnyPending?: boolean;
  }
): LeaveConflict | null {
  const start = String(params.startDate || '').slice(0, 10);
  const end = String(params.endDate || params.startDate || '').slice(0, 10);
  const normalizedReason = normalizeLeaveReason(params.reason || '');

  const active = requests
    .filter(
      r =>
        r.userId === params.userId &&
        (!params.excludeId || r.id !== params.excludeId) &&
        (r.status === 'pending' || r.status === 'approved')
    )
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      return (b.submittedAt || '').localeCompare(a.submittedAt || '');
    });

  for (const existing of active) {
    const existingStart = String(existing.startDate || '').slice(0, 10);
    const existingEnd = String(existing.endDate || '').slice(0, 10);
    if (start && end && existingStart && existingEnd && !(existingEnd < start || existingStart > end)) {
      const rangeLabel = formatLeaveRangeLabel(existingStart, existingEnd);
      const jenisLabel = existing.type === 'sakit' ? 'sakit' : 'izin';
      if (existing.status === 'pending') {
        return {
          code: 'ACTIVE_PENDING_OVERLAP',
          existingRequest: existing,
          message: `Anda sudah memiliki pengajuan ${jenisLabel} berstatus menunggu verifikasi pada ${rangeLabel}. Ubah pengajuan yang sudah ada daripada membuat pengajuan baru.`,
        };
      }
      return {
        code: 'APPROVED_OVERLAP',
        existingRequest: existing,
        message: `Anda sudah memiliki pengajuan ${jenisLabel} yang telah disetujui pada ${rangeLabel}. Hubungi mentor/admin jika perlu perubahan.`,
      };
    }
  }

  if (normalizedReason.length > 0) {
    for (const existing of active) {
      if (existing.status !== 'pending') continue;
      if (existing.type === params.type && normalizeLeaveReason(existing.reason) === normalizedReason) {
        const rangeLabel = formatLeaveRangeLabel(existing.startDate, existing.endDate);
        const jenisLabel = existing.type === 'sakit' ? 'sakit' : 'izin';
        return {
          code: 'DUPLICATE_PENDING_CONTENT',
          existingRequest: existing,
          message: `Anda sudah memiliki pengajuan ${jenisLabel} dengan alasan serupa yang masih menunggu verifikasi (${rangeLabel}). Silakan ubah pengajuan tersebut daripada membuat pengajuan ganda.`,
        };
      }
    }
  }

  if (params.blockAnyPending) {
    const pending = active.find(r => r.status === 'pending');
    if (pending) {
      const rangeLabel = formatLeaveRangeLabel(pending.startDate, pending.endDate);
      const jenisLabel = pending.type === 'sakit' ? 'sakit' : 'izin';
      return {
        code: 'ACTIVE_PENDING_EXISTS',
        existingRequest: pending,
        message: `Anda masih memiliki pengajuan ${jenisLabel} berstatus menunggu verifikasi (${rangeLabel}). Selesaikan, ubah, atau batalkan pengajuan tersebut sebelum membuat pengajuan baru.`,
      };
    }
  }

  return null;
}
