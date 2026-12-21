import { loadPdfLogo } from './pdfBranding';
import {
  DEFAULT_CERTIFICATE_SETTINGS,
  PSA_LOGO_ELEMENT_URL,
  resolveCertificateSigner,
  resolveCertificateText,
  type CertificateElementKey,
  type CertificateSettings,
  type CertificateSignerOverride,
  type CertificateTextContext,
  type CertificateTextKey,
} from './certificateLayout';

export type CertificateTemplateFont = 'times' | 'helvetica';

export interface CertificateTemplate {
  id: string;
  name: string;
  description: string;
  font: CertificateTemplateFont;
  background: string;
  primary: string;
  accent: string;
  text: string;
  muted: string;
  frame: 'classic' | 'modern' | 'minimal';
}

export const CERTIFICATE_TEMPLATES: CertificateTemplate[] = [
  {
    id: 'classic-navy',
    name: 'Klasik Navy',
    description: 'Bingkai ganda navy dengan aksen emas. Cocok untuk sertifikat resmi.',
    font: 'times',
    background: '#FBF8F1',
    primary: '#123B59',
    accent: '#C9A227',
    text: '#123B59',
    muted: '#5C6B78',
    frame: 'classic',
  },
  {
    id: 'modern-teal',
    name: 'Modern Teal',
    description: 'Pita samping teal dan tipografi tegas untuk kesan profesional.',
    font: 'helvetica',
    background: '#FFFFFF',
    primary: '#0F766E',
    accent: '#F59E0B',
    text: '#0F2E2B',
    muted: '#5C7370',
    frame: 'modern',
  },
  {
    id: 'minimal-slate',
    name: 'Minimal Slate',
    description: 'Desain bersih tanpa ornamen berlebih, fokus pada isi sertifikat.',
    font: 'helvetica',
    background: '#FFFFFF',
    primary: '#1F2937',
    accent: '#6B7280',
    text: '#1F2937',
    muted: '#5B6472',
    frame: 'minimal',
  },
];

export const getCertificateTemplate = (templateId: string): CertificateTemplate =>
  CERTIFICATE_TEMPLATES.find(template => template.id === templateId) || CERTIFICATE_TEMPLATES[0];

export interface CertificateTemplateData extends CertificateSignerOverride {
  templateId: string;
  title: string;
  recipientName: string;
  nim: string;
  description: string;
  issuedDate: string;
  certificateNumber: string;
  portfolioUrl: string;
  issuerName: string;
  issuerRole: string;
  /** Kop, logo, TTD, dan koordinat dari pengaturan admin. */
  settings?: CertificateSettings;
  /** TTD & identitas penandatangan aktual; fallback ke TTD global bila kosong. */
  signatureUrl?: string;
  signerName?: string;
  signerRole?: string;
  signedBy?: string;
  signedByName?: string;
  signedByRole?: string;
  signedAt?: string;
}

const hexToRgb = (hex: string): [number, number, number] => {
  const value = hex.replace('#', '').trim();
  const normalized = value.length === 3
    ? value.split('').map(char => char + char).join('')
    : value.padEnd(6, '0').slice(0, 6);
  const parsed = Number.parseInt(normalized, 16);
  if (Number.isNaN(parsed)) return [0, 0, 0];
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
};

