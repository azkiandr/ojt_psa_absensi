import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from '../PageHeader';
import { Award, Clock, MapPin, Save, CheckCircle2, ShieldCheck, UserCheck, GraduationCap, LocateFixed, PenTool, Stamp, Upload, X, Loader2, CalendarDays, Plus, Trash2, Briefcase } from 'lucide-react';
import { DEFAULT_LATE_POINT_PENALTY_PER_MINUTE } from '../../utils/latePenalty';
import { SPECIAL_DAY_LABELS, NATIONAL_HOLIDAYS } from '../../utils/dateUtils';
import type { SpecialDayType, WorkCalendarDay } from '../../types';
import { api, type RankingCriterion } from '../../services/api';
import { CertificateDesigner } from './CertificateDesigner';

const RANKING_CRITERIA_OPTIONS: Array<{ key: RankingCriterion; label: string; hint: string }> = [
  { key: 'attendance', label: 'Tingkat kehadiran', hint: 'Persentase hadir + terlambat dari total hari kerja batch.' },
  { key: 'mission_points', label: 'Poin misi disetujui', hint: 'Total poin tugas yang disetujui mentor.' },
  { key: 'completed_missions', label: 'Jumlah misi selesai', hint: 'Banyak tugas yang statusnya disetujui.' },
  { key: 'late_penalty', label: 'Penalti keterlambatan', hint: 'Pengurangan poin karena check-in terlambat.' },
  { key: 'absent_penalty', label: 'Penalti alpha', hint: 'Pengurangan poin karena hari kerja tanpa presensi.' },
  { key: 'hall_of_fame', label: 'Poin Hall of Fame', hint: 'Poin misi dikurangi penalti sejak peserta bergabung.' },
];

