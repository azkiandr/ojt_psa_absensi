import type { PDFPageProxy } from 'pdfjs-dist';

type PdfJsModule = typeof import('pdfjs-dist');

let pdfJsPromise: Promise<PdfJsModule> | null = null;

/**
 * Muat pdf.js beserta worker-nya. Worker disalin Vite sebagai aset lokal,
 * jadi pratinjau tetap berjalan tanpa koneksi internet.
 */
async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const [pdfjs, worker] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    })().catch(error => {
      pdfJsPromise = null;
      throw error;
    });
  }
  return pdfJsPromise;
}

export interface RenderedPdfPage {
  dataUrl: string;
  width: number;
  height: number;
}

export interface RenderPdfOptions {
  /** Lebar maksimum gambar hasil render (piksel). */
  maxWidth?: number;
  /** Batasi jumlah halaman yang dirender. */
  maxPages?: number;
  imageType?: 'jpeg' | 'png';
  quality?: number;
}

async function openPdf(data: ArrayBuffer) {
  const pdfjs = await getPdfJs();
  // pdf.js memindahkan buffer ke worker, jadi kirim salinan agar buffer asli tetap terpakai.
  const bytes = new Uint8Array(data.slice(0));
  return pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
  }).promise;
}

function renderPageToCanvas(page: PDFPageProxy, scale: number): HTMLCanvasElement {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Perangkat ini tidak mendukung pratinjau gambar sertifikat.');
  context.fillStyle = '#FFFFFF';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Render halaman PDF menjadi gambar (data URL) agar bisa dilihat di semua
 * perangkat, termasuk browser HP yang tidak punya penampil PDF bawaan.
 */
export async function renderPdfPages(
  data: ArrayBuffer,
  options: RenderPdfOptions = {}
): Promise<RenderedPdfPage[]> {
  const maxWidth = options.maxWidth ?? 1400;
  const imageType = options.imageType ?? 'jpeg';
  const quality = options.quality ?? 0.92;
  const doc = await openPdf(data);
  const totalPages = Math.min(doc.numPages, options.maxPages ?? doc.numPages);
  const results: RenderedPdfPage[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(3, Math.max(1, maxWidth / baseViewport.width));
      const canvas = renderPageToCanvas(page, scale);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Perangkat ini tidak mendukung pratinjau gambar sertifikat.');
      await page.render({ canvasContext: context, viewport: page.getViewport({ scale }) }).promise;
      results.push({
        dataUrl: canvas.toDataURL(imageType === 'png' ? 'image/png' : 'image/jpeg', quality),
        width: canvas.width,
        height: canvas.height,
      });
      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  return results;
}

/** Render halaman pertama PDF menjadi PNG resolusi tinggi untuk diunduh. */
export async function renderPdfFirstPagePng(data: ArrayBuffer, maxWidth = 2400): Promise<Blob> {
  const doc = await openPdf(data);
  try {
    const page = await doc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(4, Math.max(1, maxWidth / baseViewport.width));
    const canvas = renderPageToCanvas(page, scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Perangkat ini tidak mendukung unduhan gambar sertifikat.');
    await page.render({ canvasContext: context, viewport: page.getViewport({ scale }) }).promise;
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new Error('Gagal membuat gambar sertifikat.');
    return blob;
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}
