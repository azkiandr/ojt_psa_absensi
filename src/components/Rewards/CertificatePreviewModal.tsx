import React, { useEffect, useState } from 'react';
import {
  Award,
  Download,
  ExternalLink,
  FileImage,
  LoaderCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import { InternshipCertificate } from '../../types';
import {
  certificateDownloadName,
  fetchCertificateBlob,
  isPdfCertificate,
  saveBlobAsFile,
} from '../../utils/certificateFile';
import { renderPdfFirstPagePng, renderPdfPages } from '../../utils/pdfPreview';

interface CertificatePreviewModalProps {
  certificate: InternshipCertificate | null;
  onClose: () => void;
  onError?: (message: string) => void;
}

/**
 * Pratinjau sertifikat langsung di aplikasi. PDF dirender menjadi gambar
 * (bukan iframe) supaya tetap terlihat di HP yang tidak punya penampil PDF.
 */
export const CertificatePreviewModal: React.FC<CertificatePreviewModalProps> = ({
  certificate,
  onClose,
  onError,
}) => {
  const [pages, setPages] = useState<string[]>([]);
  const [imageUrl, setImageUrl] = useState('');
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyAction, setBusyAction] = useState<'' | 'pdf' | 'png' | 'tab'>('');
  const [reloadKey, setReloadKey] = useState(0);

  const certificateId = certificate?.id || '';
  const isPdf = isPdfCertificate(certificate?.mimeType, certificate?.fileName);

  useEffect(() => {
    if (!certificate || !certificateId) return;
    let cancelled = false;
    let createdImageUrl = '';

    setPages([]);
    setImageUrl('');
    setBlob(null);
    setError('');
    setLoading(true);

    const load = async () => {
      try {
        const loadedBlob = await fetchCertificateBlob(certificate);
        if (cancelled) return;
        setBlob(loadedBlob);

        if (isPdf) {
          const rendered = await renderPdfPages(await loadedBlob.arrayBuffer(), { maxWidth: 1400 });
          if (cancelled) return;
          if (rendered.length === 0) throw new Error('Sertifikat tidak memiliki halaman yang bisa ditampilkan.');
          setPages(rendered.map(page => page.dataUrl));
        } else {
          createdImageUrl = URL.createObjectURL(loadedBlob);
          if (cancelled) {
            URL.revokeObjectURL(createdImageUrl);
            return;
          }
          setImageUrl(createdImageUrl);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Gagal memuat berkas sertifikat.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
      if (createdImageUrl) URL.revokeObjectURL(createdImageUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [certificateId, reloadKey]);

  useEffect(() => {
    if (!certificate) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [certificate, onClose]);

  if (!certificate) return null;

  const downloadName = certificateDownloadName(certificate.fileName, certificate.mimeType, certificate.title);

  const handleDownloadPdf = () => {
    if (!blob) {
      if (onError) onError('Berkas sertifikat belum siap. Tunggu pratinjau selesai dimuat.');
      return;
    }
    saveBlobAsFile(blob, downloadName);
  };

  const handleDownloadImage = async () => {
    if (!blob || busyAction) return;
    if (!isPdf) {
      saveBlobAsFile(blob, certificateDownloadName(certificate.fileName, certificate.mimeType, certificate.title));
      return;
    }
    setBusyAction('png');
    try {
      const png = await renderPdfFirstPagePng(await blob.arrayBuffer());
      saveBlobAsFile(png, `${downloadName.replace(/\.pdf$/i, '')}.png`);
    } catch (downloadError) {
      const message = downloadError instanceof Error
        ? downloadError.message
        : 'Gagal membuat gambar sertifikat.';
      if (onError) onError(message);
      setError(message);
    } finally {
      setBusyAction('');
    }
  };

  const handleOpenTab = () => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau ${certificate.title}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E4EAF0] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EAF2F8] text-[#28618F]">
              <Award className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-extrabold text-[#123B59]">{certificate.title}</h2>
              <p className="truncate text-[11px] font-medium text-[#6F7F8D]">
                {certificate.traineeName}{certificate.certificateNumber ? ` · No. ${certificate.certificateNumber}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E4EAF0] text-[#4C83B5] transition hover:bg-[#F4F6F8]"
            aria-label="Tutup pratinjau sertifikat"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-[260px] flex-1 overflow-auto bg-[#EEF2F5] p-3 sm:p-4">
          {loading ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 text-sm font-semibold text-[#6F7F8D]">
              <LoaderCircle className="h-6 w-6 animate-spin" /> Memuat sertifikat...
            </div>
          ) : error ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-3 px-4 text-center">
              <p className="max-w-md text-sm font-semibold text-rose-600">{error}</p>
              {blob && isPdf && (
                <p className="max-w-md text-xs leading-5 text-[#6F7F8D]">
                  Berkas aslinya tetap bisa diunduh lewat tombol <strong>Unduh PDF</strong>, atau simpan sebagai gambar.
                </p>
              )}
              <button
                type="button"
                onClick={() => setReloadKey(value => value + 1)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE4EA] bg-white px-3.5 py-2 text-xs font-bold text-[#123B59] transition hover:bg-[#F4F6F8]"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Coba lagi
              </button>
            </div>
          ) : pages.length > 0 ? (
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
              {pages.map((pageUrl, index) => (
                <img
                  key={`page-${index}`}
                  src={pageUrl}
                  alt={`Sertifikat ${certificate.title} halaman ${index + 1}`}
                  className="w-full rounded-lg border border-[#DCE4EA] bg-white shadow-sm"
                />
              ))}
              {pages.length > 1 && (
                <p className="pb-1 text-center text-[11px] font-medium text-[#6F7F8D]">{pages.length} halaman</p>
              )}
            </div>
          ) : imageUrl ? (
            <div className="flex h-full min-h-[260px] items-center justify-center">
              <img
                src={imageUrl}
                alt={`Sertifikat ${certificate.title}`}
                className="max-h-[70vh] w-auto max-w-full rounded-lg border border-[#DCE4EA] bg-white object-contain shadow-sm"
              />
            </div>
          ) : (
            <div className="flex h-full min-h-[260px] items-center justify-center text-sm font-semibold text-[#6F7F8D]">
              Tidak ada isi yang bisa ditampilkan.
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E4EAF0] px-4 py-3 sm:px-5">
          <p className="text-[11px] text-[#6F7F8D]">
            Simpan sebagai <strong>gambar</strong> bila PDF tidak bisa dibuka di perangkat Anda.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {isPdf && (
              <button
                type="button"
                onClick={() => void handleDownloadImage()}
                disabled={!blob || busyAction !== ''}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE4EA] px-3.5 py-2 text-xs font-bold text-[#123B59] transition hover:bg-[#F4F6F8] disabled:opacity-60"
              >
                {busyAction === 'png'
                  ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                  : <FileImage className="h-3.5 w-3.5" />}
                Unduh Gambar
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenTab}
              disabled={!blob}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE4EA] px-3.5 py-2 text-xs font-bold text-[#123B59] transition hover:bg-[#F4F6F8] disabled:opacity-60"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Buka di Tab Baru
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={!blob}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#123B59] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#0D2F47] disabled:opacity-60"
            >
              <Download className="h-3.5 w-3.5" /> {isPdf ? 'Unduh PDF' : 'Unduh'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
