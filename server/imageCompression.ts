import { createCanvas, loadImage } from '@napi-rs/canvas';

export interface CompressedUpload {
  buffer: Buffer;
  mimeType: string;
  extension: string;
  compressed: boolean;
}

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'image/gif': 'gif',
};

const originalResult = (buffer: Buffer, mimeType: string): CompressedUpload => ({
  buffer,
  mimeType,
  extension: EXTENSION_BY_MIME[mimeType] || 'bin',
  compressed: false,
});

/**
 * Pertahanan server-side: perkecil ulang gambar yang masih besar sebelum
 * disimpan (klien normalnya sudah mengompresi). PDF/GIF dilewatkan apa
 * adanya; kegagalan decode selalu jatuh ke buffer asli.
 */
export async function compressImageBuffer(
  buffer: Buffer,
  mimeType: string,
  options: { maxDimension?: number; quality?: number; maxBytes?: number } = {}
): Promise<CompressedUpload> {
  const mime = String(mimeType || '').trim().toLowerCase();
  if (!mime.startsWith('image/') || mime === 'image/gif' || mime === 'image/svg+xml') {
    return originalResult(buffer, mime);
  }

  const maxDimension = options.maxDimension ?? 1600;
  const quality = options.quality ?? 0.8;
  const maxBytes = options.maxBytes ?? 800 * 1024;
  const keepPng = mime === 'image/png';

  try {
    const image = await loadImage(buffer);
    const sourceWidth = image.width || 0;
    const sourceHeight = image.height || 0;
    if (!sourceWidth || !sourceHeight) return originalResult(buffer, mime);

    let scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
    let width = Math.max(1, Math.round(sourceWidth * scale));
    let height = Math.max(1, Math.round(sourceHeight * scale));

    const render = () => {
      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!keepPng) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(image, 0, 0, width, height);
      return canvas;
    };

    let canvas = render();
    let output: Buffer;
    let outputMime = mime;
    if (keepPng) {
      output = canvas.toBuffer('image/png');
    } else {
      let currentQuality = quality;
      output = canvas.toBuffer('image/jpeg', Math.round(currentQuality * 100));
      outputMime = 'image/jpeg';
      while (output.length > maxBytes && currentQuality > 0.5) {
        currentQuality = Math.max(0.5, currentQuality - 0.1);
        output = canvas.toBuffer('image/jpeg', Math.round(currentQuality * 100));
      }
      // Kualitas terendah masih besar: perkecil dimensi berulang.
      let attempts = 0;
      while (output.length > maxBytes && width > 640 && height > 640 && attempts < 3) {
        width = Math.max(1, Math.round(width * 0.8));
        height = Math.max(1, Math.round(height * 0.8));
        canvas = render();
        output = canvas.toBuffer('image/jpeg', Math.round(currentQuality * 100));
        attempts += 1;
      }
    }

    if (output.length < buffer.length) {
      return {
        buffer: output,
        mimeType: outputMime,
        extension: EXTENSION_BY_MIME[outputMime] || EXTENSION_BY_MIME[mime] || 'bin',
        compressed: true,
      };
    }
    return originalResult(buffer, mime);
  } catch {
    return originalResult(buffer, mime);
  }
}
