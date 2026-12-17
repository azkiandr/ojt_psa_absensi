import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from '../PageHeader';
import { ActivitySchedule, ScheduleAudience, ScheduleCategory } from '../../types';
import {
  CalendarDays,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  MapPin,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { formatIndonesianDate, getTodayDateString, INDONESIAN_MONTHS, SPECIAL_DAY_LABELS, mergeSpecialDaysWithNationalHolidays } from '../../utils/dateUtils';
import { exportSchedulesToExcel, exportSchedulesToPDF } from '../../utils/scheduleExportUtils';

const AUDIENCE_OPTIONS: {
  value: ScheduleAudience;
  label: string;
  description: string;
  className: string;
  chipClass: string;
  dotClass: string;
}[] = [
  {
    value: 'peserta',
    label: 'Peserta',
    description: 'Tampil untuk peserta',
    className: 'border-[#BFE7D2] bg-[#E7F6EE] text-[#1F7A4D]',
    chipClass: 'border-l-[#2E9B64] bg-[#E7F6EE] text-[#1F7A4D]',
    dotClass: 'bg-[#2E9B64]',
  },
  {
    value: 'mentor',
    label: 'Mentor',
    description: 'Khusus mentor',
    className: 'border-[#D8CDEE] bg-[#F1ECFA] text-[#63449B]',
    chipClass: 'border-l-[#7C5CBF] bg-[#F1ECFA] text-[#63449B]',
    dotClass: 'bg-[#7C5CBF]',
  },
  {
    value: 'semua',
    label: 'Semua',
    description: 'Peserta & mentor',
    className: 'border-[#C8DCEB] bg-[#EEF5FA] text-[#28618F]',
    chipClass: 'border-l-[#4C83B5] bg-[#EEF5FA] text-[#28618F]',
    dotClass: 'bg-[#4C83B5]',
  },
];

const audienceMeta = (audience: ScheduleAudience | undefined) =>
  AUDIENCE_OPTIONS.find(option => option.value === (audience || 'peserta')) || AUDIENCE_OPTIONS[0];

const CATEGORY_OPTIONS: { value: ScheduleCategory; label: string; className: string }[] = [
  { value: 'pelatihan', label: 'Pelatihan', className: 'bg-[#EAF2F8] text-[#28618F]' },
  { value: 'kegiatan', label: 'Kegiatan', className: 'bg-[#EEF5FA] text-[#4C83B5]' },
  { value: 'evaluasi', label: 'Evaluasi', className: 'bg-amber-50 text-amber-700' },
  { value: 'libur', label: 'Libur', className: 'bg-slate-100 text-slate-600' },
  { value: 'lainnya', label: 'Lainnya', className: 'bg-[#F4F6F8] text-[#6F7F8D]' },
];

const categoryMeta = (category: ScheduleCategory) =>
  CATEGORY_OPTIONS.find(option => option.value === category) || CATEGORY_OPTIONS[1];

const CATEGORY_BORDER: Record<ScheduleCategory, string> = {
  pelatihan: 'border-l-[#28618F]',
  kegiatan: 'border-l-[#4C83B5]',
  evaluasi: 'border-l-amber-500',
  libur: 'border-l-slate-400',
  lainnya: 'border-l-[#B84469]',
};

const WEEKDAY_LABELS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

const toDateKey = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const shiftMonthKey = (monthKey: string, delta: number) => {
  const [year, month] = monthKey.split('-').map(Number);
  const shifted = new Date(year, month - 1 + delta, 1);
  return toDateKey(shifted.getFullYear(), shifted.getMonth() + 1, 1);
};

type CalendarCell = {
  date: string;
  day: number;
  inMonth: boolean;
};

const getCalendarCells = (monthKey: string): CalendarCell[] => {
  const [year, month] = monthKey.split('-').map(Number);
  const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();

  const previousMonth = new Date(year, month - 2, 1);
  const previousYear = previousMonth.getFullYear();
  const previousMonthNumber = previousMonth.getMonth() + 1;
  const daysInPreviousMonth = new Date(previousYear, previousMonthNumber, 0).getDate();

  const nextMonth = new Date(year, month, 1);
  const nextYear = nextMonth.getFullYear();
  const nextMonthNumber = nextMonth.getMonth() + 1;

  const weekCount = Math.ceil((firstWeekday + daysInMonth) / 7);
  const cells: CalendarCell[] = [];

  for (let index = 0; index < weekCount * 7; index += 1) {
    const dayNumber = index - firstWeekday + 1;

    if (dayNumber < 1) {
      const day = daysInPreviousMonth + dayNumber;
      cells.push({
        date: toDateKey(previousYear, previousMonthNumber, day),
        day,
        inMonth: false,
      });
    } else if (dayNumber > daysInMonth) {
      const day = dayNumber - daysInMonth;
      cells.push({
        date: toDateKey(nextYear, nextMonthNumber, day),
        day,
        inMonth: false,
      });
    } else {
      cells.push({
        date: toDateKey(year, month, dayNumber),
        day: dayNumber,
        inMonth: true,
      });
    }
  }

  return cells;
};

const formatTimeRange = (schedule: ActivitySchedule) =>
  `${schedule.startTime}${schedule.endTime ? ` – ${schedule.endTime}` : ''} WIB`;

const relativeDayLabel = (date: string, today: string) => {
  const target = Date.parse(`${date}T00:00:00Z`);
  const current = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(target) || !Number.isFinite(current)) return '';
  const difference = Math.round((target - current) / 86_400_000);
  if (difference < 0) return `${Math.abs(difference)} hari lalu`;
  if (difference === 0) return 'Hari ini';
  if (difference === 1) return 'Besok';
  if (difference <= 7) return `${difference} hari lagi`;
  return '';
};

