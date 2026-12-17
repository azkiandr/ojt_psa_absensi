import React, { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  CalendarDays,
  Download,
  ExternalLink,
  Eye,
  FileText,
  LayoutTemplate,
  LoaderCircle,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../../services/api';
import { useApp } from '../../context/AppContext';
import { InternshipCertificate } from '../../types';
import { buildCertificatePdf, CERTIFICATE_TEMPLATES, getCertificateTemplate } from '../../utils/certificateTemplate';
import { certificateDownloadName, fetchCertificateBlob, saveBlobAsFile } from '../../utils/certificateFile';
import { promptCancelApprovalReason } from '../../utils/cancelApproval';
import { PageHeader } from '../PageHeader';
import { CertificateTemplatePreview } from './CertificateTemplatePreview';
import { CertificatePreviewModal } from './CertificatePreviewModal';
import { CertificateThumbnail } from './CertificateThumbnail';

const MAX_CERTIFICATE_BYTES = 2.5 * 1024 * 1024;

const todayInput = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

const formatCertificateDate = (value: string) => {
  const date = new Date(`${value}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
};

const formatFileSize = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '-';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const CertificatePortfolioView: React.FC = () => {
  const { currentUser, users, certificateSettings } = useApp();
  const isTrainee = currentUser.role === 'trainee';
  const canManage = currentUser.role === 'admin' || currentUser.role === 'mentor';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [downloadingCertificateId, setDownloadingCertificateId] = useState('');
  const [previewCertificate, setPreviewCertificate] = useState<InternshipCertificate | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [certificates, setCertificates] = useState<InternshipCertificate[]>([]);
  const [certificateFile, setCertificateFile] = useState<File | null>(null);
  const [certMode, setCertMode] = useState<'template' | 'upload'>('template');
  const [templateId, setTemplateId] = useState(CERTIFICATE_TEMPLATES[0].id);
  const [numberAuto, setNumberAuto] = useState(true);
  const [numberRefreshKey, setNumberRefreshKey] = useState(0);
  const certificateInputRef = useRef<HTMLInputElement>(null);
  const [certForm, setCertForm] = useState({
    traineeId: '',
    title: 'Sertifikat Kelulusan Magang',
    certificateNumber: '',
    portfolioUrl: '',
    issuedDate: todayInput(),
    availableFrom: '',
    description: '',
  });
  // Filter penerima bertingkat: peran → batch → jurusan → nama.
  const [recipientRole, setRecipientRole] = useState<'all' | 'trainee' | 'mentor' | 'admin'>('trainee');
  const [recipientBatch, setRecipientBatch] = useState('all');
  const [recipientKejuruan, setRecipientKejuruan] = useState('all');
  const [listRole, setListRole] = useState<'all' | 'trainee' | 'mentor' | 'admin'>('all');
  const [listBatch, setListBatch] = useState('all');
  const [listJurusan, setListJurusan] = useState('all');
  const [listSearch, setListSearch] = useState('');

  const recipients = users
    .filter(user => user.role === 'trainee' || user.role === 'mentor' || user.role === 'admin')
    .sort((a, b) => a.name.localeCompare(b.name, 'id-ID'));

  const rolePool = recipients.filter(user => recipientRole === 'all' || user.role === recipientRole);
  const batchOptions = [...new Set(rolePool.map(user => user.batchName).filter((value): value is string => Boolean(value)))]
    .sort((a, b) => a.localeCompare(b, 'id-ID'));
  const jurusanOptions = [...new Set(rolePool.map(user => user.kejuruanName).filter((value): value is string => Boolean(value)))]
    .sort((a, b) => a.localeCompare(b, 'id-ID'));

  const filteredRecipients = rolePool.filter(user => {
    if (recipientBatch !== 'all' && (user.batchName || '') !== recipientBatch) return false;
    if (recipientKejuruan !== 'all' && (user.kejuruanName || '') !== recipientKejuruan) return false;
    return true;
  });

  const isBulkRecipient = certForm.traineeId === '__all__';
  const recipientsToIssue = isBulkRecipient
    ? filteredRecipients.filter(user => user.role === 'trainee')
    : filteredRecipients.filter(user => user.id === certForm.traineeId);

  const roleLabel = (role: string) =>
    role === 'trainee' ? 'Peserta' : role === 'mentor' ? 'Mentor' : 'Instruktur';

  const selectedRecipient = recipients.find(recipient => recipient.id === certForm.traineeId);
  const activeTemplate = getCertificateTemplate(templateId);

  const listBatchOptions = [...new Set(recipients.map(user => user.batchName).filter((value): value is string => Boolean(value)))]
    .sort((a, b) => a.localeCompare(b, 'id-ID'));
  const listJurusanOptions = [...new Set(recipients.map(user => user.kejuruanName).filter((value): value is string => Boolean(value)))]
    .sort((a, b) => a.localeCompare(b, 'id-ID'));
  const visibleCertificates = certificates.filter(certificate => {
    const owner = recipients.find(user => user.id === certificate.traineeId);
    if (listRole !== 'all' && (owner?.role || 'trainee') !== listRole) return false;
    if (listBatch !== 'all' && (owner?.batchName || '') !== listBatch) return false;
    if (listJurusan !== 'all' && (owner?.kejuruanName || '') !== listJurusan) return false;
    if (listSearch.trim() && !`${certificate.traineeName} ${certificate.traineeNim}`.toLowerCase().includes(listSearch.trim().toLowerCase())) return false;
    return true;
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const certRes = await api.getCertificates();
      setCertificates(certRes.certificates);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Gagal memuat sertifikat.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  // Nomor sertifikat otomatis mengikuti penerima & tanggal terbit
  // (B03-007/OJT/WEB/PSA/XII/2026).
  useEffect(() => {
    if (!canManage || !numberAuto || !certForm.traineeId || isBulkRecipient) return;
    let cancelled = false;
    const loadNumber = async () => {
      try {
        const result = await api.getNextCertificateNumber(certForm.issuedDate, certForm.traineeId);
        if (!cancelled && result.certificateNumber) {
          setCertForm(previous => ({ ...previous, certificateNumber: result.certificateNumber }));
        }
      } catch {
        // Kegagalan mengambil nomor otomatis tidak menghalangi penerbitan.
      }
    };
    void loadNumber();
    return () => { cancelled = true; };
  }, [canManage, numberAuto, certForm.traineeId, certForm.issuedDate, numberRefreshKey, isBulkRecipient]);

  const issueCertificate = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!certForm.traineeId) {
      setError('Pilih penerima yang akan menerima sertifikat.');
      return;
    }
    if (certMode === 'upload' && !certificateFile) {
      setError('Unggah berkas sertifikat (PDF atau gambar) terlebih dahulu.');
      return;
    }
    if (certMode === 'upload' && certificateFile) {
      if (certificateFile.size > MAX_CERTIFICATE_BYTES) {
        setError('Ukuran berkas sertifikat maksimal 2,5 MB.');
        return;
      }
      if (!/\.(pdf|jpe?g|png|webp)$/i.test(certificateFile.name)) {
        setError('Berkas sertifikat harus PDF, JPG, PNG, atau WEBP.');
        return;
      }
    }
    if (certForm.portfolioUrl.trim()) {
      try {
        const url = new URL(certForm.portfolioUrl.trim());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('invalid');
      } catch {
        setError('Tautan portofolio harus URL HTTP/HTTPS yang valid.');
        return;
      }
    }

    setSaving(true);
    try {
      if (!recipientsToIssue.length) {
        setError('Tidak ada penerima yang cocok dengan filter. Ubah filter penerima.');
        return;
      }
      let successCount = 0;
      const failures: string[] = [];
      for (const recipient of recipientsToIssue) {
        try {
          let fileToSend = certificateFile;
          if (certMode === 'template') {
            fileToSend = await buildCertificatePdf({
              templateId,
              title: certForm.title.trim(),
              recipientName: recipient.name,
              nim: recipient.nim,
              description: certForm.description.trim(),
              issuedDate: certForm.issuedDate,
              certificateNumber: isBulkRecipient ? '' : certForm.certificateNumber.trim(),
              portfolioUrl: certForm.portfolioUrl.trim(),
              issuerName: currentUser.name,
              issuerRole: currentUser.role === 'admin' ? 'Admin' : 'Mentor',
              settings: certificateSettings,
              signatureUrl: currentUser.signatureUrl || undefined,
              signedBy: currentUser.id,
              signedByName: currentUser.name,
              signedByRole: currentUser.role === 'admin' ? 'Admin' : 'Mentor',
              signedAt: certForm.issuedDate,
            });
          }
          if (!fileToSend) throw new Error('Berkas sertifikat belum siap.');
          await api.issueCertificate({
            traineeId: recipient.id,
            title: certForm.title.trim(),
            description: certForm.description.trim(),
            certificateNumber: isBulkRecipient ? '' : certForm.certificateNumber.trim(),
            portfolioUrl: certForm.portfolioUrl.trim(),
            issuedDate: certForm.issuedDate,
            availableFrom: certForm.availableFrom || undefined,
            file: fileToSend,
          });
          successCount += 1;
        } catch (recipientError) {
          failures.push(`${recipient.name}: ${recipientError instanceof Error ? recipientError.message : 'gagal'}`);
        }
      }
      setNotice(
        failures.length
          ? `${successCount} sertifikat berhasil diterbitkan. ${failures.length} gagal: ${failures.slice(0, 3).join('; ')}`
          : `${successCount} sertifikat berhasil diterbitkan dan langsung tersedia di akun penerima${certForm.availableFrom ? ` mulai ${certForm.availableFrom}` : ''}.`
      );
      setCertForm({
        traineeId: '',
        title: 'Sertifikat Kelulusan Magang',
        certificateNumber: '',
        portfolioUrl: '',
        issuedDate: todayInput(),
        availableFrom: '',
        description: '',
      });
      setCertificateFile(null);
      setNumberAuto(true);
      setNumberRefreshKey(previous => previous + 1);
      if (certificateInputRef.current) certificateInputRef.current.value = '';
      await loadData();
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : 'Gagal menerbitkan sertifikat.');
    } finally {
      setSaving(false);
    }
  };

  const deleteCertificate = async (certificate: InternshipCertificate) => {
    if (!window.confirm(`Hapus sertifikat "${certificate.title}" milik ${certificate.traineeName}? Penerima tidak akan dapat mengunduhnya lagi.`)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.deleteCertificate(certificate.id);
      setCertificates(previous => previous.filter(item => item.id !== certificate.id));
      setNotice('Sertifikat berhasil dihapus.');
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Gagal menghapus sertifikat.');
    } finally {
      setSaving(false);
    }
  };

  const cancelCertificateApproval = async (certificate: InternshipCertificate) => {
    const reason = promptCancelApprovalReason(
      `penerbitan sertifikat "${certificate.title}" milik ${certificate.traineeName}`
    );
    if (!reason) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await api.cancelCertificateApproval(certificate.id, reason);
      setNotice(result.message);
      setPreviewCertificate(previous => previous?.id === certificate.id ? null : previous);
      await loadData();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : 'Gagal membatalkan penerbitan sertifikat.');
    } finally {
      setSaving(false);
    }
  };

  const downloadCertificate = async (certificate: InternshipCertificate) => {
    setDownloadingCertificateId(certificate.id);
    setError('');
    try {
      const blob = await fetchCertificateBlob(certificate);
      saveBlobAsFile(blob, certificateDownloadName(certificate.fileName, certificate.mimeType, certificate.title));
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'Sertifikat gagal diunduh.');
    } finally {
      setDownloadingCertificateId('');
    }
  };

  return (
    <section className="w-full min-w-0 space-y-5">
      <PageHeader
        eyebrow="SERTIFIKAT & PORTOFOLIO"
        title="Sertifikat & Portofolio"
        description={isTrainee
          ? 'Lihat dan unduh sertifikat magang Anda. Tautan portofolio yang diterbitkan mentor/admin juga tersedia di sini.'
          : 'Terbitkan sertifikat magang, lampirkan catatan pencapaian, dan tambahkan tautan portofolio peserta secara terpisah dari katalog reward.'}
      />

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">{notice}</div>}

      {loading ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-[#E4EAF0] bg-white p-12 text-sm font-semibold text-[#6F7F8D]">
          <LoaderCircle className="h-5 w-5 animate-spin" /> Memuat sertifikat...
        </div>
      ) : (
        <div className="space-y-5">
          {canManage && (
            <form onSubmit={issueCertificate} className="rounded-2xl border border-[#E4EAF0] bg-white p-5 shadow-sm">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF2F8] text-[#28618F]">
                  <Award className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-bold text-[#123B59]">Terbitkan Sertifikat / Portofolio</h2>
                  <p className="mt-1 text-xs leading-5 text-[#6F7F8D]">
                    Pilih template, isi nama penerima dan tanggal terbit, lalu Terbitkan. Sertifikat PDF langsung dibuat dari template dan tampil di akun penerima. Anda juga dapat mengunggah berkas sertifikat sendiri.
                  </p>
                </div>
              </div>

              <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 sm:col-span-2">
                      <label className="text-xs font-bold text-[#6F7F8D]">1. Peran penerima
                        <select
                          value={recipientRole}
                          onChange={event => {
                            setRecipientRole(event.target.value as 'all' | 'trainee' | 'mentor' | 'admin');
                            setRecipientBatch('all');
                            setRecipientKejuruan('all');
                            setCertForm(previous => ({ ...previous, traineeId: '' }));
                          }}
                          className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                        >
                          <option value="all">Semua peran</option>
                          <option value="trainee">Peserta</option>
                          <option value="mentor">Mentor</option>
                          <option value="admin">Instruktur</option>
                        </select>
                      </label>

                      <label className="text-xs font-bold text-[#6F7F8D]">2. Batch
                        <select
                          value={recipientBatch}
                          onChange={event => {
                            setRecipientBatch(event.target.value);
                            setCertForm(previous => ({ ...previous, traineeId: '' }));
                          }}
                          className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                        >
                          <option value="all">Semua batch</option>
                          {batchOptions.map(batch => (
                            <option key={batch} value={batch}>{batch}</option>
                          ))}
                        </select>
                      </label>

                      <label className="text-xs font-bold text-[#6F7F8D]">3. Jurusan
                        <select
                          value={recipientKejuruan}
                          onChange={event => {
                            setRecipientKejuruan(event.target.value);
                            setCertForm(previous => ({ ...previous, traineeId: '' }));
                          }}
                          className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                        >
                          <option value="all">Semua jurusan</option>
                          {jurusanOptions.map(jurusan => (
                            <option key={jurusan} value={jurusan}>{jurusan}</option>
                          ))}
                        </select>
                      </label>

                      <label className="text-xs font-bold text-[#6F7F8D]">4. Nama penerima
                        <select
                          required
                          value={certForm.traineeId}
                          onChange={event => setCertForm({ ...certForm, traineeId: event.target.value })}
                          className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                        >
                          <option value="">Pilih penerima</option>
                          {(recipientRole === 'all' || recipientRole === 'trainee') && filteredRecipients.some(user => user.role === 'trainee') && (
                            <option value="__all__">
                              Semua peserta terpilih ({filteredRecipients.filter(user => user.role === 'trainee').length})
                            </option>
                          )}
                          {filteredRecipients.map(recipient => (
                            <option key={recipient.id} value={recipient.id}>
                              {roleLabel(recipient.role)} · {recipient.name} · Absen {recipient.noAbsen || '—'}{recipient.status !== 'active' ? ' (nonaktif)' : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {isBulkRecipient && (
                      <p className="text-[11px] font-semibold text-[#28618F] sm:col-span-2">
                        Sertifikat akan diterbitkan untuk {filteredRecipients.filter(user => user.role === 'trainee').length} peserta sesuai filter batch & jurusan di atas.
                      </p>
                    )}

                    <label className="text-xs font-bold text-[#6F7F8D]">Judul sertifikat
                      <input
                        required
                        maxLength={150}
                        value={certForm.title}
                        onChange={event => setCertForm({ ...certForm, title: event.target.value })}
                        placeholder="Sertifikat Kelulusan Magang"
                        className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                      />
                    </label>

                    <label className="text-xs font-bold text-[#6F7F8D]">Nomor sertifikat
                      <span className="mt-1.5 flex gap-2">
                        <input
                          maxLength={100}
                          value={certForm.certificateNumber}
                          onChange={event => {
                            setNumberAuto(false);
                            setCertForm({ ...certForm, certificateNumber: event.target.value });
                          }}
                          placeholder="B03-007/OJT/WEB/PSA/XII/2026"
                          className="min-w-0 flex-1 rounded-xl border border-[#DCE4EA] px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setNumberAuto(true);
                            setNumberRefreshKey(previous => previous + 1);
                          }}
                          className="shrink-0 rounded-xl border border-[#DCE4EA] px-3 text-[11px] font-bold text-[#28618F] transition hover:bg-[#F5FAFE]"
                        >
                          Otomatis
                        </button>
                      </span>
                      <span className="mt-1 block text-[11px] font-medium text-[#6F7F8D]">
                        {numberAuto
                          ? 'Otomatis: batch + nomor urut absen / OJT|MTR|INS / kode jurusan 3 huruf / PSA / bulan romawi / tahun terbit.'
                          : 'Nomor diubah manual. Tekan Otomatis untuk mengambil nomor penerima & tanggal terbit.'}
                      </span>
                    </label>

                    <label className="text-xs font-bold text-[#6F7F8D]">Tanggal terbit
                      <input
                        required
                        type="date"
                        max={todayInput()}
                        value={certForm.issuedDate}
                        onChange={event => setCertForm({ ...certForm, issuedDate: event.target.value })}
                        className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                      />
                    </label>

                    <label className="text-xs font-bold text-[#6F7F8D]">Jadwal rilis (opsional)
                      <input
                        type="date"
                        min={certForm.issuedDate}
                        value={certForm.availableFrom}
                        onChange={event => setCertForm({ ...certForm, availableFrom: event.target.value })}
                        className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                      />
                      <span className="mt-1 block text-[11px] font-medium text-[#6F7F8D]">
                        Kosongkan agar sertifikat langsung dapat diunduh. Jika diisi, penerima baru bisa mengunduh mulai tanggal tersebut.
                      </span>
                    </label>

                    <label className="text-xs font-bold text-[#6F7F8D]">Tautan portofolio
                      <input
                        type="url"
                        maxLength={2048}
                        value={certForm.portfolioUrl}
                        onChange={event => setCertForm({ ...certForm, portfolioUrl: event.target.value })}
                        placeholder="https://..."
                        className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                      />
                    </label>

                    {certMode === 'upload' && (
                      <label className="text-xs font-bold text-[#6F7F8D]">Berkas sertifikat
                        <input
                          ref={certificateInputRef}
                          type="file"
                          accept="application/pdf,image/jpeg,image/png,image/webp"
                          onChange={event => setCertificateFile(event.target.files?.[0] || null)}
                          className="mt-1.5 w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2 text-sm font-medium text-[#123B59] file:mr-3 file:rounded-lg file:border-0 file:bg-[#EAF2F8] file:px-3 file:py-2 file:text-xs file:font-bold file:text-[#28618F]"
                        />
                        <span className="mt-1 block text-[11px] font-medium text-[#6F7F8D]">
                          {certificateFile ? `${certificateFile.name} · ${formatFileSize(certificateFile.size)}` : 'PDF, JPG, PNG, atau WEBP. Maksimal 2,5 MB.'}
                        </span>
                      </label>
                    )}
                  </div>

                  <label className="text-xs font-bold text-[#6F7F8D]">Deskripsi / catatan portofolio
                    <textarea
                      rows={3}
                      maxLength={5000}
                      value={certForm.description}
                      onChange={event => setCertForm({ ...certForm, description: event.target.value })}
                      placeholder="Ringkasan pencapaian, kompetensi, proyek, atau catatan portofolio peserta"
                      className="mt-1.5 w-full resize-y rounded-xl border border-[#DCE4EA] px-3 py-2.5 text-sm font-medium text-[#123B59] outline-none focus:border-[#4C83B5]"
                    />
                  </label>
                </div>

                <div className="space-y-3">
                  <div>
                    <span className="text-xs font-bold text-[#6F7F8D]">Cara pembuatan berkas</span>
                    <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setCertMode('template')}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                          certMode === 'template'
                            ? 'border-[#4C83B5] bg-[#F5FAFE] text-[#123B59] ring-1 ring-[#4C83B5]'
                            : 'border-[#DCE4EA] bg-white text-[#6F7F8D] hover:border-[#C7D3DD]'
                        }`}
                      >
                        <LayoutTemplate className="h-3.5 w-3.5" /> Gunakan template
                      </button>
                      <button
                        type="button"
                        onClick={() => setCertMode('upload')}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                          certMode === 'upload'
                            ? 'border-[#4C83B5] bg-[#F5FAFE] text-[#123B59] ring-1 ring-[#4C83B5]'
                            : 'border-[#DCE4EA] bg-white text-[#6F7F8D] hover:border-[#C7D3DD]'
                        }`}
                      >
                        <Upload className="h-3.5 w-3.5" /> Unggah berkas sendiri
                      </button>
                    </div>
                  </div>

                  {certMode === 'template' ? (
                    <>
                      <div>
                        <span className="text-xs font-bold text-[#6F7F8D]">Template sertifikat</span>
                        <div className="mt-1.5 space-y-2">
                          {CERTIFICATE_TEMPLATES.map(template => (
                            <button
                              key={template.id}
                              type="button"
                              onClick={() => setTemplateId(template.id)}
                              className={`flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                                templateId === template.id
                                  ? 'border-[#4C83B5] bg-[#F5FAFE] ring-1 ring-[#4C83B5]'
                                  : 'border-[#DCE4EA] bg-white hover:border-[#C7D3DD]'
                              }`}
                            >
                              <span
                                className="mt-0.5 h-6 w-6 shrink-0 rounded-lg"
                                style={{ background: template.primary, border: `2px solid ${template.accent}` }}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block text-xs font-bold text-[#123B59]">{template.name}</span>
                                <span className="mt-0.5 block text-[11px] leading-4 text-[#6F7F8D]">{template.description}</span>
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <span className="text-xs font-bold text-[#6F7F8D]">Pratinjau sertifikat</span>
                        <div className="mt-1.5">
                          <CertificateTemplatePreview
                            template={activeTemplate}
                            title={certForm.title}
                            recipientName={isBulkRecipient ? 'Semua Peserta Terpilih' : selectedRecipient?.name || ''}
                            nim={isBulkRecipient ? '' : selectedRecipient?.nim || ''}
                            description={certForm.description}
                            issuedDate={certForm.issuedDate}
                            certificateNumber={certForm.certificateNumber}
                            issuerName={currentUser.name}
                            issuerRole={currentUser.role === 'admin' ? 'Admin' : 'Mentor'}
                            signatureUrl={currentUser.signatureUrl}
                            signedBy={currentUser.id}
                            signedByName={currentUser.name}
                            signedByRole={currentUser.role === 'admin' ? 'Admin' : 'Mentor'}
                            signedAt={certForm.issuedDate}
                            settings={certificateSettings}
                          />
                        </div>
                        <p className="mt-1.5 text-[11px] leading-4 text-[#6F7F8D]">
                          Pratinjau dibuat otomatis dari nama penerima dan tanggal terbit. Saat Terbitkan, berkas sertifikat PDF akan langsung dibuat dari template ini.
                        </p>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs leading-5 text-[#6F7F8D]">
                      Pilih berkas sertifikat (PDF, JPG, PNG, atau WEBP, maksimal 2,5 MB). Bila Anda tidak punya berkas siap, kembali ke pilihan template agar sertifikat dibuat otomatis.
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-3 border-t border-[#EEF1F4] pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-[#6F7F8D]">Sertifikat dan tautan portofolio akan langsung muncul pada akun penerima.</p>
                <button
                  disabled={saving || recipients.length === 0}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#123B59] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60"
                >
                  {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  {saving ? 'Menerbitkan...' : 'Terbitkan & Kirim'}
                </button>
              </div>
            </form>
          )}

          {canManage && certificates.length > 0 && (
            <div className="rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">Filter Penerima Sertifikat</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <select
                  value={listRole}
                  onChange={event => { setListRole(event.target.value as 'all' | 'trainee' | 'mentor' | 'admin'); setListBatch('all'); setListJurusan('all'); }}
                  className="w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2 text-xs font-semibold text-[#123B59] outline-none focus:border-[#4C83B5]"
                >
                  <option value="all">Semua peran</option>
                  <option value="trainee">Peserta</option>
                  <option value="mentor">Mentor</option>
                  <option value="admin">Instruktur</option>
                </select>
                <select
                  value={listBatch}
                  onChange={event => setListBatch(event.target.value)}
                  className="w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2 text-xs font-semibold text-[#123B59] outline-none focus:border-[#4C83B5]"
                >
                  <option value="all">Semua batch</option>
                  {listBatchOptions.map(batch => <option key={batch} value={batch}>{batch}</option>)}
                </select>
                <select
                  value={listJurusan}
                  onChange={event => setListJurusan(event.target.value)}
                  className="w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2 text-xs font-semibold text-[#123B59] outline-none focus:border-[#4C83B5]"
                >
                  <option value="all">Semua jurusan</option>
                  {listJurusanOptions.map(jurusan => <option key={jurusan} value={jurusan}>{jurusan}</option>)}
                </select>
                <input
                  value={listSearch}
                  onChange={event => setListSearch(event.target.value)}
                  placeholder="Cari nama / NIM penerima..."
                  className="w-full rounded-xl border border-[#DCE4EA] bg-white px-3 py-2 text-xs font-semibold text-[#123B59] outline-none focus:border-[#4C83B5]"
                />
              </div>
            </div>
          )}

          {certificates.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#C7D3DD] bg-white p-12 text-center text-sm text-[#6F7F8D]">
              <Award className="mx-auto mb-3 h-9 w-9 text-[#4C83B5]" />
              {isTrainee
                ? 'Belum ada sertifikat atau portofolio yang diterbitkan untuk akun Anda.'
                : 'Belum ada sertifikat yang diterbitkan. Gunakan formulir di atas untuk mengirim sertifikat dan portofolio ke penerima.'}
            </div>
          ) : visibleCertificates.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#C7D3DD] bg-white p-10 text-center text-sm text-[#6F7F8D]">
              Tidak ada sertifikat yang cocok dengan filter penerima.
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {visibleCertificates.map(certificate => {
                const isRevoked = certificate.status === 'revoked';
                return (
                <article key={certificate.id} className="flex flex-col rounded-2xl border border-[#E4EAF0] bg-white p-4 shadow-sm">
                  <CertificateThumbnail
                    certificate={certificate}
                    onClick={certificate.isAvailable === false || isRevoked ? undefined : () => setPreviewCertificate(certificate)}
                  />

                  <div className="mt-3 flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <h2 className="font-extrabold leading-5 text-[#123B59]">{certificate.title}</h2>
                      {isRevoked && (
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">Penerbitan Dibatalkan</span>
                      )}
                      {!isTrainee && (
                        <p className="mt-1 truncate text-xs font-semibold text-[#4C83B5]">
                          {certificate.traineeName} · {certificate.traineeNim}
                        </p>
                      )}
                      {certificate.certificateNumber && (
                        <p className="mt-1 text-[11px] font-medium text-[#6F7F8D]">No. {certificate.certificateNumber}</p>
                      )}
                    </div>
                  </div>

                  {certificate.description && (
                    <p className="mt-3 line-clamp-3 text-sm leading-5 text-[#6F7F8D]">{certificate.description}</p>
                  )}

                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] font-medium text-[#6F7F8D]">
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="h-3.5 w-3.5" /> {formatCertificateDate(certificate.issuedDate)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <FileText className="h-3.5 w-3.5" /> {formatFileSize(certificate.fileSize)}
                    </span>
                    <span>Diterbitkan oleh {certificate.issuedByName || '-'}</span>
                    {certificate.availableFrom && (
                      <span className="inline-flex items-center gap-1 font-semibold text-[#C05621]">
                        <CalendarDays className="h-3.5 w-3.5" /> Rilis {formatCertificateDate(certificate.availableFrom)}
                      </span>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#EEF1F4] pt-3">
                    <button
                      type="button"
                      disabled={certificate.isAvailable === false || isRevoked}
                      onClick={() => setPreviewCertificate(certificate)}
                      title={certificate.isAvailable === false ? `Sertifikat dapat dilihat mulai ${certificate.availableFrom}` : isRevoked ? 'Penerbitan sertifikat telah dibatalkan' : 'Lihat sertifikat'}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE4EA] px-3.5 py-2 text-xs font-bold text-[#123B59] transition hover:bg-[#F4F6F8] disabled:opacity-60"
                    >
                      <Eye className="h-3.5 w-3.5" /> Lihat
                    </button>
                    <button
                      type="button"
                      disabled={downloadingCertificateId === certificate.id || certificate.isAvailable === false || isRevoked}
                      onClick={() => void downloadCertificate(certificate)}
                      title={certificate.isAvailable === false ? `Sertifikat dapat diunduh mulai ${certificate.availableFrom}` : isRevoked ? 'Penerbitan sertifikat telah dibatalkan' : undefined}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#123B59] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0D2F47] disabled:opacity-60"
                    >
                      {downloadingCertificateId === certificate.id
                        ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                        : <Download className="h-3.5 w-3.5" />}
                      {isRevoked
                        ? 'Dicabut'
                        : certificate.isAvailable === false
                        ? 'Terjadwal'
                        : downloadingCertificateId === certificate.id ? 'Mengunduh...' : 'Unduh Sertifikat'}
                    </button>
                    {certificate.portfolioUrl && (
                      <a
                        href={certificate.portfolioUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE4EA] px-3 py-2 text-xs font-bold text-[#123B59] hover:bg-[#F4F6F8]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Portofolio
                      </a>
                    )}
                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2">
                        {!isRevoked && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void cancelCertificateApproval(certificate)}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                          >
                            Batalkan Penerbitan
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void deleteCertificate(certificate)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Hapus
                        </button>
                      </div>
                    )}
                  </div>
                </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      <CertificatePreviewModal
        certificate={previewCertificate}
        onClose={() => setPreviewCertificate(null)}
        onError={message => setError(message)}
      />
    </section>
  );
};
