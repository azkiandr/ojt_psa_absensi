import React, { useEffect, useState } from 'react';
import { Award, LoaderCircle, LockKeyhole } from 'lucide-react';
import type { InternshipCertificate } from '../../types';
import { fetchCertificateBlob, isPdfCertificate } from '../../utils/certificateFile';
import { renderPdfPages } from '../../utils/pdfPreview';

const thumbnailCache = new Map<string, Promise<string>>();
const MAX_CACHED_THUMBNAILS = 24;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gambar sertifikat gagal dibaca.'));
    reader.readAsDataURL(blob);
  });
}

function loadThumbnail(certificate: InternshipCertificate): Promise<string> {
  const key = certificate.fileUrl;
  const cached = thumbnailCache.get(key);
  if (cached) {
    cached.catch(() => thumbnailCache.delete(key));
    return cached;
  }

  const request = (async () => {
    const blob = await fetchCertificateBlob(certificate);
    if (isPdfCertificate(certificate.mimeType, certificate.fileName)) {
      const [firstPage] = await renderPdfPages(await blob.arrayBuffer(), {
        maxWidth: 520,
        maxPages: 1,
        imageType: 'jpeg',
        quality: 0.85,
      });
      if (!firstPage) throw new Error('Halaman sertifikat tidak dapat dibuka.');
      return firstPage.dataUrl;
    }
    return blobToDataUrl(blob);
  })();

  thumbnailCache.set(key, request);
  if (thumbnailCache.size > MAX_CACHED_THUMBNAILS) {
    const oldest = thumbnailCache.keys().next().value;
    if (oldest) thumbnailCache.delete(oldest);
  }
  request.catch(() => thumbnailCache.delete(key));
  return request;
}

interface CertificateThumbnailProps {
  certificate: InternshipCertificate;
  className?: string;
  onClick?: () => void;
}

/**
 * Cuplikan halaman pertama sertifikat, dirender sebagai gambar supaya tampil
 * seperti katalog reward di semua perangkat (termasuk HP tanpa penampil PDF).
 */
export const CertificateThumbnail: React.FC<CertificateThumbnailProps> = ({
  certificate,
  className = '',
  onClick,
}) => {
  const locked = certificate.isAvailable === false;
  const [image, setImage] = useState('');
  const [loading, setLoading] = useState(!locked);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (locked) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    loadThumbnail(certificate)
      .then(dataUrl => {
        if (!cancelled) setImage(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [certificate.fileUrl, locked]);

  const content = (
    <div className={`relative overflow-hidden rounded-xl border border-[#E4EAF0] bg-[#F7F9FB] ${className}`}>
      <div className="aspect-[297/210] w-full">
        {locked ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#F4F6F8] text-center text-[10px] font-semibold text-[#6F7F8D]">
            <LockKeyhole className="h-5 w-5 text-[#8FA3B3]" />
            Terkunci sampai jadwal rilis
          </div>
        ) : loading ? (
          <div className="flex h-full w-full items-center justify-center gap-1.5 text-[10px] font-semibold text-[#8FA3B3]">
            <LoaderCircle className="h-4 w-4 animate-spin" /> Memuat cuplikan...
          </div>
        ) : image ? (
          <img
            src={image}
            alt={`Cuplikan ${certificate.title}`}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-[10px] font-semibold text-[#8FA3B3]">
            <Award className="h-5 w-5" />
            {failed ? 'Cuplikan tidak tersedia' : 'Sertifikat'}
          </div>
        )}
      </div>
    </div>
  );

  if (!onClick || locked) return content;

  return (
    <button
      type="button"
      onClick={onClick}
      className="group block w-full cursor-zoom-in text-left"
      title="Klik untuk memperbesar sertifikat"
    >
      {content}
      <span className="sr-only">Lihat sertifikat {certificate.title}</span>
    </button>
  );
};