type ScheduleFormState = {
  title: string;
  description: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  category: ScheduleCategory;
  audience: ScheduleAudience;
  kejuruanId: string;
};

const createEmptyForm = (defaultDate: string, defaultKejuruanId: string): ScheduleFormState => ({
  title: '',
  description: '',
  date: defaultDate,
  startTime: '08:00',
  endTime: '12:00',
  location: '',
  category: 'kegiatan',
  audience: 'peserta',
  kejuruanId: defaultKejuruanId,
});

export const ScheduleView: React.FC = () => {
  const {
    currentUser,
    kejuruanList,
    schedules,
    addSchedule,
    updateSchedule,
    deleteSchedule,
    setActiveTab,
    settings,
  } = useApp();

  const today = getTodayDateString();
  const isManager = currentUser.role === 'admin' || currentUser.role === 'mentor';
  const defaultKejuruanId = isManager && currentUser.role === 'mentor'
    ? currentUser.kejuruanId || ''
    : '';

  const [form, setForm] = useState<ScheduleFormState>(() => createEmptyForm(today, defaultKejuruanId));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [filter, setFilter] = useState<'upcoming' | 'past'>('upcoming');
  const [calendarMonth, setCalendarMonth] = useState(() => today.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState(today);
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState<'excel' | 'pdf' | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const showToast = (message: string) => {
    setToastMessage(message);
    window.setTimeout(() => setToastMessage(null), 3200);
  };

  const sortedSchedules = useMemo(
    () => [...schedules].sort((a, b) =>
      a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)
    ),
    [schedules]
  );

  const upcomingSchedules = useMemo(
    () => sortedSchedules.filter(schedule => schedule.date >= today),
    [sortedSchedules, today]
  );

  const pastSchedules = useMemo(
    () => [...sortedSchedules].filter(schedule => schedule.date < today).reverse(),
    [sortedSchedules, today]
  );

  const visibleSchedules = filter === 'upcoming' ? upcomingSchedules : pastSchedules;

  const stats = useMemo(() => {
    const weekEnd = new Date(`${today}T00:00:00Z`);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);
    const weekEndDate = weekEnd.toISOString().slice(0, 10);
    return {
      upcoming: upcomingSchedules.length,
      today: upcomingSchedules.filter(schedule => schedule.date === today).length,
      thisWeek: upcomingSchedules.filter(schedule => schedule.date <= weekEndDate).length,
    };
  }, [upcomingSchedules, today]);

  const schedulesByDate = useMemo(() => {
    const grouped = new Map<string, ActivitySchedule[]>();
    sortedSchedules.forEach(schedule => {
      const existing = grouped.get(schedule.date) || [];
      existing.push(schedule);
      grouped.set(schedule.date, existing);
    });
    return grouped;
  }, [sortedSchedules]);

  const calendarCells = useMemo(() => getCalendarCells(calendarMonth), [calendarMonth]);

  const calendarLabel = useMemo(() => {
    const [year, month] = calendarMonth.split('-').map(Number);
    return `${INDONESIAN_MONTHS[month - 1]} ${year}`;
  }, [calendarMonth]);

  const specialDayMap = useMemo(() => {
    const map = new Map<string, { type: string; name?: string }>();
    mergeSpecialDaysWithNationalHolidays(settings.specialDays).forEach(day => {
      if (day?.date) map.set(String(day.date).slice(0, 10), { type: day.type, name: day.name });
    });
    return map;
  }, [settings.specialDays]);

  const selectedDaySchedules = useMemo(
    () => schedulesByDate.get(selectedDate) || [],
    [schedulesByDate, selectedDate]
  );

  const selectedSpecialDay = useMemo(
    () => specialDayMap.get(selectedDate) || null,
    [specialDayMap, selectedDate]
  );

  const monthEventCount = useMemo(
    () => calendarCells.filter(cell =>
      cell.inMonth && (schedulesByDate.get(cell.date)?.length || 0) > 0
    ).length,
    [calendarCells, schedulesByDate]
  );

  const monthSchedules = useMemo(
    () => sortedSchedules.filter(schedule => schedule.date.slice(0, 7) === calendarMonth),
    [sortedSchedules, calendarMonth]
  );

  const exportScopeLabel = currentUser.role === 'admin'
    ? 'Semua Kejuruan'
    : currentUser.kejuruanName || (currentUser.role === 'mentor' ? 'Kejuruan binaan' : 'Agenda peserta');

  const goToMonth = (delta: number) => {
    const nextMonthKey = shiftMonthKey(calendarMonth, delta);
    const [year, month] = nextMonthKey.split('-').map(Number);
    const preferredDay = Number(selectedDate.slice(8, 10)) || 1;
    const maxDay = new Date(year, month, 0).getDate();
    setCalendarMonth(nextMonthKey);
    setSelectedDate(toDateKey(year, month, Math.min(preferredDay, maxDay)));
  };

  const goToToday = () => {
    setCalendarMonth(today.slice(0, 7));
    setSelectedDate(today);
  };

  const handleDateClick = (date: string) => {
    setSelectedDate(date);
    if (date.slice(0, 7) !== calendarMonth) {
      setCalendarMonth(date.slice(0, 7));
    }
  };

  const handleExportSchedules = async (format: 'excel' | 'pdf') => {
    if (!monthSchedules.length) {
      showToast('Belum ada agenda pada bulan ini untuk diekspor.');
      return;
    }
    if (isExporting) return;

    setIsExporting(format);
    try {
      const params = {
        year: Number(calendarMonth.slice(0, 4)),
        month: Number(calendarMonth.slice(5, 7)),
        schedules: monthSchedules,
        scopeLabel: exportScopeLabel,
        exportedByName: currentUser.name,
        exportedByRole: currentUser.role === 'admin'
          ? 'Admin'
          : currentUser.role === 'mentor'
            ? 'Mentor'
            : 'Peserta',
      };

      if (format === 'excel') {
        await exportSchedulesToExcel(params);
      } else {
        await exportSchedulesToPDF(params);
      }

      showToast(`Jadwal ${calendarLabel} berhasil diekspor ke ${format === 'excel' ? 'Excel' : 'PDF'}.`);
    } catch (error: any) {
      console.error('Gagal mengekspor jadwal kegiatan:', error);
      showToast('Jadwal gagal diekspor. Silakan coba lagi.');
    } finally {
      setIsExporting(null);
    }
  };

  const resetForm = () => {
    setForm(createEmptyForm(today, defaultKejuruanId));
    setEditingId(null);
    setFormError(null);
  };

  const openEdit = (schedule: ActivitySchedule) => {
    setEditingId(schedule.id);
    setForm({
      title: schedule.title,
      description: schedule.description || '',
      date: schedule.date,
      startTime: schedule.startTime,
      endTime: schedule.endTime || '',
      location: schedule.location || '',
      category: schedule.category,
      audience: schedule.audience || 'peserta',
      kejuruanId: schedule.kejuruanId || '',
    });
    setFormError(null);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!form.title.trim()) {
      setFormError('Judul agenda wajib diisi.');
      return;
    }
    if (!form.date || form.date < today) {
      setFormError('Tanggal agenda tidak boleh kosong atau di masa lalu.');
      return;
    }
    if (!form.startTime) {
      setFormError('Jam mulai wajib diisi.');
      return;
    }
    if (form.endTime && form.endTime < form.startTime) {
      setFormError('Jam selesai tidak boleh lebih awal dari jam mulai.');
      return;
    }
    if (isManager && currentUser.role === 'mentor' && !form.kejuruanId) {
      setFormError('Kejuruan binaan belum tersedia untuk akun ini.');
      return;
    }

    const payload = {
      title: form.title.trim(),
      description: form.description.trim(),
      date: form.date,
      startTime: form.startTime,
      endTime: form.endTime || undefined,
      location: form.location.trim(),
      category: form.category,
      audience: form.audience,
      kejuruanId: form.kejuruanId || undefined,
      kejuruanName: kejuruanList.find(program => program.id === form.kejuruanId)?.name,
    };

    setIsSaving(true);
    const result = editingId
      ? await updateSchedule(editingId, payload)
      : await addSchedule(payload);
    setIsSaving(false);

    if (!result.success) {
      setFormError(result.message);
      return;
    }

    showToast(result.message);
    resetForm();
    setShowForm(false);
    setFilter('upcoming');
  };

  const handleDelete = async (schedule: ActivitySchedule) => {
    if (!window.confirm(`Hapus agenda "${schedule.title}"?`)) return;
    const result = await deleteSchedule(schedule.id);
    showToast(result.message);
    if (result.success && editingId === schedule.id) {
      resetForm();
      setShowForm(false);
    }
  };

  const renderScheduleCard = (schedule: ActivitySchedule) => {
    const meta = categoryMeta(schedule.category);
    const audience = audienceMeta(schedule.audience);
    const relative = relativeDayLabel(schedule.date, today);
    const isPast = schedule.date < today;
    return (
      <article
        key={schedule.id}
        className={`surface rounded-2xl border p-4 sm:p-5 ${
          isPast ? 'border-[#E4EAF0] opacity-80' : 'border-[#D8E5EF]'
        }`}
      >
        <div className="flex items-start gap-3.5">
          <div className={`flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl ${
            isPast ? 'bg-[#F4F6F8] text-[#6F7F8D]' : 'bg-[#EAF2F8] text-[#28618F]'
          }`}>
            <span className="text-lg font-extrabold leading-none">{schedule.date.slice(8, 10)}</span>
            <span className="mt-0.5 text-[9px] font-bold uppercase tracking-wide">
              {INDONESIAN_MONTHS[Number(schedule.date.slice(5, 7)) - 1]?.slice(0, 3) || schedule.date.slice(5, 7)}
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${meta.className}`}>
                {meta.label}
              </span>
              <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold ${audience.className}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${audience.dotClass}`} />
                Untuk {audience.label}
              </span>
              {relative && (
                <span className={`text-[10px] font-bold ${relative === 'Hari ini' ? 'text-[#D95B83]' : 'text-[#4C83B5]'}`}>
                  {relative}
                </span>
              )}
              {!schedule.kejuruanId && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#6F7F8D]">
                  <Users className="h-3 w-3" /> Semua kejuruan
                </span>
              )}
            </div>
            <h3 className="mt-1.5 text-sm font-bold text-[#123B59] sm:text-base">{schedule.title}</h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#6F7F8D]">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-[#4C83B5]" />
                {formatTimeRange(schedule)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 text-[#4C83B5]" />
                {formatIndonesianDate(schedule.date)}
              </span>
              {schedule.location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-[#4C83B5]" />
                  {schedule.location}
                </span>
              )}
            </div>
            {schedule.description && (
              <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-[#6F7F8D]">
                {schedule.description}
              </p>
            )}
            <p className="mt-2 text-[10px] text-[#94A3B0]">
              {schedule.kejuruanName || 'Semua peserta'}
              {isManager ? ` · dibuat oleh ${schedule.createdByName}` : ''}
            </p>
          </div>

          {isManager && (
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => openEdit(schedule)}
                className="rounded-lg p-2 text-[#4C83B5] transition hover:bg-[#EAF2F8] cursor-pointer"
                title="Edit agenda"
              >
                <Edit3 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => handleDelete(schedule)}
                className="rounded-lg p-2 text-[#B84469] transition hover:bg-[#FCF3F6] cursor-pointer"
                title="Hapus agenda"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </article>
    );
  };

  const renderDayAgendaItem = (schedule: ActivitySchedule) => {
    const meta = categoryMeta(schedule.category);
    const audience = audienceMeta(schedule.audience);
    return (
      <div
        key={schedule.id}
        className={`rounded-xl border border-[#E4EAF0] border-l-4 bg-white p-3 ${CATEGORY_BORDER[schedule.category]}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-bold text-[#4C83B5]">{formatTimeRange(schedule)}</p>
            <p className="mt-1 text-xs font-bold leading-snug text-[#123B59]">{schedule.title}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${meta.className}`}>
                {meta.label}
              </span>
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-bold ${audience.className}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${audience.dotClass}`} />
                {audience.label}
              </span>
              {!schedule.kejuruanId && (
                <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-[#6F7F8D]">
                  <Users className="h-3 w-3" /> Semua kejuruan
                </span>
              )}
            </div>
            {schedule.location && (
              <p className="mt-1.5 inline-flex items-center gap-1 text-[10px] text-[#6F7F8D]">
                <MapPin className="h-3 w-3 text-[#4C83B5]" />
                {schedule.location}
              </p>
            )}
            {schedule.description && (
              <p className="mt-1.5 line-clamp-2 text-[10px] leading-relaxed text-[#6F7F8D]">
                {schedule.description}
              </p>
            )}
          </div>
          {isManager && (
            <div className="flex shrink-0 flex-col gap-1">
              <button
                type="button"
                onClick={() => openEdit(schedule)}
                className="rounded-lg p-1.5 text-[#4C83B5] transition hover:bg-[#EAF2F8] cursor-pointer"
                title="Edit agenda"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleDelete(schedule)}
                className="rounded-lg p-1.5 text-[#B84469] transition hover:bg-[#FCF3F6] cursor-pointer"
                title="Hapus agenda"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="AGENDA PESERTA"
        title="Jadwal Kegiatan"
        description="Kalender kegiatan untuk memantau agenda pelatihan, evaluasi, dan kegiatan mendatang."
      >
        {isManager && (
          <button
            type="button"
            onClick={() => {
              if (showForm && editingId) resetForm();
              setShowForm(open => !open);
              setFormError(null);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-white/20 cursor-pointer"
          >
            {showForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {showForm ? 'Tutup Formulir' : 'Tambah Agenda'}
          </button>
        )}
      </PageHeader>

      {toastMessage && (
        <div className="fixed right-4 top-4 z-50 flex max-w-sm items-center gap-2.5 rounded-xl border border-[#C8DCEB] bg-white px-4 py-3 text-xs font-bold text-[#123B59] shadow-lg">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4C83B5]" />
          {toastMessage}
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-3">
        <article className="surface rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-[.12em] text-[#4C83B5]">Agenda Mendatang</p>
          <p className="mt-2 text-3xl font-extrabold tabular-nums text-[#123B59]">{stats.upcoming}</p>
          <p className="mt-1 text-xs text-[#6F7F8D]">Kegiatan yang belum berlangsung</p>
        </article>
        <article className="surface rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-[.12em] text-[#4C83B5]">Hari Ini</p>
          <p className="mt-2 text-3xl font-extrabold tabular-nums text-[#123B59]">{stats.today}</p>
          <p className="mt-1 text-xs text-[#6F7F8D]">Agenda pada tanggal hari ini</p>
        </article>
        <article className="surface rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-[.12em] text-[#4C83B5]">7 Hari Ke Depan</p>
          <p className="mt-2 text-3xl font-extrabold tabular-nums text-[#123B59]">{stats.thisWeek}</p>
          <p className="mt-1 text-xs text-[#6F7F8D]">Agenda dalam sepekan ke depan</p>
        </article>
      </section>

      <section className="surface overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4EAF0] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={goToToday}
              className="rounded-full border border-[#D8E5EF] bg-white px-3.5 py-1.5 text-[11px] font-bold text-[#28618F] transition hover:bg-[#EEF6FB] cursor-pointer"
            >
              Hari ini
            </button>
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => goToMonth(-1)}
                aria-label="Bulan sebelumnya"
                className="rounded-full p-1.5 text-[#4C83B5] transition hover:bg-[#EEF6FB] cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => goToMonth(1)}
                aria-label="Bulan berikutnya"
                className="rounded-full p-1.5 text-[#4C83B5] transition hover:bg-[#EEF6FB] cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#123B59] sm:text-lg">{calendarLabel}</h2>
              <p className="text-[10px] text-[#6F7F8D]">
                {monthEventCount} tanggal memiliki agenda
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="hidden items-center gap-2 md:flex">
              {AUDIENCE_OPTIONS.map(option => (
                <span
                  key={option.value}
                  className="inline-flex items-center gap-1 text-[9px] font-bold text-[#6F7F8D]"
                  title={option.description}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${option.dotClass}`} />
                  {option.label}
                </span>
              ))}
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF5FA] px-3 py-1.5 text-[10px] font-bold text-[#4C83B5]">
              <CalendarDays className="h-3.5 w-3.5" />
              Tampilan Bulan
            </span>
            <button
              type="button"
              onClick={() => handleExportSchedules('excel')}
              disabled={isExporting !== null || monthSchedules.length === 0}
              title="Export agenda bulan ini ke Excel"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8E5EF] bg-white px-2.5 py-1.5 text-[10px] font-bold text-[#28618F] transition hover:bg-[#EEF6FB] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {isExporting === 'excel' ? 'Menyiapkan...' : 'Excel'}
            </button>
            <button
              type="button"
              onClick={() => handleExportSchedules('pdf')}
              disabled={isExporting !== null || monthSchedules.length === 0}
              title="Export agenda bulan ini ke PDF"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8E5EF] bg-white px-2.5 py-1.5 text-[10px] font-bold text-[#28618F] transition hover:bg-[#EEF6FB] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" />
              {isExporting === 'pdf' ? 'Menyiapkan...' : 'PDF'}
            </button>
          </div>
        </div>

        <div className="grid lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <div className="grid grid-cols-7 gap-px border-b border-[#E4EAF0] bg-[#E4EAF0]">
              {WEEKDAY_LABELS.map(label => (
                <div
                  key={label}
                  className="bg-[#F8FAFB] py-2 text-center text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]"
                >
                  {label}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-px bg-[#E4EAF0]">
              {calendarCells.map(cell => {
                const daySchedules = schedulesByDate.get(cell.date) || [];
                const isSelected = cell.date === selectedDate;
                const isToday = cell.date === today;
                const specialDay = specialDayMap.get(cell.date);
                const holidayLabel = specialDay
                  ? `${SPECIAL_DAY_LABELS[specialDay.type as keyof typeof SPECIAL_DAY_LABELS] || 'Libur'}${specialDay.name ? `: ${specialDay.name}` : ''}`
                  : '';

                return (
                  <button
                    key={cell.date}
                    type="button"
                    onClick={() => handleDateClick(cell.date)}
                    aria-label={`${formatIndonesianDate(cell.date)}${holidayLabel ? `, ${holidayLabel}` : ''}, ${daySchedules.length} agenda`}
                    aria-pressed={isSelected}
                    title={`${formatIndonesianDate(cell.date)}${holidayLabel ? ` · ${holidayLabel}` : ''}${daySchedules.length ? ` · ${daySchedules.length} agenda` : ''}`}
                    className={`flex min-h-[92px] flex-col p-1.5 text-left transition sm:min-h-[120px] sm:p-2 ${
                      isSelected
                        ? 'bg-[#F4F9FD] ring-2 ring-inset ring-[#4C83B5]'
                        : specialDay && cell.inMonth
                          ? specialDay.type === 'tanpa-kegiatan'
                            ? 'bg-[#EEF2FF] hover:bg-[#E7ECFF]'
                            : 'bg-[#FFF5F5] hover:bg-[#FEECEC]'
                          : cell.inMonth
                            ? 'bg-white hover:bg-[#F8FBFD]'
                            : 'bg-[#FAFBFC] hover:bg-[#F8FBFD]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                        isToday
                          ? 'bg-[#28618F] text-white'
                          : specialDay && cell.inMonth
                            ? specialDay.type === 'tanpa-kegiatan' ? 'text-[#4338CA]' : 'text-[#B91C1C]'
                            : cell.inMonth
                              ? 'text-[#123B59]'
                              : 'text-[#B8C4CE]'
                      }`}>
                        {cell.day}
                      </span>
                      <div className="flex items-center gap-1">
                        {specialDay && cell.inMonth && (
                          <span className={`hidden rounded-full px-1.5 py-0.5 text-[9px] font-bold sm:inline-flex ${
                            specialDay.type === 'tanpa-kegiatan' ? 'bg-[#E0E7FF] text-[#3730A3]' : 'bg-[#FEE2E2] text-[#B91C1C]'
                          }`}>
                            {SPECIAL_DAY_LABELS[specialDay.type as keyof typeof SPECIAL_DAY_LABELS] || 'Libur'}
                          </span>
                        )}
                        {daySchedules.length > 0 && (
                          <span className="rounded-full bg-[#EEF5FA] px-1.5 py-0.5 text-[9px] font-bold text-[#4C83B5] sm:hidden">
                            {daySchedules.length}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-1 hidden min-h-0 flex-1 flex-col gap-1 overflow-hidden sm:flex">
                      {specialDay && cell.inMonth && (
                        <span
                          title={holidayLabel}
                          className={`truncate rounded-md px-1.5 py-0.5 text-[10px] font-bold leading-4 ${
                            specialDay.type === 'tanpa-kegiatan'
                              ? 'bg-[#E0E7FF] text-[#3730A3]'
                              : 'bg-[#FEE2E2] text-[#B91C1C]'
                          }`}
                        >
                          {specialDay.name || SPECIAL_DAY_LABELS[specialDay.type as keyof typeof SPECIAL_DAY_LABELS] || 'Libur'}
                        </span>
                      )}
                      {daySchedules.slice(0, specialDay && cell.inMonth ? 1 : 2).map(schedule => (
                        <span
                          key={schedule.id}
                          title={`${schedule.startTime} · ${schedule.title} · untuk ${audienceMeta(schedule.audience).label}`}
                          className={`flex min-w-0 items-center gap-1 rounded-md border-l-[3px] px-1.5 py-0.5 text-[10px] font-semibold leading-4 ${
                            audienceMeta(schedule.audience).chipClass
                          } ${!cell.inMonth ? 'opacity-60' : ''}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${audienceMeta(schedule.audience).dotClass}`}
                          />
                          <span className="shrink-0 font-bold">{schedule.startTime}</span>
                          <span className="truncate">{schedule.title}</span>
                        </span>
                      ))}
                      {daySchedules.length - (specialDay && cell.inMonth ? 1 : 2) > 0 && (
                        <span className="pl-1 text-[9px] font-bold text-[#4C83B5]">
                          +{daySchedules.length - (specialDay && cell.inMonth ? 1 : 2)} lainnya
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap gap-0.5 sm:hidden">
                      {specialDay && cell.inMonth && (
                        <span className={`h-1.5 w-1.5 rounded-full ${specialDay.type === 'tanpa-kegiatan' ? 'bg-[#6366F1]' : 'bg-[#EF4444]'}`} />
                      )}
                      {daySchedules.slice(0, specialDay && cell.inMonth ? 2 : 3).map(schedule => (
                        <span
                          key={schedule.id}
                          className={`h-1.5 w-1.5 rounded-full ${audienceMeta(schedule.audience).dotClass}`}
                        />
                      ))}
                      {daySchedules.length - (specialDay && cell.inMonth ? 2 : 3) > 0 && (
                        <span className="text-[8px] font-bold text-[#4C83B5]">
                          +{daySchedules.length - (specialDay && cell.inMonth ? 2 : 3)}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <aside className="border-t border-[#E4EAF0] bg-[#FBFCFD] p-4 lg:border-l lg:border-t-0">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">AGENDA TERPILIH</p>
                <h3 className="mt-1 text-sm font-bold text-[#123B59]">{formatIndonesianDate(selectedDate)}</h3>
              </div>
              <span className="rounded-full bg-[#EEF5FA] px-2.5 py-1 text-[10px] font-bold text-[#4C83B5]">
                {selectedDaySchedules.length}
              </span>
            </div>

            <div className="mt-4 max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
              {selectedSpecialDay && (
                <div className={`rounded-xl border px-3 py-3 text-[11px] leading-relaxed ${
                  selectedSpecialDay.type === 'tanpa-kegiatan'
                    ? 'border-[#C7D2FE] bg-[#EEF2FF] text-[#3730A3]'
                    : 'border-[#FECACA] bg-[#FFF1F2] text-[#991B1B]'
                }`}>
                  <p className="font-bold">
                    {SPECIAL_DAY_LABELS[selectedSpecialDay.type as keyof typeof SPECIAL_DAY_LABELS] || 'Libur'}
                    {selectedSpecialDay.name ? `: ${selectedSpecialDay.name}` : ''}
                  </p>
                  <p className="mt-0.5 opacity-80">Presensi tidak diwajibkan dan tidak dihitung Alpha pada tanggal ini.</p>
                </div>
              )}
              {selectedDaySchedules.length === 0 && !selectedSpecialDay ? (
                <div className="flex items-start gap-2 rounded-xl border border-[#E4EAF0] bg-white px-3 py-3 text-[11px] leading-relaxed text-[#6F7F8D]">
                  <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#4C83B5]" />
                  Tidak ada agenda pada tanggal ini. Klik tanggal lain pada kalender.
                </div>
              ) : (
                selectedDaySchedules.map(renderDayAgendaItem)
              )}
            </div>

            <p className="mt-4 border-t border-[#E4EAF0] pt-3 text-[10px] leading-relaxed text-[#94A3B0]">
              Klik tanggal pada kalender untuk melihat detail kegiatan. Blok merah/indigo menandakan libur nasional/cuti bersama/tanpa kegiatan. Warna agenda menandakan audiens: hijau peserta, ungu mentor, biru semua.
            </p>
          </aside>
        </div>
      </section>

      <div className={`grid gap-5 ${isManager && showForm ? 'xl:grid-cols-12' : ''}`}>
        {isManager && showForm && (
          <form onSubmit={handleSubmit} className="surface rounded-2xl p-5 sm:p-6 xl:col-span-5 h-fit">
            <div className="flex items-center justify-between border-b border-[#E4EAF0] pb-3">
              <div>
                <p className="text-[10px] font-bold tracking-[.13em] text-[#4C83B5]">
                  {editingId ? 'EDIT AGENDA' : 'AGENDA BARU'}
                </p>
                <h2 className="mt-1 text-lg font-bold text-[#123B59]">
                  {editingId ? 'Perbarui jadwal' : 'Buat jadwal kegiatan'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setShowForm(false);
                }}
                className="rounded-lg p-2 text-[#6F7F8D] transition hover:bg-[#F4F6F8] cursor-pointer"
                title="Tutup formulir"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              <label className="block">
                <span className="text-xs font-bold text-[#123B59]">Judul Agenda *</span>
                <input
                  type="text"
                  value={form.title}
                  onChange={event => setForm(previous => ({ ...previous, title: event.target.value }))}
                  maxLength={200}
                  placeholder="Contoh: Workshop UI/UX untuk peserta magang"
                  className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-bold text-[#123B59]">Tanggal *</span>
                  <input
                    type="date"
                    value={form.date}
                    min={today}
                    onChange={event => setForm(previous => ({ ...previous, date: event.target.value }))}
                    className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-[#123B59]">Kategori</span>
                  <select
                    value={form.category}
                    onChange={event => setForm(previous => ({ ...previous, category: event.target.value as ScheduleCategory }))}
                    className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                  >
                    {CATEGORY_OPTIONS.map(option => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-bold text-[#123B59]">Jam Mulai *</span>
                  <input
                    type="time"
                    value={form.startTime}
                    onChange={event => setForm(previous => ({ ...previous, startTime: event.target.value }))}
                    className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-[#123B59]">Jam Selesai</span>
                  <input
                    type="time"
                    value={form.endTime}
                    onChange={event => setForm(previous => ({ ...previous, endTime: event.target.value }))}
                    className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                  />
                </label>
              </div>

              <div>
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#123B59]">
                  <GraduationCap className="h-3.5 w-3.5 text-[#4C83B5]" />
                  Ditujukan Untuk *
                </span>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {AUDIENCE_OPTIONS.map(option => {
                    const active = form.audience === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setForm(previous => ({ ...previous, audience: option.value }))}
                        aria-pressed={active}
                        title={option.description}
                        className={`rounded-xl border px-2 py-2.5 text-center transition cursor-pointer ${
                          active
                            ? `${option.className} ring-2 ring-inset ring-current/20 shadow-sm`
                            : 'border-[#E4EAF0] bg-[#F8FAFB] text-[#6F7F8D] hover:border-[#C8DCEB] hover:bg-white'
                        }`}
                      >
                        <span className={`mx-auto block h-2 w-2 rounded-full ${active ? option.dotClass : 'bg-[#C8D3DC]'}`} />
                        <span className="mt-1.5 block text-[11px] font-bold">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[10px] leading-relaxed text-[#94A3B0]">
                  Peserta hanya menerima pengingat agenda yang ditujukan untuk peserta atau semua.
                </p>
              </div>

              {currentUser.role === 'admin' ? (
                <label className="block">
                  <span className="text-xs font-bold text-[#123B59]">Kejuruan Peserta</span>
                  <select
                    value={form.kejuruanId}
                    onChange={event => setForm(previous => ({ ...previous, kejuruanId: event.target.value }))}
                    className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                  >
                    <option value="">Semua peserta</option>
                    {kejuruanList.map(program => (
                      <option key={program.id} value={program.id}>{program.name}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3.5 py-2.5 text-xs font-semibold text-[#28618F]">
                  Agenda untuk kejuruan: {currentUser.kejuruanName || 'Belum ditentukan'}
                </div>
              )}

              <label className="block">
                <span className="text-xs font-bold text-[#123B59]">Lokasi</span>
                <input
                  type="text"
                  value={form.location}
                  onChange={event => setForm(previous => ({ ...previous, location: event.target.value }))}
                  maxLength={255}
                  placeholder="Contoh: Lab Komputer / Zoom Meeting"
                  className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-xs font-bold text-[#123B59]">Deskripsi / Catatan</span>
                <textarea
                  value={form.description}
                  onChange={event => setForm(previous => ({ ...previous, description: event.target.value }))}
                  maxLength={5000}
                  rows={3}
                  placeholder="Detail kegiatan, perlengkapan, atau hal yang perlu disiapkan peserta..."
                  className="mt-1.5 w-full resize-y rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#123B59] focus:border-[#4C83B5] focus:outline-none"
                />
              </label>

              {formError && (
                <p className="rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-3.5 py-2.5 text-xs font-semibold text-[#B84469]">
                  {formError}
                </p>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="flex-1 rounded-xl bg-[#123B59] px-4 py-3 text-xs font-bold text-white transition hover:bg-[#0D2F47] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {isSaving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambahkan Agenda'}
                </button>
                {editingId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="rounded-xl border border-[#E4EAF0] px-4 py-3 text-xs font-bold text-[#6F7F8D] transition hover:bg-[#F8FAFB] cursor-pointer"
                  >
                    Batal
                  </button>
                )}
              </div>
            </div>
          </form>
        )}

        <div className={isManager && showForm ? 'xl:col-span-7 space-y-4' : 'space-y-4'}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-[#E4EAF0] bg-white p-1">
              <button
                type="button"
                onClick={() => setFilter('upcoming')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition cursor-pointer ${
                  filter === 'upcoming' ? 'bg-[#123B59] text-white' : 'text-[#6F7F8D] hover:bg-[#F8FAFB]'
                }`}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                Mendatang ({upcomingSchedules.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('past')}
                className={`rounded-lg px-3 py-2 text-xs font-bold transition cursor-pointer ${
                  filter === 'past' ? 'bg-[#123B59] text-white' : 'text-[#6F7F8D] hover:bg-[#F8FAFB]'
                }`}
              >
                Sudah Lewat ({pastSchedules.length})
              </button>
            </div>
            {!isManager && (
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className="text-xs font-bold text-[#4C83B5] hover:underline cursor-pointer"
              >
                Kembali ke Dashboard
              </button>
            )}
          </div>

          {visibleSchedules.length === 0 ? (
            <div className="surface rounded-2xl p-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF2F8] text-[#4C83B5]">
                <CalendarDays className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-bold text-[#123B59]">
                {filter === 'upcoming' ? 'Belum ada agenda mendatang' : 'Belum ada agenda yang sudah lewat'}
              </p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#6F7F8D]">
                {filter === 'upcoming'
                  ? 'Jadwal kegiatan dari admin atau mentor kejuruan akan muncul di sini secara otomatis.'
                  : 'Agenda yang sudah melewati tanggal hari ini akan tersimpan di bagian ini.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleSchedules.map(renderScheduleCard)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
