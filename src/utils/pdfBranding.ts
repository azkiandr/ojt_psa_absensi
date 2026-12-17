import type { jsPDF } from 'jspdf';
import logoUrl from '../assets/2D PSA LOGO.png';

export interface PdfLogo {
  dataUrl: string;
  width: number;
  height: number;
}

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Gagal memuat logo PSA.'));
    image.src = src;
  });

export const loadPdfLogo = async (): Promise<PdfLogo | null> => {
  try {
    const response = await fetch(logoUrl);
    if (!response.ok) return null;

    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Gagal membaca logo PSA.'));
      reader.readAsDataURL(blob);
    });

    const image = await loadImage(dataUrl);
    return {
      dataUrl,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } catch {
    return null;
  }
};

/**
 * Menambahkan logo Punya Skill Academy di sisi kanan banner header PDF.
 * Gagal memuat logo tidak menghentikan pembuatan dokumen.
 */
export async function addPdfHeaderLogo(doc: jsPDF, pageWidth: number): Promise<void> {
  const logo = await loadPdfLogo();
  if (!logo) return;

  const bannerHeight = 18;
  const rightMargin = 8;
  const padding = 1.2;
  const imageHeight = 12.6;
  const imageWidth = (logo.width / logo.height) * imageHeight;
  const boxWidth = imageWidth + padding * 2;
  const boxHeight = imageHeight + padding * 2;
  const boxX = pageWidth - rightMargin - boxWidth;
  const boxY = (bannerHeight - boxHeight) / 2;

  doc.setFillColor(255, 255, 255);
  doc.roundedRect(boxX, boxY, boxWidth, boxHeight, 1.5, 1.5, 'F');
  doc.addImage(
    logo.dataUrl,
    'PNG',
    boxX + padding,
    boxY + padding,
    imageWidth,
    imageHeight,
    undefined,
    'FAST'
  );
}
