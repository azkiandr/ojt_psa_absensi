import React, { useEffect, useRef, useState } from 'react';
import { BookmarkPlus, FolderOpen, Grip, Layers, Plus, Redo2, RotateCcw, Save, Sparkles, Trash2, Undo2, Upload } from 'lucide-react';
import { api } from '../../services/api';
import { useApp } from '../../context/AppContext';
import { getTodayDateString } from '../../utils/dateUtils';
import { getCertificateTemplate } from '../../utils/certificateTemplate';
import {
  CERTIFICATE_TEXT_KEYS,
  DEFAULT_CERTIFICATE_LAYOUT,
  PSA_LOGO_ELEMENT_URL,
  normalizeCertificateSettings,
  type CertificateCustomElement,
  type CertificateCustomElementType,
  type CertificateElementKey,
  type CertificatePartnerLogo,
  type CertificateSettings,
  type CertificateTemplatePreset,
  type CertificateTextKey,
} from '../../utils/certificateLayout';
import { CertificateTemplatePreview } from '../Rewards/CertificateTemplatePreview';

const ELEMENT_LABELS: Array<{ key: CertificateElementKey; label: string }> = [
  { key: 'logoMain', label: 'Logo utama' },
  { key: 'partnerLogos', label: 'Logo mitra/partner' },
  { key: 'orgName', label: 'Kop/nama instansi' },
  { key: 'contact', label: 'Alamat, email & telepon' },
  { key: 'heading', label: 'Judul “SERTIFIKAT”' },
  { key: 'number', label: 'Nomor sertifikat' },
  { key: 'title', label: 'Judul kegiatan' },
  { key: 'recipientLabel', label: 'Kalimat penerima' },
  { key: 'recipientName', label: 'Nama peserta' },
  { key: 'nim', label: 'NIM' },
  { key: 'description', label: 'Deskripsi' },
  { key: 'date', label: 'Tanggal terbit' },
  { key: 'signatureImage', label: 'Tanda tangan (gambar)' },
  { key: 'signature', label: 'Nama & jabatan penandatangan' },
  { key: 'footer', label: 'Catatan kaki' },
];

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const clampDesigner = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

const TEXT_FIELD_LABELS: Record<CertificateTextKey, string> = {
  heading: 'Teks heading',
  number: 'Teks nomor sertifikat',
  title: 'Teks judul kegiatan',
  recipientLabel: 'Teks kalimat penerima',
  recipientName: 'Teks nama peserta',
  nim: 'Teks NIM',
  description: 'Teks deskripsi',
  date: 'Teks tanggal terbit',
  dateLabel: 'Teks label tanggal terbit',
};

interface UploadFieldProps {
  label: string;
  value: string;
  onChange: (url: string) => void;
  hint?: string;
}

const UploadField: React.FC<UploadFieldProps> = ({ label, value, onChange, hint }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      setError('Gunakan berkas PNG, JPG, atau WEBP.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('Ukuran gambar maksimal 2 MB.');
      return;
    }
    setBusy(true);
    try {
      const result = await api.uploadImageToCloudinary({ file, folder: 'hadirku/certificates' });
      if (!result.success || !result.url) throw new Error(result.message || 'Gagal mengupload gambar.');
      onChange(result.url);
    } catch (uploadError: any) {
      setError(uploadError.message || 'Gagal mengupload gambar.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div>
      <span className="block text-[11px] font-semibold text-[#6F7F8D]">{label}</span>
      <div className="mt-1 flex items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={event => void handleFile(event.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#DCE4EA] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#28618F] transition hover:bg-[#EEF5FA] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Upload className="h-3.5 w-3.5" />
          {busy ? 'Mengupload...' : value ? 'Ganti gambar' : 'Unggah gambar'}
        </button>
        {value && (
          <img src={value} alt={label} className="h-10 w-16 rounded border border-[#E4EAF0] object-contain" />
        )}
      </div>
      {hint && <p className="mt-1 text-[10px] text-[#8A97A3]">{hint}</p>}
      {error && <p className="mt-1 text-[10px] text-[#B84469]">{error}</p>}
    </div>
  );
};

const NumberField: React.FC<{
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}> = ({ label, value, onChange, min = 0, max = 297, step = 0.1 }) => (
  <label className="block">
    <span className="block text-[10px] font-semibold text-[#6F7F8D]">{label}</span>
    <input
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={event => onChange(Number(event.target.value))}
      className="mt-1 w-full rounded-lg border border-[#DCE4EA] px-2 py-1.5 text-xs outline-none focus:border-[#4C83B5]"
    />
  </label>
);

const TextField: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
}> = ({ label, value, onChange, multiline }) => (
  <label className="block">
    <span className="block text-[11px] font-semibold text-[#6F7F8D]">{label}</span>
    {multiline ? (
      <textarea
        value={value}
        rows={2}
        onChange={event => onChange(event.target.value)}
        className="mt-1 w-full resize-y rounded-lg border border-[#DCE4EA] px-2.5 py-1.5 text-xs outline-none focus:border-[#4C83B5]"
      />
    ) : (
      <input
        value={value}
        onChange={event => onChange(event.target.value)}
        className="mt-1 w-full rounded-lg border border-[#DCE4EA] px-2.5 py-1.5 text-xs outline-none focus:border-[#4C83B5]"
      />
    )}
  </label>
);