const formatIssuedDate = (value: string) => {
  const date = new Date(`${value}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
};

const slugify = (value: string) => value
  .normalize('NFKD')
  .replace(/[^\w\s-]/g, '')
  .trim()
  .replace(/\s+/g, '-')
  .slice(0, 60) || 'sertifikat';

const drawFrame = (doc: any, template: CertificateTemplate, pageWidth: number, pageHeight: number) => {
  const primary = hexToRgb(template.primary);
  const accent = hexToRgb(template.accent);

  doc.setFillColor(...hexToRgb(template.background));
  doc.rect(0, 0, pageWidth, pageHeight, 'F');

  if (template.frame === 'modern') {
    doc.setFillColor(...primary);
    doc.rect(0, 0, 9, pageHeight, 'F');
    doc.setFillColor(...accent);
    doc.rect(9, 0, 1.6, pageHeight, 'F');
    doc.setDrawColor(...primary);
    doc.setLineWidth(0.6);
    doc.rect(15, 10, pageWidth - 25, pageHeight - 20, 'S');
    return;
  }

  if (template.frame === 'minimal') {
    doc.setDrawColor(...primary);
    doc.setLineWidth(0.8);
    doc.rect(12, 12, pageWidth - 24, pageHeight - 24, 'S');
    return;
  }

  doc.setDrawColor(...primary);
  doc.setLineWidth(1.2);
  doc.rect(8, 8, pageWidth - 16, pageHeight - 16, 'S');
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.5);
  doc.rect(12, 12, pageWidth - 24, pageHeight - 24, 'S');

  doc.setFillColor(...accent);
  const corner = 4;
  const corners: Array<[number, number]> = [
    [8, 8],
    [pageWidth - 8 - corner, 8],
    [8, pageHeight - 8 - corner],
    [pageWidth - 8 - corner, pageHeight - 8 - corner],
  ];
  for (const [x, y] of corners) doc.rect(x, y, corner, corner, 'F');
};

interface PdfImageSource {
  dataUrl: string;
  width: number;
  height: number;
  format: 'PNG' | 'JPEG';
}

/** Gambar konfigurasi bisa berupa URL Cloudinary maupun data URL. */
const loadImageSource = async (source: string): Promise<PdfImageSource | null> => {
  if (!source) return null;
  try {
    let dataUrl = source;
    if (!source.startsWith('data:')) {
      const response = await fetch(source);
      if (!response.ok) return null;
      const blob = await response.blob();
      dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Gagal membaca gambar sertifikat.'));
        reader.readAsDataURL(blob);
      });
    }
    let format: 'PNG' | 'JPEG' = /jpe?g/i.test(dataUrl.slice(0, 40)) ? 'JPEG' : 'PNG';
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Gagal memuat gambar sertifikat.'));
      element.src = dataUrl;
    });
    // Perkecil gambar besar (logo/TTD) ke ukuran cetak agar PDF hasil unduhan ringan.
    const maxDim = 900;
    const naturalW = image.naturalWidth || image.width;
    const naturalH = image.naturalHeight || image.height;
    if (naturalW > maxDim || naturalH > maxDim) {
      try {
        const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
        const w = Math.max(1, Math.round(naturalW * scale));
        const h = Math.max(1, Math.round(naturalH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(image, 0, 0, w, h);
          const mime = format === 'JPEG' ? 'image/jpeg' : 'image/png';
          const resized = canvas.toDataURL(mime, 0.85);
          if (resized && resized.length < dataUrl.length) {
            return { dataUrl: resized, width: w, height: h, format };
          }
        }
      } catch { /* pakai gambar asli bila resize gagal */ }
    }
    return { dataUrl, width: naturalW, height: naturalH, format };
  } catch {
    return null;
  }
};

const drawQrCode = async (doc: any, payload: string, x: number, y: number, size: number) => {
  try {
    const { toDataURL } = await import('qrcode');
    const dataUrl = await toDataURL(payload, { margin: 0, width: 256 });
    doc.addImage(dataUrl, 'PNG', x, y, size, size, undefined, 'FAST');
  } catch {
    // QR gagal dibuat tidak menghalangi penerbitan sertifikat.
  }
};

export async function buildCertificatePdf(data: CertificateTemplateData): Promise<File> {
  const template = getCertificateTemplate(data.templateId);
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });

  const settings = data.settings || DEFAULT_CERTIFICATE_SETTINGS;
  const signer = resolveCertificateSigner(settings, data, data.issuerName, data.issuerRole);
  const layout = settings.layout;
  const at = (key: CertificateElementKey) => layout[key];
  const pageWidth = 297;
  const pageHeight = 210;
  const font = template.font;
  const primary = hexToRgb(template.primary);
  const accent = hexToRgb(template.accent);
  const textColor = hexToRgb(template.text);
  const muted = hexToRgb(template.muted);

  const textContext: CertificateTextContext = {
    certificateNumber: data.certificateNumber || '',
    title: data.title || '',
    recipientName: data.recipientName || '',
    nim: data.nim || '',
    description: data.description || '',
    date: formatIssuedDate(data.issuedDate),
    issuerName: data.issuerName || '',
    issuerRole: data.issuerRole || '',
    signerName: signer.signerName || '',
    signerRole: signer.signerRole || '',
    signedAt: signer.signedAt ? formatIssuedDate(String(signer.signedAt).slice(0, 10)) : formatIssuedDate(data.issuedDate),
  };
  const textAt = (key: CertificateTextKey, fallback = '') => {
    const value = resolveCertificateText(settings, key, textContext, fallback);
    return value || fallback;
  };

  drawFrame(doc, template, pageWidth, pageHeight);

  const drawImageAt = async (
    source: string,
    key: CertificateElementKey,
    heightOverride?: number,
    fallback?: PdfImageSource | null
  ) => {
    const item = at(key);
    if (!item.visible) return;
    const image = await loadImageSource(source) || fallback;
    if (!image) return;
    const height = heightOverride ?? item.size;
    const width = (image.width / image.height) * height;
    const center = item.x + item.width / 2;
    doc.addImage(
      image.dataUrl,
      image.format,
      center - width / 2,
      item.y - height,
      width,
      height,
      undefined,
      'FAST'
    );
  };

  const fallbackLogo = await loadPdfLogo();
  await drawImageAt(
    settings.logoMainUrl,
    'logoMain',
    undefined,
    fallbackLogo ? { ...fallbackLogo, format: 'PNG' as const } : null
  );

  const partnerBox = at('partnerLogos');
  if (partnerBox.visible) {
    const logos = settings.partnerLogos.slice(0, 6);
    const slot = logos.length ? partnerBox.width / logos.length : 0;
    for (let index = 0; index < logos.length; index += 1) {
      const image = await loadImageSource(logos[index].url);
      if (!image) continue;
      const height = partnerBox.size;
      const width = Math.min((image.width / image.height) * height, Math.max(4, slot - 2));
      doc.addImage(
        image.dataUrl,
        image.format,
        partnerBox.x + slot * index + slot / 2 - width / 2,
        partnerBox.y - height,
        width,
        height,
        undefined,
        'FAST'
      );
    }
  }

  const drawAt = (
    value: string,
    key: CertificateElementKey,
    options: {
      weight?: 'normal' | 'bold';
      color?: [number, number, number];
      size?: number;
      tracking?: number;
      yMm?: number;
      centerXmm?: number;
      maxWidth?: number;
    } = {}
  ) => {
    const item = at(key);
    if (!item.visible || !value) return;
    doc.setFont(font, options.weight || 'normal');
    doc.setFontSize(options.size ?? item.size);
    doc.setTextColor(...(options.color || muted));
    if (options.tracking) doc.setCharSpace(options.tracking);
    doc.text(value, options.centerXmm ?? item.x + item.width / 2, options.yMm ?? item.y, {
      align: 'center',
      maxWidth: options.maxWidth ?? item.width,
    });
    doc.setCharSpace(0);
  };

  if (at('orgName').visible) {
    drawAt(settings.orgName, 'orgName', { weight: 'bold', color: primary, tracking: 1.4 });
  }
  if (at('contact').visible) {
    drawAt([settings.address, settings.email, settings.phone].filter(Boolean).join(' | '), 'contact');
  }
  const headingText = textAt('heading', 'SERTIFIKAT');
  const numberText = textAt('number', data.certificateNumber || '');
  const titleText = textAt('title', data.title || 'Sertifikat Kelulusan Magang');
  const recipientLabelText = textAt('recipientLabel', 'Diberikan dengan bangga kepada');
  const recipientName = textAt('recipientName', data.recipientName || 'Nama Peserta') || data.recipientName || 'Nama Peserta';
  const nimText = textAt('nim', data.nim ? `NIM ${data.nim}` : 'NIM peserta');
  const descriptionText = textAt('description', data.description || '');
  const issuedText = formatIssuedDate(data.issuedDate);
  const dateText = textAt('date', issuedText || '-');
  const dateLabelText = textAt('dateLabel', 'Tanggal terbit');
  if (headingText) drawAt(headingText, 'heading', { weight: 'bold', color: primary });
  if (numberText) drawAt(numberText, 'number', { weight: 'bold', color: textColor, tracking: 0.3 });

  const titleBox = at('title');
  if (titleBox.visible) {
    const titleLines = doc.splitTextToSize(
      titleText.toUpperCase(),
      titleBox.width
    ).slice(0, 2);
    titleLines.forEach((line: string, index: number) => {
      drawAt(line, 'title', { yMm: titleBox.y + index * titleBox.size * 0.55 });
    });
  }

  drawAt(recipientLabelText, 'recipientLabel');
  const nameBox = at('recipientName');
  let nameSize = nameBox.size;
  doc.setFont(font, 'bold');
  doc.setFontSize(nameSize);
  while (doc.getTextWidth(recipientName) > nameBox.width && nameSize > 14) {
    nameSize -= 2;
    doc.setFontSize(nameSize);
  }
  drawAt(recipientName, 'recipientName', { weight: 'bold', color: textColor, size: nameSize });

  if (nameBox.visible) {
    const halfLine = Math.min(62, nameBox.width / 2 - 8);
    const nameCenter = nameBox.x + nameBox.width / 2;
    doc.setDrawColor(...accent);
    doc.setLineWidth(0.7);
    doc.line(nameCenter - halfLine, nameBox.y + 5, nameCenter + halfLine, nameBox.y + 5);
  }

  if (data.nim) drawAt(nimText, 'nim');

  const descriptionBox = at('description');
  if (descriptionBox.visible && descriptionText) {
    const lines = doc.splitTextToSize(descriptionText, descriptionBox.width).slice(0, 3);
    lines.forEach((line: string, index: number) => {
      drawAt(line, 'description', { yMm: descriptionBox.y + index * 5 });
    });
  }

  const dateBox = at('date');
  if (dateText) drawAt(dateText, 'date', { weight: 'bold', color: textColor });
  if (dateBox.visible && dateLabelText) drawAt(dateLabelText, 'date', { size: 8, yMm: dateBox.y + 5 });

  // Gambar tanda tangan memakai posisi/ukuran elemen sendiri (signatureImage),
  // sehingga tidak ikut bawa nama/jabatan (elemen signature).
  const signatureImageBox = at('signatureImage');
  if (signer.signatureUrl && signatureImageBox.visible) {
    await drawImageAt(signer.signatureUrl, 'signatureImage');
  }

  const signatureBox = at('signature');
  if (signatureBox.visible) {
    const signatureCenter = signatureBox.x + signatureBox.width / 2;
    const halfLine = Math.min(31, signatureBox.width / 2);
    doc.setDrawColor(...primary);
    doc.setLineWidth(0.5);
    doc.line(signatureCenter - halfLine, signatureBox.y - 3, signatureCenter + halfLine, signatureBox.y - 3);
    drawAt(signer.signerName || data.issuerName || 'Mentor', 'signature', { weight: 'bold', color: textColor });
    drawAt(signer.signerRole || data.issuerRole || 'Mentor', 'signature', { size: 8, yMm: signatureBox.y + 5 });
  }

  // Elemen buatan pengguna (editor Canva-like). Diurutkan berdasarkan lapisan.
  for (const item of [...(settings.customElements || [])].sort((a, b) => a.z - b.z)) {
    if (!item.visible) continue;
    const color = hexToRgb(item.color || '#123B59');

    if (item.type === 'text') {
      if (!item.text) continue;
      doc.setFont(font, 'normal');
      doc.setFontSize(item.size);
      doc.setTextColor(...color);
      doc.text(item.text, item.x + item.width / 2, item.y, {
        align: 'center',
        maxWidth: item.width,
      });
    } else if (item.type === 'line') {
      const thickness = Math.max(0.2, item.size / 10);
      doc.setDrawColor(...color);
      doc.setLineWidth(thickness);
      doc.line(item.x, item.y + thickness / 2, item.x + item.width, item.y + thickness / 2);
    } else if (item.type === 'box') {
      doc.setFillColor(...hexToRgb(item.background || '#E4EAF0'));
      doc.setDrawColor(...color);
      doc.setLineWidth(0.2);
      doc.rect(item.x, item.y, item.width, item.size, 'FD');
    } else if (item.type === 'image' && item.url) {
      const isPsaLogo = item.url === PSA_LOGO_ELEMENT_URL;
      const image = isPsaLogo
        ? (fallbackLogo ? { ...fallbackLogo, format: 'PNG' as const } : await loadImageSource(item.url))
        : await loadImageSource(item.url);
      if (!image) continue;
      const height = item.size;
      const width = Math.min((image.width / image.height) * height, item.width);
      doc.addImage(
        image.dataUrl,
        image.format,
        item.x + item.width / 2 - width / 2,
        item.y - height,
        width,
        height,
        undefined,
        'FAST'
      );
    }
  }

  const qrPayload = [
    `Sertifikat: ${data.title || 'Sertifikat Kelulusan Magang'}`,
    `Nama: ${recipientName}`,
    data.nim ? `NIM: ${data.nim}` : '',
    `Tanggal: ${issuedText}`,
    data.certificateNumber ? `Nomor: ${data.certificateNumber}` : '',
    data.portfolioUrl ? `Portofolio: ${data.portfolioUrl}` : '',
  ].filter(Boolean).join('\n');
  await drawQrCode(doc, qrPayload, 30, 145, 22);
  drawAt('Pindai untuk verifikasi', 'footer', { size: 7, centerXmm: 41, yMm: 171 });
  drawAt(settings.note, 'footer');

  const blob = doc.output('blob');
  const fileName = `Sertifikat-${slugify(recipientName)}-${data.issuedDate || 'tanggal'}.pdf`;
  return new File([blob], fileName, { type: 'application/pdf' });
}