export const SettingsView: React.FC = () => {
  const { currentUser, settings, certificateSettings, updateSettings, resetToDefaultData } = useApp();

  const [startTime, setStartTime] = useState(settings.startTime);
  const [lateLimitTime, setLateLimitTime] = useState(settings.lateLimitTime);
  const [latePointPenalty, setLatePointPenalty] = useState(
    String(settings.latePointPenaltyPerMinute ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE)
  );
  const [absentPointPenalty, setAbsentPointPenalty] = useState(
    String(settings.absentPointPenaltyPerDay ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE)
  );
  const [maxLeaveDays, setMaxLeaveDays] = useState(String(settings.maxLeaveDaysPerMonth ?? 3));
  const [endTime, setEndTime] = useState(settings.endTime);
  const [locationName, setLocationName] = useState(settings.officeLocation.name || 'Punya Skill Akademi, Bandung');
  const [radiusMeters, setRadiusMeters] = useState(settings.officeLocation.radiusMeters);
  const [officeLat, setOfficeLat] = useState(settings.officeLocation.lat);
  const [officeLng, setOfficeLng] = useState(settings.officeLocation.lng);
  const [locationError, setLocationError] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [signatureUrl, setSignatureUrl] = useState(settings.signatureUrl || '');
  const [stampUrl, setStampUrl] = useState(settings.stampUrl || '');
  const [uploadingKind, setUploadingKind] = useState<'signature' | 'stamp' | null>(null);
  const [docError, setDocError] = useState('');
  const [docNotice, setDocNotice] = useState('');
  const [specialDays, setSpecialDays] = useState<WorkCalendarDay[]>(settings.specialDays || []);
  const [enabledWorkModes, setEnabledWorkModes] = useState<Array<'WFO' | 'WFH' | 'WFA'>>(
    (settings.enabledWorkModes && settings.enabledWorkModes.length > 0 ? settings.enabledWorkModes : ['WFO', 'WFH', 'WFA']) as Array<'WFO' | 'WFH' | 'WFA'>
  );
  const [newSpecialDate, setNewSpecialDate] = useState('');
  const [newSpecialType, setNewSpecialType] = useState<SpecialDayType>('libur');
  const [newSpecialName, setNewSpecialName] = useState('');
  const [specialNotice, setSpecialNotice] = useState('');
  const [rankingCriteria, setRankingCriteria] = useState<RankingCriterion[]>([]);
  const [rankingLoading, setRankingLoading] = useState(false);
  const [savingRanking, setSavingRanking] = useState(false);
  const [rankingNotice, setRankingNotice] = useState('');
  const signatureInputRef = useRef<HTMLInputElement>(null);
  const stampInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setStartTime(settings.startTime);
    setLateLimitTime(settings.lateLimitTime);
    setLatePointPenalty(String(settings.latePointPenaltyPerMinute ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE));
    setAbsentPointPenalty(String(settings.absentPointPenaltyPerDay ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE));
    setMaxLeaveDays(String(settings.maxLeaveDaysPerMonth ?? 3));
    setEndTime(settings.endTime);
    setLocationName(settings.officeLocation.name || 'Punya Skill Akademi, Bandung');
    setRadiusMeters(settings.officeLocation.radiusMeters);
    setOfficeLat(settings.officeLocation.lat);
    setOfficeLng(settings.officeLocation.lng);
    setSignatureUrl(settings.signatureUrl || '');
    setStampUrl(settings.stampUrl || '');
    setSpecialDays(Array.isArray(settings.specialDays) ? settings.specialDays : []);
    const modes = Array.isArray(settings.enabledWorkModes) && settings.enabledWorkModes.length > 0
      ? settings.enabledWorkModes
      : ['WFO', 'WFH', 'WFA'];
    setEnabledWorkModes(modes as Array<'WFO' | 'WFH' | 'WFA'>);
  }, [settings]);

  useEffect(() => {
    if (currentUser.role !== 'admin') return;
    let active = true;
    setRankingLoading(true);
    api.getRankingSettings()
      .then(result => {
        if (active && result.success && Array.isArray(result.settings?.criteria)) {
          setRankingCriteria(result.settings.criteria);
        }
      })
      .catch(() => {
        if (active) setRankingNotice('Gagal memuat pengaturan penilaian.');
      })
      .finally(() => {
        if (active) setRankingLoading(false);
      });
    return () => { active = false; };
  }, [currentUser.role]);

  const handleDocumentUpload = async (file: File | undefined, kind: 'signature' | 'stamp') => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setDocError('Berkas harus berupa gambar (PNG/JPG).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setDocError('Ukuran gambar maksimal 2 MB.');
      return;
    }
    setDocError('');
    setDocNotice('');
    setUploadingKind(kind);
    try {
      const result = await api.uploadImageToCloudinary({
        file,
        folder: kind === 'signature' ? 'hadirku/signatures' : 'hadirku/stamps',
      });
      if (!result.success || !result.url) {
        throw new Error(result.message || 'Gagal mengunggah gambar.');
      }
      if (kind === 'signature') setSignatureUrl(result.url);
      else setStampUrl(result.url);
      setDocNotice(
        `${kind === 'signature' ? 'Tanda tangan' : 'Cap digital'} berhasil diunggah. Klik "Simpan Perubahan" untuk menerapkan.`
      );
      setTimeout(() => setDocNotice(''), 4000);
    } catch (error: any) {
      setDocError(error.message || 'Gagal mengunggah gambar. Silakan coba lagi.');
    } finally {
      setUploadingKind(null);
    }
  };

  const handleAddSpecialDay = () => {
    const date = newSpecialDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setSaveError('Pilih tanggal khusus yang valid.');
      return;
    }
    setSaveError('');
    setSpecialDays(prev => {
      const next = prev.filter(day => day.date !== date);
      next.push({ date, type: newSpecialType, name: newSpecialName.trim().slice(0, 120) });
      return next.sort((a, b) => a.date.localeCompare(b.date));
    });
    setNewSpecialDate('');
    setNewSpecialName('');
    setNewSpecialType('libur');
  };

  const handleRemoveSpecialDay = (date: string) => {
    setSpecialDays(prev => prev.filter(day => day.date !== date));
  };

  const handleLoadNationalHolidays = () => {
    setSaveError('');
    const existingDates = new Set(specialDays.map(day => day.date));
    const toAdd = NATIONAL_HOLIDAYS.filter(day => !existingDates.has(day.date));
    if (toAdd.length === 0) {
      setSpecialNotice('Semua libur nasional 2026 sudah ada di kalender.');
      return;
    }
    setSpecialDays(prev => [...prev, ...toAdd].sort((a, b) => a.date.localeCompare(b.date)));
    setSpecialNotice(`${toAdd.length} libur nasional 2026 ditambahkan. Klik "Simpan Perubahan" untuk menerapkan.`);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveError('');
    setSavedSuccess(false);
    setSpecialNotice('');
    const parsedPenalty = Number(latePointPenalty);
    const penaltyPerMinute = latePointPenalty.trim() === '' || !Number.isFinite(parsedPenalty)
      ? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE
      : parsedPenalty;
    const parsedAbsentPenalty = Number(absentPointPenalty);
    const absentPenaltyPerDay = absentPointPenalty.trim() === '' || !Number.isFinite(parsedAbsentPenalty)
      ? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE
      : parsedAbsentPenalty;
    const parsedMaxLeave = Number(maxLeaveDays);
    const maxLeaveDaysPerMonth = maxLeaveDays.trim() === '' || !Number.isFinite(parsedMaxLeave)
      ? 3
      : Math.min(31, Math.max(0, Math.floor(parsedMaxLeave)));
    if (enabledWorkModes.length === 0) {
      setIsSaving(false);
      setSaveError('Minimal satu mode kerja (WFO/WFH/WFA) harus aktif.');
      return;
    }
    const result = await updateSettings({
      startTime,
      lateLimitTime,
      latePointPenaltyPerMinute: penaltyPerMinute,
      absentPointPenaltyPerDay: absentPenaltyPerDay,
      maxLeaveDaysPerMonth,
      endTime,
      signatureUrl,
      stampUrl,
      specialDays,
      enabledWorkModes,
      officeLocation: {
        lat: Number(officeLat),
        lng: Number(officeLng),
        name: locationName,
        radiusMeters: Number(radiusMeters)
      }
    });
    setIsSaving(false);
    if (result.success) {
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 2500);
    } else {
      setSaveError(result.message);
    }
  };

  const handleSaveRanking = async () => {
    if (rankingCriteria.length === 0) {
      setRankingNotice('Pilih minimal satu kriteria penilaian.');
      return;
    }
    setSavingRanking(true);
    setRankingNotice('');
    try {
      const result = await api.saveRankingSettings(rankingCriteria);
      if (result.success) {
        setRankingCriteria(result.settings?.criteria || rankingCriteria);
        setRankingNotice('Kriteria penilaian disimpan. Berlaku untuk batch yang diproses setelah ini.');
      } else {
        setRankingNotice(result.message || 'Gagal menyimpan kriteria penilaian.');
      }
    } catch (error: any) {
      setRankingNotice(error?.message || 'Gagal menyimpan kriteria penilaian.');
    } finally {
      setSavingRanking(false);
    }
  };

  const toggleRankingCriterion = (key: RankingCriterion) => {
    setRankingCriteria(prev =>
      prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key]
    );
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <PageHeader
        eyebrow="KONFIGURASI LEMBAGA"
        title="Pengaturan Presensi & Lokasi GPS"
        description="Presensi berlaku pada hari kerja Senin sampai Jumat. Sabtu dan Minggu merupakan hari libur. Atur jam masuk, batas keterlambatan, penalti, dan radius lokasi absensi."
      />

      {savedSuccess && (
        <div className="p-3.5 bg-[#EEF6FB] border border-[#C8DCEB] text-[#123B59] rounded-2xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#4C83B5] shrink-0" />
          <span>Pengaturan presensi berhasil disimpan ke sistem.</span>
        </div>
      )}
      {saveError && (
        <div role="alert" className="p-3.5 bg-[#FFF1F2] border border-[#F2C6CE] text-[#9F2945] rounded-2xl text-xs font-bold">
          {saveError}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Working Hours */}
        <div className="surface min-w-0 rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
          <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
            <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-[#123B59]">
              Jadwal Waktu Sesi Pelatihan
            </h2>
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">
                Jam Mulai Masuk
              </label>
              <input
                type="time"
                value={startTime}
                onChange={e => setStartTime(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
                required
              />
              <span className="text-[11px] text-[#6F7F8D] mt-1 block">Waktu check-in resmi (09:00 WIB)</span>
            </div>

            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">
                Batas Toleransi Terlambat
              </label>
              <input
                type="time"
                value={lateLimitTime}
                onChange={e => setLateLimitTime(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#C05621] font-bold outline-none focus:border-[#4C83B5]"
                required
              />
              <span className="text-[11px] text-[#6F7F8D] mt-1 block">Check-in setelah jam ini = Terlambat + pengurangan poin</span>
            </div>

            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">
                Poin Telat / Menit
              </label>
              <input
                type="number"
                value={latePointPenalty}
                onChange={e => setLatePointPenalty(e.target.value)}
                min={0}
                max={500}
                step={1}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#C05621] font-bold outline-none focus:border-[#4C83B5]"
                required
              />
              <span className="text-[11px] text-[#6F7F8D] mt-1 block">
                Poin Hall of Fame peserta yang dipotong per menit keterlambatan check-in (default {DEFAULT_LATE_POINT_PENALTY_PER_MINUTE}, isi 0 untuk menonaktifkan)
              </span>
            </div>

            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">
                Poin Tidak Absen / Hari
              </label>
              <input
                type="number"
                value={absentPointPenalty}
                onChange={e => setAbsentPointPenalty(e.target.value)}
                min={0}
                max={500}
                step={1}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#C05621] font-bold outline-none focus:border-[#4C83B5]"
                required
              />
              <span className="text-[11px] text-[#6F7F8D] mt-1 block">
                Poin Hall of Fame peserta yang dipotong per hari kerja tanpa absen, dihitung sejak 1 Oktober 2026 (default {DEFAULT_LATE_POINT_PENALTY_PER_MINUTE}, isi 0 untuk menonaktifkan)
              </span>
            </div>

            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">
                Batas Izin / Bulan
              </label>
              <input
                type="number"
                value={maxLeaveDays}
                onChange={e => setMaxLeaveDays(e.target.value)}
                min={0}
                max={31}
                step={1}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
                required
              />
              <span className="text-[11px] text-[#6F7F8D] mt-1 block">
                Maksimal hari izin per bulan sebelum peserta mendapat peringatan otomatis (default 3, isi 0 untuk menonaktifkan)
              </span>
            </div>

            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">
                Jam Selesai Pulang
              </label>
              <input
                type="time"
                value={endTime}
                onChange={e => setEndTime(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
                required
              />
              <span className="text-[11px] text-[#6F7F8D] mt-1 block">Waktu check-out sesi berakhir</span>
            </div>
          </div>
        </div>

        {/* Special Days / Holiday Calendar */}
        <div className="surface min-w-0 rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
          <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
            <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
              <CalendarDays className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-[#123B59]">Kalender Libur &amp; Tanpa Kegiatan</h2>
          </div>

          <p className="text-[11px] leading-relaxed text-[#6F7F8D]">
            Tanggal yang ditetapkan sebagai <strong>Libur</strong>, <strong>Cuti Bersama</strong>, atau <strong>Tanpa Kegiatan</strong> akan melewati kewajiban presensi dan tidak dihitung Alpha otomatis.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadNationalHolidays}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#A9C7DE] bg-[#EAF2F8] px-3 py-2 text-xs font-bold text-[#28618F] hover:bg-[#DCEAF5]"
            >
              <CalendarDays className="h-4 w-4" /> Muat Libur Nasional 2026
            </button>
            <span className="text-[11px] text-[#6F7F8D]">Preset SKB libur nasional; periksa sebelum simpan.</span>
          </div>
          {specialNotice && (
            <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
              {specialNotice}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[180px_220px_minmax(0,1fr)_auto]">
            <div>
              <label className="block text-[#123B59] font-bold text-xs mb-1.5">Tanggal</label>
              <input
                type="date"
                value={newSpecialDate}
                onChange={e => setNewSpecialDate(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5] text-xs"
              />
            </div>
            <div>
              <label className="block text-[#123B59] font-bold text-xs mb-1.5">Jenis</label>
              <select
                value={newSpecialType}
                onChange={e => setNewSpecialType(e.target.value as SpecialDayType)}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5] text-xs"
              >
                <option value="libur">Libur</option>
                <option value="cuti-bersama">Cuti Bersama</option>
                <option value="tanpa-kegiatan">Tanpa Kegiatan</option>
              </select>
            </div>
            <div>
              <label className="block text-[#123B59] font-bold text-xs mb-1.5">Keterangan</label>
              <input
                type="text"
                value={newSpecialName}
                onChange={e => setNewSpecialName(e.target.value)}
                placeholder="Contoh: Libur Nasional / Rapat Internal"
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5] text-xs"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={handleAddSpecialDay}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#123B59] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#0D2F47]"
              >
                <Plus className="h-4 w-4" /> Tambah
              </button>
            </div>
          </div>

          {specialDays.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-[#E4EAF0]">
              <table className="min-w-full text-xs">
                <thead className="bg-[#F8FAFB] text-[#6F7F8D]">
                  <tr>
                    <th className="px-3 py-2.5 text-left font-bold">Tanggal</th>
                    <th className="px-3 py-2.5 text-left font-bold">Jenis</th>
                    <th className="px-3 py-2.5 text-left font-bold">Keterangan</th>
                    <th className="px-3 py-2.5 text-right font-bold">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {specialDays.map(day => (
                    <tr key={day.date} className="border-t border-[#E4EAF0]">
                      <td className="px-3 py-2.5 font-semibold text-[#123B59] whitespace-nowrap">{day.date}</td>
                      <td className="px-3 py-2.5">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold ${
                          day.type === 'libur' ? 'bg-[#FEE2E2] text-[#B91C1C]'
                          : day.type === 'cuti-bersama' ? 'bg-[#FEF3C7] text-[#92400E]'
                          : 'bg-[#E0E7FF] text-[#3730A3]'
                        }`}>
                          {SPECIAL_DAY_LABELS[day.type]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[#4A5568]">{day.name || '-'}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemoveSpecialDay(day.date)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#F2C6CE] bg-[#FFF1F2] px-2.5 py-1.5 font-bold text-[#B84469] hover:bg-[#FDE8EC]"
                          aria-label={`Hapus ${day.date}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Hapus
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-[#C8DCEB] bg-[#F8FAFB] px-4 py-6 text-center text-xs text-[#6F7F8D]">
              Belum ada tanggal libur/cuti bersama/tanpa kegiatan.
            </div>
          )}
        </div>

        {/* Work Modes */}
        <div className="surface min-w-0 rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
          <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
            <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
              <Briefcase className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-[#123B59]">
              Pengaturan Mode Kerja
            </h2>
          </div>
          <p className="text-xs text-[#6F7F8D]">
            Pilih mode kerja yang diizinkan untuk presensi peserta dan mentor. Minimal satu mode harus aktif.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {([
              { id: 'WFO', label: 'WFO', desc: 'Kerja di kantor. Wajib GPS dalam radius geofence.' },
              { id: 'WFH', label: 'WFH', desc: 'Kerja dari rumah. GPS direkam, tanpa batas radius kantor.' },
              { id: 'WFA', label: 'WFA', desc: 'Kerja dari mana saja. GPS direkam, tanpa batas radius kantor.' },
            ] as const).map(mode => {
              const active = enabledWorkModes.includes(mode.id);
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => {
                    setEnabledWorkModes(prev => {
                      if (prev.includes(mode.id)) {
                        if (prev.length === 1) return prev; // keep at least one
                        return prev.filter(m => m !== mode.id);
                      }
                      return [...prev, mode.id];
                    });
                  }}
                  className={`rounded-xl border p-4 text-left transition ${
                    active ? 'border-[#28618F] bg-[#EEF6FB]' : 'border-[#E4EAF0] bg-[#F8FAFB] opacity-70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#123B59]">{mode.label}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${active ? 'bg-[#28618F] text-white' : 'bg-[#D7E2EA] text-[#6F7F8D]'}`}>
                      {active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-[#6F7F8D]">{mode.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Location & GPS */}
        <div className="surface min-w-0 rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
          <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
            <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
              <MapPin className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-[#123B59]">
              Lokasi Kampus / Balai Pelatihan
            </h2>
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-[#123B59] font-bold mb-1.5">
                Nama Gedung / Kampus Pelatihan
              </label>
              <input
                type="text"
                value={locationName}
                onChange={e => setLocationName(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
                required
              />
            </div>

            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">
                Radius Geofence (Meter)
              </label>
              <input
                type="number"
                value={radiusMeters}
                onChange={e => setRadiusMeters(Number(e.target.value))}
                min={10}
                max={5000}
                className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
                required
              />
            </div>
            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">Latitude Kampus</label>
              <input type="number" step="any" value={officeLat} onChange={e => setOfficeLat(Number(e.target.value))} className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]" required />
            </div>
            <div>
              <label className="block text-[#123B59] font-bold mb-1.5">Longitude Kampus</label>
              <input type="number" step="any" value={officeLng} onChange={e => setOfficeLng(Number(e.target.value))} className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]" required />
            </div>
            <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => {
                if (!navigator.geolocation) { setLocationError('Perangkat ini tidak mendukung GPS.'); return; }
                setLocationError('');
                navigator.geolocation.getCurrentPosition(position => {
                  setOfficeLat(Number(position.coords.latitude.toFixed(6)));
                  setOfficeLng(Number(position.coords.longitude.toFixed(6)));
                }, () => setLocationError('Lokasi kampus tidak terdeteksi. Izinkan akses GPS saat berada di Punya Skill Akademi, Bandung.'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
              }} className="inline-flex max-w-full items-center gap-2 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3 py-2.5 text-left font-bold text-[#28618F]">
                <LocateFixed className="h-4 w-4 shrink-0" /> Ambil pin GPS kampus dari lokasi saat ini
              </button>
              <a className="text-xs font-semibold text-[#28618F] hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${officeLat},${officeLng}`}>Cek pin di Google Maps</a>
              {locationError && <p role="alert" className="w-full text-xs font-semibold text-[#B84469]">{locationError}</p>}
              <p className="w-full text-[11px] leading-relaxed text-[#6F7F8D]">Admin perlu mengatur pin ini satu kali saat berada tepat di lokasi Punya Skill Akademi. Check-in WFO memakai pin ini dengan radius geofence (check-out WFO fleksibel tanpa batasan radius seperti WFA).</p>
            </div>
          </div>
        </div>

        {/* Hierarchical Verification Info Card */}
        <div className="surface min-w-0 rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-3">
          <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
            <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-[#123B59]">
              Skema Verifikasi Bertingkat
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-[#F8FAFB] border border-[#E4EAF0] space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-[#123B59]">
                <GraduationCap className="w-4 h-4 text-[#4C83B5]" />
                <span>Mentor Memverifikasi Trainee</span>
              </div>
              <p className="text-[11px] text-[#6F7F8D] leading-relaxed">
                Trainee melakukan presensi mandiri, lalu mentor kejuruan memeriksa dan menyetujui kehadiran peserta di kelasnya.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#F8FAFB] border border-[#E4EAF0] space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-[#123B59]">
                <UserCheck className="w-4 h-4 text-[#28618F]" />
                <span>Admin Memverifikasi Mentor</span>
              </div>
              <p className="text-[11px] text-[#6F7F8D] leading-relaxed">
                Mentor melakukan presensi instruktur harian, lalu administrator memvalidasi kehadiran mentor seluruh kejuruan.
              </p>
            </div>
          </div>
        </div>

        {/* Digital Signature & Stamp */}
        <div className="surface min-w-0 rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
          <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
            <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
              <Stamp className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-[#123B59]">
              Tanda Tangan &amp; Cap Digital Laporan
            </h2>
          </div>

          <p className="text-[11px] leading-relaxed text-[#6F7F8D]">
            Gambar ini ditempel otomatis pada blok tanda tangan laporan <strong>Excel</strong>, bersama QR
            validasi berisi kode dokumen dan hash data. Penandatangan: admin yang mengekspor dan Koordinator
            Program Pelatihan.
          </p>

          {docError && (
            <p role="alert" className="rounded-xl border border-[#F2C6CE] bg-[#FFF1F2] px-3 py-2 text-[11px] font-semibold text-[#9F2945]">
              {docError}
            </p>
          )}
          {docNotice && (
            <p className="rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3 py-2 text-[11px] font-semibold text-[#28618F]">
              {docNotice}
            </p>
          )}

          <div className="grid min-w-0 grid-cols-1 gap-4 text-xs sm:grid-cols-2">
            <div className="min-w-0 space-y-3 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-4">
              <div className="flex items-center gap-1.5 font-bold text-[#123B59]">
                <PenTool className="w-4 h-4 text-[#4C83B5]" />
                <span>Tanda Tangan Admin</span>
              </div>
              <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-[#C8DCEB] bg-white p-2">
                {signatureUrl ? (
                  <img src={signatureUrl} alt="Pratinjau tanda tangan" className="max-h-20 max-w-full object-contain" />
                ) : (
                  <span className="text-[11px] text-[#6F7F8D]">Belum ada tanda tangan</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={signatureInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={event => {
                    handleDocumentUpload(event.target.files?.[0], 'signature');
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => signatureInputRef.current?.click()}
                  disabled={uploadingKind !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3 py-2 font-bold text-[#28618F] disabled:opacity-60"
                >
                  {uploadingKind === 'signature' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {uploadingKind === 'signature' ? 'Mengunggah...' : 'Unggah TTD'}
                </button>
                {signatureUrl && (
                  <button
                    type="button"
                    onClick={() => setSignatureUrl('')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-3 py-2 font-bold text-[#B84469]"
                  >
                    <X className="h-4 w-4" /> Hapus
                  </button>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-[#6F7F8D]">Gunakan PNG transparan, maksimal 2 MB.</p>
            </div>

            <div className="min-w-0 space-y-3 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-4">
              <div className="flex items-center gap-1.5 font-bold text-[#123B59]">
                <Stamp className="w-4 h-4 text-[#4C83B5]" />
                <span>Cap Digital Lembaga</span>
              </div>
              <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-[#C8DCEB] bg-white p-2">
                {stampUrl ? (
                  <img src={stampUrl} alt="Pratinjau cap digital" className="max-h-20 max-w-full object-contain" />
                ) : (
                  <span className="text-[11px] text-[#6F7F8D]">Belum ada cap digital</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={stampInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={event => {
                    handleDocumentUpload(event.target.files?.[0], 'stamp');
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => stampInputRef.current?.click()}
                  disabled={uploadingKind !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3 py-2 font-bold text-[#28618F] disabled:opacity-60"
                >
                  {uploadingKind === 'stamp' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {uploadingKind === 'stamp' ? 'Mengunggah...' : 'Unggah Cap'}
                </button>
                {stampUrl && (
                  <button
                    type="button"
                    onClick={() => setStampUrl('')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-3 py-2 font-bold text-[#B84469]"
                  >
                    <X className="h-4 w-4" /> Hapus
                  </button>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-[#6F7F8D]">Gunakan PNG transparan, maksimal 2 MB.</p>
            </div>
          </div>
        </div>

        {/* Certificate branding & drag layout (admin only) */}
        {currentUser.role === 'admin' && (
          <div className="surface min-w-0 rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
            <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
              <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
                <Award className="w-4 h-4" />
              </span>
              <h2 className="text-base font-bold text-[#123B59]">Konfigurasi Sertifikat</h2>
            </div>
            <p className="text-[11px] leading-relaxed text-[#6F7F8D]">
              Atur kop, alamat, email, telepon, logo utama, logo mitra, tanda tangan digital, serta posisi
              elemen. Pengaturan ini dipakai oleh pratinjau dan PDF yang diterbitkan.
            </p>
            <CertificateDesigner settings={certificateSettings} />
          </div>
        )}

        {/* Ranking Criteria (admin only) */}
        {currentUser.role === 'admin' && (
          <div className="surface min-w-0 rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
            <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
              <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
                <Award className="w-4 h-4" />
              </span>
              <h2 className="text-base font-bold text-[#123B59]">Kriteria Peringkat Akhir Batch</h2>
            </div>
            <p className="text-[11px] leading-relaxed text-[#6F7F8D]">
              Centang penilaian yang dipakai untuk menentukan peringkat 1-3 saat batch difinalisasi.
              Perubahan dapat dilakukan kapan saja, termasuk sebelum batch selesai. Kriteria yang
              dipakai akan disimpan sebagai catatan di rapor peserta.
            </p>

            {rankingLoading ? (
              <div className="flex items-center gap-2 text-xs font-semibold text-[#6F7F8D]">
                <Loader2 className="h-4 w-4 animate-spin text-[#4C83B5]" /> Memuat kriteria...
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {RANKING_CRITERIA_OPTIONS.map(option => {
                  const checked = rankingCriteria.includes(option.key);
                  return (
                    <label
                      key={option.key}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${
                        checked ? 'border-[#A9C7DE] bg-[#EEF6FB]' : 'border-[#E4EAF0] bg-[#F8FAFB]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRankingCriterion(option.key)}
                        className="mt-0.5 h-4 w-4 accent-[#28618F]"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-[#123B59]">{option.label}</span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-[#6F7F8D]">{option.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {rankingNotice && (
              <p role="status" className="rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3 py-2 text-[11px] font-semibold text-[#28618F]">
                {rankingNotice}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] text-[#6F7F8D]">
                {rankingCriteria.length} kriteria dipilih · kosongkan semua tidak diperbolehkan
              </span>
              <button
                type="button"
                onClick={handleSaveRanking}
                disabled={savingRanking || rankingLoading}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#A9C7DE] bg-[#EAF2F8] px-4 py-2 text-xs font-bold text-[#28618F] transition hover:bg-[#DCEAF5] disabled:opacity-60"
              >
                <Award className="h-4 w-4" />
                <span>{savingRanking ? 'Menyimpan...' : 'Simpan Kriteria'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={() => {
              if (confirm('Muat ulang seluruh data dari database TiDB?')) {
                resetToDefaultData();
              }
            }}
            className="rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] hover:bg-[#fae3ec] px-4 py-2 text-xs font-bold text-[#B84469] transition cursor-pointer"
          >
            Muat Ulang Data TiDB
          </button>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#123B59] hover:bg-[#0D2F47] text-white text-xs font-bold transition cursor-pointer shadow-sm hover:-translate-y-0.5 disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
