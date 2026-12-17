export const INDONESIAN_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export const INDONESIAN_DAYS = [
  'Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'
];

import type { SpecialDayType, WorkCalendarDay } from '../types';

export const WORK_DAYS = [1, 2, 3, 4, 5] as const;

export const SPECIAL_DAY_LABELS: Record<SpecialDayType, string> = {
  'libur': 'Libur',
  'cuti-bersama': 'Cuti Bersama',
  'tanpa-kegiatan': 'Tanpa Kegiatan',
};

// Libur nasional Indonesia 2026 (SKB 3 Menteri). Tetap berlaku sebagai default
// non-hari-kerja meskipun admin belum menambahkannya secara manual.
export const NATIONAL_HOLIDAYS: WorkCalendarDay[] = [
  { date: '2026-01-01', type: 'libur', name: 'Tahun Baru Masehi' },
  { date: '2026-01-16', type: 'libur', name: 'Isra Mikraj Nabi Muhammad SAW' },
  { date: '2026-02-17', type: 'libur', name: 'Tahun Baru Imlek 2577 Kongzili' },
  { date: '2026-03-19', type: 'libur', name: 'Hari Suci Nyepi (Tahun Baru Saka 1948)' },
  { date: '2026-03-21', type: 'libur', name: 'Hari Raya Idul Fitri 1447 H' },
  { date: '2026-03-22', type: 'libur', name: 'Hari Raya Idul Fitri 1447 H' },
  { date: '2026-04-03', type: 'libur', name: 'Wafat Yesus Kristus' },
  { date: '2026-04-05', type: 'libur', name: 'Hari Paskah' },
  { date: '2026-05-01', type: 'libur', name: 'Hari Buruh Internasional' },
  { date: '2026-05-14', type: 'libur', name: 'Kenaikan Yesus Kristus' },
  { date: '2026-05-27', type: 'libur', name: 'Hari Raya Idul Adha 1447 H' },
  { date: '2026-05-31', type: 'libur', name: 'Hari Raya Waisak 2570 BE' },
  { date: '2026-06-01', type: 'libur', name: 'Hari Lahir Pancasila' },
  { date: '2026-06-16', type: 'libur', name: 'Tahun Baru Islam 1448 H' },
  { date: '2026-08-17', type: 'libur', name: 'Hari Kemerdekaan Republik Indonesia' },
  { date: '2026-08-25', type: 'libur', name: 'Maulid Nabi Muhammad SAW' },
  { date: '2026-12-25', type: 'libur', name: 'Hari Raya Natal' },
];

export function mergeSpecialDaysWithNationalHolidays(specialDays?: WorkCalendarDay[] | null): WorkCalendarDay[] {
  const byDate = new Map<string, WorkCalendarDay>();
  for (const day of NATIONAL_HOLIDAYS) byDate.set(day.date, day);
  if (Array.isArray(specialDays)) {
    for (const day of specialDays) {
      const date = String(day?.date || '').slice(0, 10);
      const type = String(day?.type || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !['libur', 'cuti-bersama', 'tanpa-kegiatan'].includes(type)) continue;
      byDate.set(date, { date, type: type as SpecialDayType, name: String(day?.name || '').trim().slice(0, 120) });
    }
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export function getTodayDateString(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function formatIndonesianDate(dateStr: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const year = parseInt(parts[0], 10);
  const monthIdx = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  
  const d = new Date(year, monthIdx, day);
  const dayName = INDONESIAN_DAYS[d.getDay()];
  const monthName = INDONESIAN_MONTHS[monthIdx];
  return `${dayName}, ${day} ${monthName} ${year}`;
}

export function formatShortDate(dateStr: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const day = parts[2];
  const monthIdx = parseInt(parts[1], 10) - 1;
  return `${day} ${INDONESIAN_MONTHS[monthIdx]?.substring(0, 3)}`;
}

export function getCurrentTimeWIB(): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).format(new Date());
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function getDatesForMonth(year: number, month: number): string[] {
  const daysCount = getDaysInMonth(year, month);
  const dates: string[] = [];
  for (let i = 1; i <= daysCount; i++) {
    const dayStr = String(i).padStart(2, '0');
    const monthStr = String(month).padStart(2, '0');
    dates.push(`${year}-${monthStr}-${dayStr}`);
  }
  return dates;
}

export function isWeekend(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const day = date.getDay();
  return day === 0 || day === 6;
}

export function getSpecialDay(dateStr: string, specialDays?: WorkCalendarDay[] | null): WorkCalendarDay | null {
  if (!dateStr) return null;
  const normalizedDate = String(dateStr).slice(0, 10);
  const merged = mergeSpecialDaysWithNationalHolidays(specialDays);
  return merged.find(day => day.date === normalizedDate) || null;
}

export function isSpecialNonWorkingDay(dateStr: string, specialDays?: WorkCalendarDay[] | null): boolean {
  return getSpecialDay(dateStr, specialDays) !== null;
}

/**
 * Apakah tanggal termasuk hari kerja menurut kalender kerja aktif
 * (Senin-Jumat oleh default, atau sesuai rentang `workDays` dari settings).
 * Hari libur/cuti bersama/tanpa kegiatan dianggap bukan hari kerja.
 */
export function isWorkingDay(dateStr: string, workDays?: number[], specialDays?: WorkCalendarDay[] | null): boolean {
  if (!dateStr) return false;
  if (isSpecialNonWorkingDay(dateStr, specialDays)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const day = date.getDay();
  const allowedDays = (workDays && workDays.length ? workDays : [...WORK_DAYS]).map(Number);
  return allowedDays.includes(day);
}
