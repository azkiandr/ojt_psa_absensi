export interface CompressImageOptions {
  /** Sisi terpanjang gambar setelah diperkecil. Default 1600px. */
  maxDimension?: number;
  /** Kualitas awal JPEG (0-1). Default 0.78. */
  quality?: number;
  /** Target ukuran maksimal file hasil kompresi. Default 600 KB. */
  maxBytes?: number;
  /** Format hasil kompresi. Default image/jpeg. */
  mimeType?: 'image/jpeg' | 'image/webp' | 'image/png';
}

export interface CompressedImage {
  file: File;
  originalSize: number;
  compressedSize: number;
  width: number;
  height: number;
}

const loadImage = (file: File): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    URL.revokeObjectURL(objectUrl);
    resolve(image);
  };
  image.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    reject(new Error('Gambar tidak dapat dibaca. Pastikan file berupa JPG, PNG, atau WEBP.'));
  };
  image.src = objectUrl;
});

const canvasToBlob = (
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob> => new Promise((resolve, reject) => {
  canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Kompresi gambar gagal. Coba file lain.')),
    mimeType,
    quality
  );
});

/**
 * Kompres gambar di browser sebelum diunggah. Gambar diperkecil, diputar sesuai
 * orientasi EXIF bila didukung, lalu dikodekan ulang sebagai JPEG/WEBP.
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {}
): Promise<CompressedImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Hanya file gambar yang dapat dikompres.');
  }

  const {
    maxDimension = 1600,
    quality = 0.78,
    maxBytes = 600 * 1024,
    mimeType = 'image/jpeg',
  } = options;

  const image = await loadImage(file);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) {
    throw new Error('Dimensi gambar tidak terbaca.');
  }

  let scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
  let width = Math.max(1, Math.round(sourceWidth * scale));
  let height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Browser tidak mendukung kompresi gambar.');

  const draw = () => {
    canvas.width = width;
    canvas.height = height;
    if (mimeType !== 'image/png') {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
  };

  draw();

  let currentQuality = quality;
  let blob = await canvasToBlob(canvas, mimeType, currentQuality);

  // Turunkan kualitas bertahap bila masih melebihi target.
  for (let attempt = 0; blob.size > maxBytes && attempt < 5; attempt += 1) {
    currentQuality = Math.max(0.42, currentQuality - 0.1);
    blob = await canvasToBlob(canvas, mimeType, currentQuality);
  }

  // Bila kualitas terendah masih terlalu besar, perkecil dimensi gambar.
  while (blob.size > maxBytes && width > 480 && height > 480) {
    width = Math.max(1, Math.round(width * 0.8));
    height = Math.max(1, Math.round(height * 0.8));
    draw();
    blob = await canvasToBlob(canvas, mimeType, Math.max(0.45, currentQuality));
  }

  const extension = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/png' ? 'png' : 'jpg';
  const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[^\w\-]+/g, '_').slice(0, 60) || 'gambar';
  const compressedFile = new File([blob], `${baseName}.${extension}`, {
    type: mimeType,
    lastModified: Date.now(),
  });

  return {
    file: compressedFile,
    originalSize: file.size,
    compressedSize: compressedFile.size,
    width,
    height,
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
