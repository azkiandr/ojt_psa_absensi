import { api, resolveAssetUrl } from '../services/api';
import type { InternshipCertificate } from '../types';

const EXTENSION_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Pastikan nama berkas unduhan punya ekstensi yang cocok agar bisa dibuka. */
export function certificateDownloadName(
  fileName: string | undefined,
  mimeType: string | undefined,
  fallbackTitle?: string
): string {
  const base = (fileName || '').trim() || (fallbackTitle || 'sertifikat').trim() || 'sertifikat';
  if (/\.(pdf|jpe?g|png|webp)$/i.test(base)) return base;
  const extension = EXTENSION_BY_MIME[(mimeType || '').toLowerCase()] || 'pdf';
  return `${base}.${extension}`;
}

/** Cek apakah berkas sertifikat berjenis PDF. */
export function isPdfCertificate(mimeType?: string, fileName?: string): boolean {
  return (mimeType || '').toLowerCase() === 'application/pdf' || /\.pdf$/i.test(fileName || '');
}

type CertificateFileRef = Pick<InternshipCertificate, 'fileUrl' | 'mimeType' | 'fileName'>;

const blobCache = new Map<string, Promise<Blob>>();
const MAX_CACHED_FILES = 12;

function certificateFileError(status: number): Error {
  if (status === 401) return new Error('Sesi Anda berakhir. Silakan masuk kembali untuk membuka sertifikat.');
  if (status === 403) return new Error('Sertifikat belum memasuki jadwal rilis.');
  if (status === 404) return new Error('Berkas sertifikat tidak ditemukan. Hubungi admin atau mentor.');
  return new Error(`Berkas sertifikat gagal dimuat (kode ${status}). Coba lagi.`);
}

/** Ambil berkas sertifikat dari server (dengan token sesi) sebagai Blob. */
export async function fetchCertificateBlob(certificate: CertificateFileRef): Promise<Blob> {
  const url = resolveAssetUrl(certificate.fileUrl);
  const cached = blobCache.get(url);
  if (cached) {
    try {
      return await cached;
    } catch {
      blobCache.delete(url);
    }
  }

  const request = (async () => {
    const token = api.getToken();
    const response = await fetch(url, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) throw certificateFileError(response.status);
    const blob = await response.blob();
    if (blob.size === 0) throw new Error('Berkas sertifikat kosong. Hubungi admin atau mentor.');
    if ((blob.type || '').includes('application/json')) {
      throw new Error('Server mengirim data yang salah. Coba muat ulang halaman.');
    }
    return blob;
  })();

  blobCache.set(url, request);
  if (blobCache.size > MAX_CACHED_FILES) {
    const oldest = blobCache.keys().next().value;
    if (oldest) blobCache.delete(oldest);
  }

  try {
    return await request;
  } catch (error) {
    blobCache.delete(url);
    throw error;
  }
}

/** Simpan blob ke perangkat dengan nama berkas yang sudah dipastikan berekstensi. */
export function saveBlobAsFile(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
}