interface CertificateDesignerProps {
  settings: CertificateSettings;
}

const cloneSettings = (value: CertificateSettings): CertificateSettings => JSON.parse(JSON.stringify(value));
const MAX_HISTORY = 60;

export const CertificateDesigner: React.FC<CertificateDesignerProps> = ({ settings }) => {
  const { currentUser, saveCertificateSettings } = useApp();
  const [draft, setDraft] = useState<CertificateSettings>(() => normalizeCertificateSettings(settings));
  const [selected, setSelected] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showGrid, setShowGrid] = useState(true);

  const [past, setPast] = useState<CertificateSettings[]>([]);
  const [future, setFuture] = useState<CertificateSettings[]>([]);
  const pastRef = useRef<CertificateSettings[]>([]);
  const futureRef = useRef<CertificateSettings[]>([]);
  const draftRef = useRef<CertificateSettings>(draft);

  const [presets, setPresets] = useState<CertificateTemplatePreset[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [presetBusy, setPresetBusy] = useState<'save' | 'update' | 'delete' | 'load' | ''>('');

  useEffect(() => { pastRef.current = past; }, [past]);
  useEffect(() => { futureRef.current = future; }, [future]);
  useEffect(() => { draftRef.current = draft; }, [draft]);

  const clearHistory = () => {
    pastRef.current = [];
    futureRef.current = [];
    setPast([]);
    setFuture([]);
  };

  const commitDraft = (updater: CertificateSettings | ((previous: CertificateSettings) => CertificateSettings)) => {
    setDraft(previous => {
      const next = typeof updater === 'function'
        ? (updater as (previous: CertificateSettings) => CertificateSettings)(previous)
        : updater;
      if (next === previous) return previous;
      const nextPast = [...pastRef.current, cloneSettings(previous)].slice(-MAX_HISTORY);
      pastRef.current = nextPast;
      futureRef.current = [];
      draftRef.current = next;
      setPast(nextPast);
      setFuture([]);
      return next;
    });
  };

  const undo = () => {
    const previous = pastRef.current[pastRef.current.length - 1];
    if (!previous) return;
    const current = draftRef.current;
    const nextPast = pastRef.current.slice(0, -1);
    const nextFuture = [cloneSettings(current), ...futureRef.current].slice(0, MAX_HISTORY);
    pastRef.current = nextPast;
    futureRef.current = nextFuture;
    draftRef.current = cloneSettings(previous);
    setPast(nextPast);
    setFuture(nextFuture);
    setDraft(cloneSettings(previous));
    setStatus('Perubahan dibatalkan (undo).');
  };

  const redo = () => {
    const next = futureRef.current[0];
    if (!next) return;
    const current = draftRef.current;
    const nextFuture = futureRef.current.slice(1);
    const nextPast = [...pastRef.current, cloneSettings(current)].slice(-MAX_HISTORY);
    pastRef.current = nextPast;
    futureRef.current = nextFuture;
    draftRef.current = cloneSettings(next);
    setPast(nextPast);
    setFuture(nextFuture);
    setDraft(cloneSettings(next));
    setStatus('Perubahan dipulihkan (redo).');
  };

  useEffect(() => {
    setDraft(normalizeCertificateSettings(settings));
    clearHistory();
  }, [settings]);

  const loadPresets = async () => {
    setPresetsLoading(true);
    try {
      const result = await api.getCertificateTemplatePresets();
      if (result.success) setPresets(Array.isArray(result.presets) ? result.presets : []);
    } finally {
      setPresetsLoading(false);
    }
  };

  useEffect(() => {
    void loadPresets();
  }, []);

  const update = (changes: Partial<CertificateSettings>) => commitDraft(previous => ({ ...previous, ...changes }));

  const updateBox = (key: string, changes: Partial<CertificateSettings['layout'][CertificateElementKey]>) => {
    commitDraft(previous => ({
      ...previous,
      layout: {
        ...previous.layout,
        [key]: { ...previous.layout[key as CertificateElementKey], ...changes },
      },
    }));
  };

  const selectedCustomElement = draft.customElements.find(item => item.id === selected) || null;

  const updateCustomElement = (id: string, changes: Partial<CertificateCustomElement>) => {
    commitDraft(previous => ({
      ...previous,
      customElements: previous.customElements.map(item => item.id === id ? { ...item, ...changes } : item),
    }));
  };

  const addCustomElement = (type: CertificateCustomElementType) => {
    const id = `custom-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const item: CertificateCustomElement = {
      id,
      type,
      x: type === 'line' ? 60 : 70,
      y: type === 'text' ? 175 : 90,
      width: type === 'text' ? 150 : 80,
      size: type === 'text' ? 12 : type === 'line' ? 2 : type === 'box' ? 16 : 22,
      visible: true,
      z: 1,
      text: type === 'text' ? 'Teks baru' : type === 'image' ? 'Gambar' : '',
      url: '',
      color: '#123B59',
      background: '#E4EAF0',
    };
    commitDraft(previous => {
      const z = Math.max(0, ...previous.customElements.map(entry => entry.z)) + 1;
      return { ...previous, customElements: [...previous.customElements, { ...item, z }] };
    });
    setSelected(id);
  };

  const addPsaLogoElement = () => {
    const id = `custom-psa-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const item: CertificateCustomElement = {
      id, type: 'image', x: 128, y: 28, width: 42, size: 18,
      visible: true, z: 1, text: 'Logo PSA', url: PSA_LOGO_ELEMENT_URL,
      color: '#123B59', background: '#E4EAF0',
    };
    commitDraft(previous => {
      const z = Math.max(0, ...previous.customElements.map(entry => entry.z)) + 1;
      return { ...previous, customElements: [...previous.customElements, { ...item, z }] };
    });
    setSelected(id);
    setStatus('Logo PSA ditambahkan sebagai elemen bebas. Geser & ubah ukurannya di pratinjau.');
  };

  const autoArrange = () => {
    commitDraft(previous => {
      const defaultLayout = normalizeCertificateSettings({ layout: DEFAULT_CERTIFICATE_LAYOUT }).layout;
      const layout = { ...defaultLayout };
      (Object.keys(defaultLayout) as CertificateElementKey[]).forEach(key => {
        layout[key] = {
          ...defaultLayout[key],
          // Pertahankan visibilitas pilihan user; rapikan hanya posisi/ukuran.
          visible: previous.layout[key]?.visible ?? defaultLayout[key].visible,
        };
      });
      // Jika ada logo mitra yang terisi, pastikan elemen partnerLogos tetap tampil.
      if (previous.partnerLogos.some(logo => logo.url?.trim() || logo.name?.trim())) {
        layout.partnerLogos = { ...layout.partnerLogos, visible: true };
      }

      // Rapikan elemen tambahan gambar (logo) agar tidak nempel di bawah/menimpa TTD.
      const imageItems = previous.customElements.filter(item => item.type === 'image');
      const nonImageItems = previous.customElements.filter(item => item.type !== 'image');
      const pageWidth = 297;
      const margin = 20;
      const mainLogoVisible = layout.logoMain.visible;
      const arrangedImages = imageItems.map((item, index) => {
        const width = Math.max(10, Math.min(item.width || 30, pageWidth - margin * 2));
        const y = 18; // area header, aman dari tanda tangan
        let x: number;
        if (imageItems.length === 1) {
          // 1 logo: taruh kiri (aman). Kalau mau tengah/kanan, user bisa geser bebas.
          x = mainLogoVisible ? margin : (pageWidth - width) / 2;
        } else if (imageItems.length === 2) {
          x = index === 0 ? margin : pageWidth - width - margin;
        } else {
          const available = pageWidth - margin * 2 - width * imageItems.length;
          const gap = available / Math.max(1, imageItems.length - 1);
          x = margin + index * (width + gap);
        }
        return {
          ...item,
          x: clampDesigner(x, 0, pageWidth - width),
          y,
          z: index + 1,
        };
      });

      // Elemen tambahan non-gambar: pertahankan posisi, hanya pastikan tetap di dalam halaman.
      const arrangedOthers = nonImageItems.map((item, index) => ({
        ...item,
        x: clampDesigner(item.x, 0, Math.max(0, pageWidth - (item.width || 10))),
        y: clampDesigner(item.y, 0, 200),
        z: arrangedImages.length + index + 1,
      }));

      return {
        ...previous,
        layout,
        customElements: [...arrangedImages, ...arrangedOthers],
      };
    });
    setSelected(null);
    setStatus('Elemen dirapikan: elemen bawaan direset, logo tambahan ditata otomatis (1: kiri, 2: kiri-kanan).');
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTypingTarget = !!target && (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
        || target.isContentEditable
      );

      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if ((key === 'z' || key === 'y') && !isTypingTarget) {
          if (key === 'z' && !event.shiftKey) {
            event.preventDefault();
            undo();
            return;
          }
          if (key === 'y' || (key === 'z' && event.shiftKey)) {
            event.preventDefault();
            redo();
            return;
          }
        }
      }

      if (!selected || isTypingTarget) return;
      const deltas: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const delta = deltas[event.key];
      if (!delta) return;
      event.preventDefault();
      const step = event.shiftKey ? 5 : 1;
      const dx = delta[0] * step;
      const dy = delta[1] * step;
      commitDraft(previous => {
        const custom = previous.customElements.find(item => item.id === selected);
        if (custom) {
          return {
            ...previous,
            customElements: previous.customElements.map(item => item.id === selected
              ? {
                ...item,
                x: clampDesigner(item.x + dx, 0, 297 - item.width),
                y: clampDesigner(item.y + dy, 0, 210),
              }
              : item),
          };
        }
        const box = previous.layout[selected as CertificateElementKey];
        if (!box) return previous;
        return {
          ...previous,
          layout: {
            ...previous.layout,
            [selected]: {
              ...box,
              x: clampDesigner(box.x + dx, 0, 297 - box.width),
              y: clampDesigner(box.y + dy, 0, 210),
            },
          },
        };
      });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selected, draft]);

  const setPartnerLogo = (index: number, changes: Partial<CertificatePartnerLogo>) => {
    commitDraft(previous => ({
      ...previous,
      partnerLogos: previous.partnerLogos.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...changes } : item
      ),
    }));
  };

  const updateText = (key: CertificateTextKey, value: string) => {
    commitDraft(previous => ({ ...previous, texts: { ...previous.texts, [key]: value } }));
  };

  const handleSave = async () => {
    setSaving(true);
    setStatus('');
    const result = await saveCertificateSettings(draft);
    setStatus(result.message);
    setSaving(false);
  };

  const handleSavePreset = async () => {
    const name = presetName.trim();
    if (!name) {
      setStatus('Nama template wajib diisi.');
      return;
    }
    setPresetBusy('save');
    setStatus('');
    try {
      const result = await api.createCertificateTemplatePreset({ name, settings: draft });
      if (!result.success || !result.preset) {
        setStatus(result.message || 'Gagal menyimpan template.');
        return;
      }
      setPresets(previous => [result.preset, ...previous.filter(item => item.id !== result.preset.id)]);
      setSelectedPresetId(result.preset.id);
      setPresetName('');
      setStatus(`Template "${result.preset.name}" disimpan.`);
    } catch (error: any) {
      setStatus(error?.message || 'Gagal menyimpan template.');
    } finally {
      setPresetBusy('');
    }
  };

  const handleLoadPreset = () => {
    const preset = presets.find(item => item.id === selectedPresetId);
    if (!preset) {
      setStatus('Pilih template yang ingin dipakai.');
      return;
    }
    commitDraft(normalizeCertificateSettings(preset.settings));
    setStatus(`Template "${preset.name}" dimuat. Klik "Simpan konfigurasi sertifikat" untuk menerapkannya.`);
  };

  const handleUpdatePreset = async () => {
    const preset = presets.find(item => item.id === selectedPresetId);
    if (!preset) {
      setStatus('Pilih template yang ingin diperbarui.');
      return;
    }
    const name = presetName.trim() || preset.name;
    setPresetBusy('update');
    setStatus('');
    try {
      const result = await api.updateCertificateTemplatePreset(preset.id, { name, settings: draft });
      if (!result.success || !result.preset) {
        setStatus(result.message || 'Gagal memperbarui template.');
        return;
      }
      setPresets(previous => previous.map(item => item.id === preset.id ? result.preset : item));
      setPresetName('');
      setStatus(`Template "${result.preset.name}" diperbarui.`);
    } catch (error: any) {
      setStatus(error?.message || 'Gagal memperbarui template.');
    } finally {
      setPresetBusy('');
    }
  };

  const handleDeletePreset = async () => {
    const preset = presets.find(item => item.id === selectedPresetId);
    if (!preset) {
      setStatus('Pilih template yang ingin dihapus.');
      return;
    }
    const confirmed = window.confirm(`Hapus template "${preset.name}"?`);
    if (!confirmed) return;
    setPresetBusy('delete');
    setStatus('');
    try {
      const result = await api.deleteCertificateTemplatePreset(preset.id);
      if (!result.success) {
        setStatus(result.message || 'Gagal menghapus template.');
        return;
      }
      setPresets(previous => previous.filter(item => item.id !== preset.id));
      setSelectedPresetId('');
      setStatus(`Template "${preset.name}" dihapus.`);
    } catch (error: any) {
      setStatus(error?.message || 'Gagal menghapus template.');
    } finally {
      setPresetBusy('');
    }
  };

  const selectedBox = selected && !selectedCustomElement
    ? draft.layout[selected as CertificateElementKey]
    : null;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)]">
      <div className="lg:sticky lg:top-4 self-start">
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[#6F7F8D]">
          <Grip className="h-3.5 w-3.5" /> Geser elemen di pratinjau untuk mengubah posisi
        </div>
        <CertificateTemplatePreview
          template={getCertificateTemplate('classic-navy')}
          title="Sertifikat Kelulusan Magang"
          recipientName="Nama Peserta"
          nim="12345678"
          description="Contoh deskripsi kegiatan dan portofolio peserta yang tampil pada sertifikat."
          issuedDate={getTodayDateString()}
          certificateNumber="PSA/MAG/001/12/2026"
          issuerName={currentUser.name || 'Nama Penandatangan'}
          issuerRole={currentUser.role === 'admin' ? 'Admin' : 'Mentor'}
          signatureUrl={currentUser.signatureUrl}
          signedBy={currentUser.id}
          signedByName={currentUser.name}
          signedByRole={currentUser.role === 'admin' ? 'Admin' : 'Mentor'}
          settings={draft}
          editable
          selectedKey={selected}
          onSelectElement={setSelected}
          snapEnabled={snapEnabled}
          showGrid={showGrid}
          gridSize={10}
          onMoveElement={(key, x, y) => {
            if (selectedCustomElement?.id === key || draft.customElements.some(item => item.id === key)) {
              updateCustomElement(key, { x, y });
            } else {
              updateBox(key, { x, y });
            }
          }}
          onResizeElement={(key, width, size) => {
            if (draft.customElements.some(item => item.id === key)) {
              updateCustomElement(key, { width, size });
            } else {
              updateBox(key, { width, size });
            }
          }}
        />
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] font-semibold text-[#6F7F8D]">
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={snapEnabled}
              onChange={event => setSnapEnabled(event.target.checked)}
              className="h-3.5 w-3.5 accent-[#28618F]"
            />
            Snap panduan
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={showGrid}
              onChange={event => setShowGrid(event.target.checked)}
              className="h-3.5 w-3.5 accent-[#28618F]"
            />
            Tampilkan grid
          </label>
          <span>Pilih elemen lalu tekan ← → ↑ ↓ untuk menggeser (Shift = 5 mm).</span>
        </div>
        <p className="mt-2 text-[10px] leading-4 text-[#8A97A3]">
          Koordinat disimpan dalam milimeter pada kertas A4 landscape (297 × 210 mm). Pratinjau dan PDF menggunakan pengaturan yang sama.
        </p>
      </div>

      <div className="space-y-4">
        <section className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#123B59]">Template tersimpan</p>
            <FolderOpen className="h-3.5 w-3.5 text-[#6F7F8D]" />
          </div>
          <p className="mt-1 text-[10px] leading-4 text-[#8A97A3]">
            Simpan desain sertifikat sebagai template (mis. Kerjasama, Kerjasama Mitra) lalu muat lagi kapan saja.
          </p>

          <div className="mt-2 space-y-2">
            <div className="flex gap-2">
              <select
                value={selectedPresetId}
                onChange={event => setSelectedPresetId(event.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[#DCE4EA] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#4C83B5]"
              >
                <option value="">{presetsLoading ? 'Memuat template...' : 'Pilih template tersimpan...'}</option>
                {presets.map(preset => (
                  <option key={preset.id} value={preset.id}>{preset.name}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleLoadPreset}
                disabled={!selectedPresetId}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#DCE4EA] bg-white px-2.5 py-1.5 text-[10px] font-bold text-[#28618F] hover:bg-[#EEF5FA] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FolderOpen className="h-3 w-3" /> Muat
              </button>
            </div>

            <div className="flex gap-2">
              <input
                value={presetName}
                onChange={event => setPresetName(event.target.value)}
                placeholder="Nama template baru (mis. Kerjasama Mitra)"
                className="min-w-0 flex-1 rounded-lg border border-[#DCE4EA] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#4C83B5]"
              />
              <button
                type="button"
                onClick={() => void handleSavePreset()}
                disabled={presetBusy === 'save' || !presetName.trim()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#123B59] px-2.5 py-1.5 text-[10px] font-bold text-white hover:bg-[#0E2F48] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <BookmarkPlus className="h-3 w-3" /> {presetBusy === 'save' ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleUpdatePreset()}
                disabled={!selectedPresetId || presetBusy === 'update'}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#DCE4EA] bg-white px-2.5 py-1.5 text-[10px] font-semibold text-[#123B59] hover:bg-[#EEF5FA] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3 w-3" /> {presetBusy === 'update' ? 'Memperbarui...' : 'Perbarui template terpilih'}
              </button>
              <button
                type="button"
                onClick={() => void handleDeletePreset()}
                disabled={!selectedPresetId || presetBusy === 'delete'}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#F2D7DF] bg-white px-2.5 py-1.5 text-[10px] font-semibold text-[#B84469] hover:bg-[#FCF3F6] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" /> {presetBusy === 'delete' ? 'Menghapus...' : 'Hapus'}
              </button>
            </div>
            <p className="text-[10px] leading-4 text-[#8A97A3]">
              "Muat" hanya mengisi editor. Untuk dipakai di sertifikat yang diterbitkan, klik "Simpan konfigurasi sertifikat" di bawah.
            </p>
          </div>
        </section>

        <section className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#123B59]">Properti elemen</p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={undo}
                disabled={past.length === 0}
                title="Undo (Ctrl+Z)"
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#DCE4EA] bg-white px-2 py-1 text-[10px] font-semibold text-[#6F7F8D] hover:text-[#28618F] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Undo2 className="h-3 w-3" /> Undo
              </button>
              <button
                type="button"
                onClick={redo}
                disabled={future.length === 0}
                title="Redo (Ctrl+Y)"
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#DCE4EA] bg-white px-2 py-1 text-[10px] font-semibold text-[#6F7F8D] hover:text-[#28618F] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Redo2 className="h-3 w-3" /> Redo
              </button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                commitDraft(previous => {
                  const defaultLayout = normalizeCertificateSettings({ layout: DEFAULT_CERTIFICATE_LAYOUT }).layout;
                  const layout = { ...defaultLayout };
                  (Object.keys(defaultLayout) as CertificateElementKey[]).forEach(key => {
                    layout[key] = {
                      ...defaultLayout[key],
                      visible: previous.layout[key]?.visible ?? defaultLayout[key].visible,
                    };
                  });
                  if (previous.partnerLogos.some(logo => logo.url?.trim() || logo.name?.trim())) {
                    layout.partnerLogos = { ...layout.partnerLogos, visible: true };
                  }
                  return { ...previous, layout };
                });
                setStatus('Posisi elemen dikembalikan ke bawaan (visibilitas dipertahankan).');
              }}
              className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-semibold text-[#6F7F8D] hover:text-[#28618F]"
            >
              <RotateCcw className="h-3 w-3" /> Reset posisi
            </button>
            <button
              type="button"
              onClick={autoArrange}
              className="inline-flex cursor-pointer items-center gap-1 text-[10px] font-semibold text-[#28618F] hover:text-[#123B59]"
            >
              <Sparkles className="h-3 w-3" /> Rapikan otomatis
            </button>
          </div>
          <select
            value={selected || ''}
            onChange={event => setSelected(event.target.value || null)}
            className="mt-2 w-full rounded-lg border border-[#DCE4EA] bg-white px-2 py-1.5 text-xs outline-none focus:border-[#4C83B5]"
          >
            <option value="">Pilih elemen untuk diatur...</option>
            {ELEMENT_LABELS.map(item => (
              <option key={item.key} value={item.key}>{item.label}</option>
            ))}
            {draft.customElements.map((item, index) => (
              <option key={item.id} value={item.id}>Elemen tambahan {index + 1} ({item.type})</option>
            ))}
          </select>
          {selectedCustomElement ? (
            <div className="mt-2 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <NumberField label="X (mm)" value={selectedCustomElement.x} max={297} onChange={value => updateCustomElement(selectedCustomElement.id, { x: value })} />
                <NumberField label="Y (mm)" value={selectedCustomElement.y} max={210} onChange={value => updateCustomElement(selectedCustomElement.id, { y: value })} />
                <NumberField label="Lebar (mm)" value={selectedCustomElement.width} min={5} onChange={value => updateCustomElement(selectedCustomElement.id, { width: value })} />
                <NumberField label="Ukuran" value={selectedCustomElement.size} min={2} max={80} onChange={value => updateCustomElement(selectedCustomElement.id, { size: value })} />
                <NumberField label="Lapisan (z)" value={selectedCustomElement.z} min={0} max={20} step={1} onChange={value => updateCustomElement(selectedCustomElement.id, { z: value })} />
              </div>
              {selectedCustomElement.type === 'text' && (
                <TextField label="Isi teks" value={selectedCustomElement.text || ''} onChange={value => updateCustomElement(selectedCustomElement.id, { text: value })} multiline />
              )}
              {selectedCustomElement.type === 'image' && (
                selectedCustomElement.url === PSA_LOGO_ELEMENT_URL ? (
                  <div className="rounded-lg border border-[#F59E0B] bg-[#FFFBEB] px-2.5 py-2">
                    <p className="text-[11px] font-bold text-[#92400E]">Logo PSA bawaan (elemen bebas)</p>
                    <button type="button" onClick={() => updateCustomElement(selectedCustomElement.id, { url: '' })}
                      className="mt-1 cursor-pointer text-[10px] font-semibold text-[#B84469] underline">Ganti dengan gambar unggahan</button>
                  </div>
                ) : (
                  <UploadField
                    label="Gambar elemen"
                    value={selectedCustomElement.url || ''}
                    onChange={url => updateCustomElement(selectedCustomElement.id, { url })}
                  />
                )
              )}
              <div className="grid grid-cols-2 gap-2">
                <TextField label="Warna" value={selectedCustomElement.color || ''} onChange={value => updateCustomElement(selectedCustomElement.id, { color: value })} />
                {selectedCustomElement.type === 'box' && (
                  <TextField label="Warna isi" value={selectedCustomElement.background || ''} onChange={value => updateCustomElement(selectedCustomElement.id, { background: value })} />
                )}
              </div>
              <label className="flex items-center gap-2 text-[11px] font-semibold text-[#6F7F8D]">
                <input
                  type="checkbox"
                  checked={selectedCustomElement.visible}
                  onChange={event => updateCustomElement(selectedCustomElement.id, { visible: event.target.checked })}
                  className="h-3.5 w-3.5 accent-[#28618F]"
                />
                Tampilkan elemen
              </label>
            </div>
          ) : selected && selectedBox ? (
            <div className="mt-2 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <NumberField label="X (mm)" value={selectedBox.x} max={297} onChange={value => updateBox(selected, { x: value })} />
                <NumberField label="Y (mm)" value={selectedBox.y} max={210} onChange={value => updateBox(selected, { y: value })} />
                <NumberField label="Lebar (mm)" value={selectedBox.width} min={5} onChange={value => updateBox(selected, { width: value })} />
                <NumberField
                  label={['logoMain', 'partnerLogos', 'signature', 'signatureImage'].includes(selected) ? 'Tinggi (mm)' : 'Ukuran (pt)'}
                  value={selectedBox.size}
                  min={4}
                  max={120}
                  onChange={value => updateBox(selected, { size: value })}
                />
              </div>
              <label className="flex items-center gap-2 text-[11px] font-semibold text-[#6F7F8D]">
                <input
                  type="checkbox"
                  checked={selectedBox.visible}
                  onChange={event => updateBox(selected, { visible: event.target.checked })}
                  className="h-3.5 w-3.5 accent-[#28618F]"
                />
                Tampilkan elemen
              </label>
            </div>
          ) : (
            <p className="mt-2 text-[10px] leading-4 text-[#8A97A3]">
              Pilih elemen di daftar atau klik langsung elemen pada pratinjau, lalu geser untuk memindahkannya.
            </p>
          )}
        </section>

        <section className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3">
          <p className="text-xs font-bold text-[#123B59]">Kop & informasi kontak</p>
          <div className="mt-2 space-y-2">
            <TextField label="Nama instansi" value={draft.orgName} onChange={value => update({ orgName: value })} />
            <TextField label="Alamat" value={draft.address} onChange={value => update({ address: value })} />
            <div className="grid grid-cols-2 gap-2">
              <TextField label="Email" value={draft.email} onChange={value => update({ email: value })} />
              <TextField label="Telepon" value={draft.phone} onChange={value => update({ phone: value })} />
            </div>
            <TextField label="Catatan kaki" value={draft.note} onChange={value => update({ note: value })} multiline />
          </div>
        </section>

        <section className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3">
          <p className="text-xs font-bold text-[#123B59]">Logo & tanda tangan</p>
          <div className="mt-2 space-y-3">
            <UploadField
              label="Logo utama"
              value={draft.logoMainUrl}
              onChange={url => update({ logoMainUrl: url })}
              hint="Biarkan kosong untuk memakai logo PSA bawaan."
            />
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#6F7F8D]">Logo mitra/partner</span>
                <button
                  type="button"
                  onClick={() => {
                    if (draft.partnerLogos.length >= 6) return;
                    commitDraft(previous => ({
                      ...previous,
                      partnerLogos: [...previous.partnerLogos, { name: '', url: '' }],
                      layout: { ...previous.layout, partnerLogos: { ...previous.layout.partnerLogos, visible: true } },
                    }));
                    setSelected('partnerLogos');
                  }}
                  disabled={draft.partnerLogos.length >= 6}
                  className="cursor-pointer text-[10px] font-bold text-[#28618F] disabled:opacity-50"
                >
                  + Tambah mitra
                </button>
              </div>
              {draft.partnerLogos.length === 0 && (
                <p className="mt-1 text-[10px] text-[#8A97A3]">Belum ada logo mitra.</p>
              )}
              <div className="mt-1.5 space-y-2">
                {draft.partnerLogos.map((partner, index) => (
                  <div key={index} className="rounded-lg border border-[#E4EAF0] bg-white p-2">
                    <div className="flex items-center gap-2">
                      <input
                        value={partner.name}
                        placeholder={`Nama mitra ${index + 1}`}
                        onChange={event => setPartnerLogo(index, { name: event.target.value })}
                        className="min-w-0 flex-1 rounded-lg border border-[#DCE4EA] px-2 py-1 text-[11px] outline-none focus:border-[#4C83B5]"
                      />
                      <button
                        type="button"
                        onClick={() => update({ partnerLogos: draft.partnerLogos.filter((_, itemIndex) => itemIndex !== index) })}
                        aria-label={`Hapus mitra ${index + 1}`}
                        className="cursor-pointer rounded-lg p-1 text-[#B84469] hover:bg-[#FCF3F6]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-1.5">
                      <UploadField
                        label={`Logo mitra ${index + 1}`}
                        value={partner.url}
                        onChange={url => {
                          commitDraft(previous => ({
                            ...previous,
                            partnerLogos: previous.partnerLogos.map((item, itemIndex) =>
                              itemIndex === index ? { ...item, url } : item
                            ),
                            layout: { ...previous.layout, partnerLogos: { ...previous.layout.partnerLogos, visible: true } },
                          }));
                          setSelected('partnerLogos');
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <UploadField
              label="Tanda tangan digital"
              value={draft.signatureUrl}
              onChange={url => update({ signatureUrl: url })}
              hint="Gunakan PNG transparan, maksimal 2 MB."
            />
            <div className="grid grid-cols-2 gap-2">
              <TextField label="Nama penandatangan" value={draft.signerName} onChange={value => update({ signerName: value })} />
              <TextField label="Jabatan" value={draft.signerRole} onChange={value => update({ signerRole: value })} />
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3">
          <p className="text-xs font-bold text-[#123B59]">Teks elemen</p>
          <p className="mt-1 text-[10px] leading-4 text-[#8A97A3]">
            Teks ini dipakai di pratinjau dan PDF; token seperti {'{certificateNumber}'}, {'{title}'}, {'{recipientName}'}, {'{nim}'}, {'{description}'}, {'{date}'}, {'{issuerName}'} dan {'{issuerRole}'} diganti dengan data sertifikat. Kosongkan untuk kembali ke bawaan.
          </p>
          <div className="mt-2 space-y-2">
            {CERTIFICATE_TEXT_KEYS.map(key => (
              <TextField
                key={key}
                label={TEXT_FIELD_LABELS[key]}
                value={draft.texts[key]}
                onChange={value => updateText(key, value)}
                multiline={key === 'description'}
              />
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#123B59]">Elemen tambahan</p>
            <Layers className="h-3.5 w-3.5 text-[#6F7F8D]" />
          </div>
          <p className="mt-1 text-[10px] leading-4 text-[#8A97A3]">
            Tambah teks, garis, kotak, atau gambar. Klik elemen di pratinjau untuk menggeser dan mengubah ukurannya.
          </p>
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            {([
              ['text', 'Teks'],
              ['line', 'Garis'],
              ['box', 'Kotak'],
              ['image', 'Gambar'],
            ] as Array<[CertificateCustomElementType, string]>).map(([type, label]) => (
              <button
                key={type}
                type="button"
                onClick={() => addCustomElement(type)}
                className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-[#DCE4EA] bg-white px-1.5 py-1.5 text-[10px] font-bold text-[#28618F] hover:bg-[#EEF5FA]"
              >
                <Plus className="h-3 w-3" /> {label}
              </button>
            ))}
            <button
              type="button"
              onClick={addPsaLogoElement}
              className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-[#F59E0B] bg-[#FFFBEB] px-1.5 py-1.5 text-[10px] font-bold text-[#92400E] hover:bg-[#FEF3C7]"
            >
              <Plus className="h-3 w-3" /> Logo PSA
            </button>
          </div>
          <p className="mt-1 text-[10px] text-[#8A97A3]">Logo PSA bawaan bisa ditambahkan sebagai elemen bebas, lalu digeser/di-resize terpisah dari logo utama.</p>
          <div className="mt-2 space-y-1.5">
            {draft.customElements.map((item, index) => (
              <div key={item.id} className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${selected === item.id ? 'border-[#4C83B5] bg-white' : 'border-[#E4EAF0] bg-white'}`}>
                <button
                  type="button"
                  onClick={() => setSelected(item.id)}
                  className="min-w-0 flex-1 cursor-pointer truncate text-left text-[10px] font-semibold text-[#123B59]"
                >
                  {index + 1}. {item.type} · {item.url === PSA_LOGO_ELEMENT_URL ? 'Logo PSA bawaan' : item.text || item.url || 'Tanpa isi'}
                </button>
                <button
                  type="button"
                  onClick={() => updateCustomElement(item.id, { z: Math.min(20, item.z + 1) })}
                  title="Naikkan lapisan"
                  className="cursor-pointer rounded p-1 text-[#6F7F8D] hover:bg-[#EEF5FA]"
                >
                  <Layers className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    commitDraft(previous => ({ ...previous, customElements: previous.customElements.filter(row => row.id !== item.id) }));
                    if (selected === item.id) setSelected(null);
                  }}
                  aria-label="Hapus elemen"
                  className="cursor-pointer rounded p-1 text-[#B84469] hover:bg-[#FCF3F6]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
            {draft.customElements.length === 0 && (
              <p className="text-[10px] text-[#8A97A3]">Belum ada elemen tambahan.</p>
            )}
          </div>
        </section>



        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#123B59] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0E2F48] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Menyimpan...' : 'Simpan konfigurasi sertifikat'}
          </button>
          {status && <span className="text-[10px] text-[#1F7A4D]">{status}</span>}
        </div>
      </div>
    </div>
  );
};
