import type { Pool } from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { generateCertificateNumber } from './rewards.js';
import {
  ABSENT_PENALTY_START_DATE,
  computeAbsentPenalty,
  normalizeAbsentPointPenaltyPerDay,
  todayWib,
} from './latePenalty.js';
import { WORK_DAYS, mergeSpecialDaysWithNationalHolidays } from '../src/utils/dateUtils.js';
import { getRankingSettings, type RankingCriterion } from './rankingSettings.js';
import { notifyAvailableCertificates } from './certificateNotifications.js';
import { getCertificateSettings } from './certificateSettings.js';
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
} from '../src/utils/certificateLayout.js';

/** Ukuran kertas A4 landscape dalam poin (297 x 210 mm). */
const PAGE_WIDTH = 841.89;
const PAGE_HEIGHT = 595.28;
const PT_PER_MM = 72 / 25.4;
const mm = (value: number) => value * PT_PER_MM;
/** Jarak dari tepi atas (mm) menjadi koordinat baseline pdf-lib (poin). */
const fromTop = (valueMm: number) => PAGE_HEIGHT - mm(valueMm);

interface CertificateDesign {
  background: string;
  primary: string;
  accent: string;
  text: string;
  muted: string;
  frame: 'classic' | 'modern' | 'minimal';
  serif: boolean;
}

/** Sama persis dengan pilihan template di sisi klien (certificateTemplate.ts). */
const CERTIFICATE_DESIGNS: Record<string, CertificateDesign> = {
  'classic-navy': {
    background: '#FBF8F1',
    primary: '#123B59',
    accent: '#C9A227',
    text: '#123B59',
    muted: '#5C6B78',
    frame: 'classic',
    serif: true,
  },
  'modern-teal': {
    background: '#FFFFFF',
    primary: '#0F766E',
    accent: '#F59E0B',
    text: '#0F2E2B',
    muted: '#5C7370',
    frame: 'modern',
    serif: false,
  },
  'minimal-slate': {
    background: '#FFFFFF',
    primary: '#1F2937',
    accent: '#6B7280',
    text: '#1F2937',
    muted: '#5B6472',
    frame: 'minimal',
    serif: false,
  },
};

const DEFAULT_CERTIFICATE_DESIGN = 'classic-navy';

const hexToRgb = (hex: string): RGB => {
  const value = String(hex || '#000000').replace('#', '').trim();
  const normalized = value.length === 3
    ? value.split('').map(char => char + char).join('')
    : value.padEnd(6, '0').slice(0, 6);
  const parsed = Number.parseInt(normalized, 16);
  if (Number.isNaN(parsed)) return rgb(0, 0, 0);
  return rgb(((parsed >> 16) & 255) / 255, ((parsed >> 8) & 255) / 255, (parsed & 255) / 255);
};

/**
 * Font standar pdf-lib hanya mendukung WinAnsi, jadi karakter tipografis
 * (kutip miring, em dash, emoji) dinormalkan agar PDF tidak gagal dibuat.
 */
const toPrintableText = (value: unknown) => String(value ?? '')
  .replace(/[\u2018\u2019\u02BC]/g, "'")
  .replace(/[\u201C\u201D]/g, '"')
  .replace(/[\u2013\u2014]/g, '-')
  .replace(/\u2026/g, '...')
  .replace(/\u00A0/g, ' ')
  .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

function measureText(font: PDFFont, text: string, size: number, tracking = 0): number {
  const width = font.widthOfTextAtSize(text, size);
  return tracking ? width + tracking * Math.max(0, text.length - 1) : width;
}

function drawTrackedText(
  page: PDFPage,
  text: string,
  options: { x: number; y: number; size: number; font: PDFFont; color: RGB; tracking?: number }
): void {
  const tracking = options.tracking ?? 0;
  if (!tracking) {
    page.drawText(text, {
      x: options.x,
      y: options.y,
      size: options.size,
      font: options.font,
      color: options.color,
    });
    return;
  }
  let cursor = options.x;
  for (const char of text) {
    page.drawText(char, {
      x: cursor,
      y: options.y,
      size: options.size,
      font: options.font,
      color: options.color,
    });
    cursor += options.font.widthOfTextAtSize(char, options.size) + tracking;
  }
}

function drawTopRectangle(
  page: PDFPage,
  options: {
    xMm: number;
    yMm: number;
    widthMm: number;
    heightMm: number;
    color?: RGB;
    borderColor?: RGB;
    borderWidthMm?: number;
  }
): void {
  page.drawRectangle({
    x: mm(options.xMm),
    y: PAGE_HEIGHT - mm(options.yMm) - mm(options.heightMm),
    width: mm(options.widthMm),
    height: mm(options.heightMm),
    ...(options.color ? { color: options.color } : {}),
    ...(options.borderColor ? { borderColor: options.borderColor } : {}),
    ...(options.borderWidthMm ? { borderWidth: mm(options.borderWidthMm) } : {}),
  });
}

function drawFrame(page: PDFPage, design: CertificateDesign): void {
  const primary = hexToRgb(design.primary);
  const accent = hexToRgb(design.accent);
  const pageWidthMm = 297;
  const pageHeightMm = 210;

  page.drawRectangle({ x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT, color: hexToRgb(design.background) });

  if (design.frame === 'modern') {
    drawTopRectangle(page, { xMm: 0, yMm: 0, widthMm: 9, heightMm: pageHeightMm, color: primary });
    drawTopRectangle(page, { xMm: 9, yMm: 0, widthMm: 1.6, heightMm: pageHeightMm, color: accent });
    drawTopRectangle(page, {
      xMm: 15,
      yMm: 10,
      widthMm: pageWidthMm - 25,
      heightMm: pageHeightMm - 20,
      borderColor: primary,
      borderWidthMm: 0.6,
    });
    return;
  }

  if (design.frame === 'minimal') {
    drawTopRectangle(page, {
      xMm: 12,
      yMm: 12,
      widthMm: pageWidthMm - 24,
      heightMm: pageHeightMm - 24,
      borderColor: primary,
      borderWidthMm: 0.8,
    });
    return;
  }

  drawTopRectangle(page, {
    xMm: 8,
    yMm: 8,
    widthMm: pageWidthMm - 16,
    heightMm: pageHeightMm - 16,
    borderColor: primary,
    borderWidthMm: 1.2,
  });
  drawTopRectangle(page, {
    xMm: 12,
    yMm: 12,
    widthMm: pageWidthMm - 24,
    heightMm: pageHeightMm - 24,
    borderColor: accent,
    borderWidthMm: 0.5,
  });
  const corner = 4;
  for (const [x, y] of [
    [8, 8],
    [pageWidthMm - 8 - corner, 8],
    [8, pageHeightMm - 8 - corner],
    [pageWidthMm - 8 - corner, pageHeightMm - 8 - corner],
  ] as Array<[number, number]>) {
    drawTopRectangle(page, { xMm: x, yMm: y, widthMm: corner, heightMm: corner, color: accent });
  }
}

async function drawVerificationQr(
  doc: PDFDocument,
  page: PDFPage,
  payload: string,
  xMm: number,
  yMm: number,
  sizeMm: number
): Promise<void> {
  try {
    const qrModule: any = await import('qrcode');
    const qr = qrModule.default ?? qrModule;
    const png: Buffer = await qr.toBuffer(payload, { type: 'png', margin: 0, width: 512 });
    const image = await doc.embedPng(png);
    page.drawImage(image, {
      x: mm(xMm),
      y: PAGE_HEIGHT - mm(yMm) - mm(sizeMm),
      width: mm(sizeMm),
      height: mm(sizeMm),
    });
  } catch (error) {
    console.error('[Certificate] Gagal membuat QR verifikasi:', error);
  }
}

const dateOnly = (value: any) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const formatDateId = (value: string) => {
  if (!value) return '-';
  const [year, month, day] = value.split('-');
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  return `${Number(day)} ${months[Number(month) - 1] || month} ${year}`;
};

const safeFileSlug = (value: string) => String(value || 'sertifikat')
  .normalize('NFKD')
  .replace(/[^\w\s-]/g, '')
  .trim()
  .replace(/\s+/g, '-')
  .toLowerCase()
  .slice(0, 60) || 'sertifikat';

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measureText(font, candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Gambar konfigurasi bisa berupa URL Cloudinary maupun data URL. */
async function embedImageSource(doc: PDFDocument, source: string): Promise<PDFImage | null> {
  if (!source) return null;
  try {
    if (source.startsWith('data:image/')) {
      const base64 = String(source.split(',')[1] || '');
      const bytes = Buffer.from(base64, 'base64');
      return source.startsWith('data:image/jpeg') ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
    }
    const response = await fetch(source);
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return /\.jpe?g($|\?)/i.test(source) ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
  } catch (error) {
    console.warn('[Certificate] Gagal memuat gambar konfigurasi:', error);
    return null;
  }
}

/** Logo PSA bawaan untuk elemen bebas (url khusus PSA_LOGO_ELEMENT_URL). */
async function embedPsaLogo(doc: PDFDocument): Promise<PDFImage | null> {
  const candidates = [
    path.join(process.cwd(), 'public', 'icon-512.png'),
    path.join(process.cwd(), 'src', 'assets', '2D PSA LOGO.png'),
  ];
  for (const candidate of candidates) {
    try {
      return await doc.embedPng(await readFile(candidate));
    } catch { /* coba kandidat berikutnya */ }
  }
  return null;
}

export interface CertificatePdfData extends CertificateSignerOverride {
  title: string;
  recipientName: string;
  nim?: string;
  description: string;
  issuedDate: string;
  certificateNumber?: string;
  issuerName: string;
  issuerRole: string;
  portfolioUrl?: string;
  /** Sama dengan id template di sisi klien; default 'classic-navy'. */
  templateId?: string;
  /** Konfigurasi & koordinat elemen; sama dengan yang dipakai pratinjau. */
  settings?: CertificateSettings;
}

/**
 * Membuat berkas PDF sertifikat di server (tanpa browser).
 *
 * Tata letak sengaja dibuat identik dengan `buildCertificatePdf` pada
 * `src/utils/certificateTemplate.ts` (jsPDF, A4 landscape, satuan mm), supaya
 * sertifikat yang diterbitkan otomatis (misi/batch) tampil sama dengan
 * pratinjau template di aplikasi.
 */
export async function buildCertificatePdfBytes(data: CertificatePdfData): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const design = CERTIFICATE_DESIGNS[data.templateId || '']
    || CERTIFICATE_DESIGNS[DEFAULT_CERTIFICATE_DESIGN];

  const primary = hexToRgb(design.primary);
  const accent = hexToRgb(design.accent);
  const textColor = hexToRgb(design.text);
  const muted = hexToRgb(design.muted);

  const regular = await doc.embedFont(design.serif ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  const bold = await doc.embedFont(design.serif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);

  drawFrame(page, design);

  const settings = data.settings || DEFAULT_CERTIFICATE_SETTINGS;
  const signer = resolveCertificateSigner(settings, data, data.issuerName, data.issuerRole);
  const layout = settings.layout;
  const at = (key: CertificateElementKey) => layout[key];

  const textContext: CertificateTextContext = {
    certificateNumber: data.certificateNumber || '',
    title: data.title || '',
    recipientName: data.recipientName || '',
    nim: data.nim || '',
    description: data.description || '',
    date: dateOnly(data.issuedDate) || '',
    issuerName: data.issuerName || '',
    issuerRole: data.issuerRole || '',
    signerName: signer.signerName || '',
    signerRole: signer.signerRole || '',
    signedAt: signer.signedAt ? formatDateId(dateOnly(String(signer.signedAt))) : formatDateId(dateOnly(data.issuedDate)),
  };
  const textAt = (key: CertificateTextKey, fallback = '') => {
    const value = resolveCertificateText(settings, key, textContext, fallback);
    return value || fallback;
  };

  // Logo utama: konfigurasi admin, fallback ke aset bawaan.
  const logoBox = at('logoMain');
  if (logoBox.visible) {
    let logo = await embedImageSource(doc, settings.logoMainUrl);
    if (!logo) logo = await embedPsaLogo(doc);
    if (logo) {
      const height = mm(logoBox.size);
      const width = (logo.width / logo.height) * height;
      page.drawImage(logo, {
        x: mm(logoBox.x + logoBox.width / 2) - width / 2,
        y: fromTop(logoBox.y) - height,
        width,
        height,
      });
    }
  }

  // Logo mitra/partner berjajar di dalam kotaknya.
  const partnerBox = at('partnerLogos');
  if (partnerBox.visible) {
    const logos = settings.partnerLogos.slice(0, 6);
    const slot = logos.length ? partnerBox.width / logos.length : 0;
    for (let index = 0; index < logos.length; index += 1) {
      const image = await embedImageSource(doc, logos[index].url);
      if (!image) continue;
      const height = mm(Math.min(partnerBox.size, 18));
      const width = Math.min((image.width / image.height) * height, mm(slot) - mm(2));
      page.drawImage(image, {
        x: mm(partnerBox.x + index * slot + slot / 2) - width / 2,
        y: fromTop(partnerBox.y) - height,
        width,
        height,
      });
    }
  }

  const drawAt = (
    value: string,
    key: CertificateElementKey,
    font: PDFFont,
    color: RGB,
    options: { tracking?: number; size?: number; centerXmm?: number; yMm?: number } = {}
  ): void => {
    const text = toPrintableText(value);
    if (!text) return;
    const item = at(key);
    if (!item.visible) return;
    const size = options.size ?? item.size;
    const tracking = options.tracking ?? 0;
    const center = options.centerXmm ?? item.x + item.width / 2;
    const width = measureText(font, text, size, tracking);
    drawTrackedText(page, text, {
      x: mm(center) - width / 2,
      y: fromTop(options.yMm ?? item.y),
      size,
      font,
      color,
      tracking,
    });
  };

  if (at('orgName').visible) drawAt(settings.orgName, 'orgName', bold, primary, { tracking: mm(1.4) });
  if (at('contact').visible) {
    const contact = [settings.address, settings.email, settings.phone].filter(Boolean).join(' | ');
    drawAt(contact, 'contact', regular, muted);
  }
  const headingText = textAt('heading', 'SERTIFIKAT');
  const numberText = textAt('number', data.certificateNumber || '');
  const titleText = textAt('title', data.title || 'Sertifikat Kelulusan Magang');
  const recipientLabelText = textAt('recipientLabel', 'Diberikan dengan bangga kepada');
  const recipientName = toPrintableText(textAt('recipientName', data.recipientName || 'Nama Peserta') || data.recipientName || 'Nama Peserta');
  const nimText = toPrintableText(textAt('nim', data.nim ? `NIM ${data.nim}` : 'NIM peserta'));
  const descriptionText = toPrintableText(textAt('description', data.description || ''));
  const issuedText = formatDateId(dateOnly(data.issuedDate));
  const dateText = toPrintableText(textAt('date', issuedText || '-'));
  const dateLabelText = toPrintableText(textAt('dateLabel', 'Tanggal terbit'));
  if (headingText) drawAt(headingText, 'heading', bold, primary);
  if (numberText) drawAt(numberText, 'number', bold, textColor, { tracking: mm(0.3) });

  const titleBox = at('title');
  if (titleBox.visible) {
    const titleLines = wrapText(
      titleText.toUpperCase(),
      regular,
      titleBox.size,
      mm(titleBox.width)
    );
    let titleY = titleBox.y;
    for (const line of titleLines.slice(0, 2)) {
      drawAt(line, 'title', regular, muted, { yMm: titleY });
      titleY += titleBox.size * 0.5;
    }
  }

  drawAt(recipientLabelText, 'recipientLabel', regular, muted);
  const nameBox = at('recipientName');
  let nameSize = nameBox.size;
  while (measureText(bold, recipientName, nameSize) > mm(nameBox.width) && nameSize > 14) {
    nameSize -= 2;
  }
  drawAt(recipientName, 'recipientName', bold, textColor, { size: nameSize });

  if (nameBox.visible) {
    const halfLine = Math.min(62, nameBox.width / 2 - 8);
    page.drawLine({
      start: { x: mm(nameBox.x + nameBox.width / 2 - halfLine), y: fromTop(nameBox.y + 5) },
      end: { x: mm(nameBox.x + nameBox.width / 2 + halfLine), y: fromTop(nameBox.y + 5) },
      thickness: mm(0.7),
      color: accent,
    });
  }

  if (data.nim) drawAt(nimText, 'nim', regular, muted);

  const descriptionBox = at('description');
  if (descriptionBox.visible && descriptionText) {
    const descriptionLines = wrapText(descriptionText, regular, descriptionBox.size, mm(descriptionBox.width)).slice(0, 3);
    descriptionLines.forEach((line, index) => {
      drawAt(line, 'description', regular, muted, { yMm: descriptionBox.y + index * 5 });
    });
  }

  const dateBox = at('date');
  if (dateText) drawAt(dateText, 'date', bold, textColor);
  if (dateBox.visible && dateLabelText) drawAt(dateLabelText, 'date', regular, muted, { size: 8, yMm: dateBox.y + 5 });

  // Gambar tanda tangan memakai posisi/ukuran elemen sendiri (signatureImage),
  // sehingga tidak ikut bawa nama/jabatan (elemen signature).
  const signatureImageBox = at('signatureImage');
  if (signatureImageBox.visible) {
    const signatureImage = await embedImageSource(doc, signer.signatureUrl);
    if (signatureImage) {
      const height = mm(signatureImageBox.size);
      const width = (signatureImage.width / signatureImage.height) * height;
      page.drawImage(signatureImage, {
        x: mm(signatureImageBox.x + signatureImageBox.width / 2) - width / 2,
        y: fromTop(signatureImageBox.y) - height,
        width,
        height,
      });
    }
  }

  const signatureBox = at('signature');
  if (signatureBox.visible) {
    const halfLine = Math.min(31, signatureBox.width / 2);
    page.drawLine({
      start: { x: mm(signatureBox.x + signatureBox.width / 2 - halfLine), y: fromTop(signatureBox.y - 3) },
      end: { x: mm(signatureBox.x + signatureBox.width / 2 + halfLine), y: fromTop(signatureBox.y - 3) },
      thickness: mm(0.5),
      color: primary,
    });
    drawAt(signer.signerName || data.issuerName || 'Mentor', 'signature', bold, textColor);
    drawAt(signer.signerRole || data.issuerRole || 'Mentor', 'signature', regular, muted, {
      size: 8,
      yMm: signatureBox.y + 5,
    });
  }

  // Elemen buatan pengguna (editor Canva-like). Diurutkan berdasarkan lapisan.
  for (const item of [...(settings.customElements || [])].sort((a, b) => a.z - b.z)) {
    if (!item.visible) continue;
    const color = hexToRgb(item.color || '#123B59');

    if (item.type === 'text') {
      drawTrackedText(page, toPrintableText(item.text || ''), {
        x: mm(item.x + item.width / 2) - measureText(regular, toPrintableText(item.text || ''), item.size) / 2,
        y: fromTop(item.y),
        size: item.size,
        font: regular,
        color,
      });
    } else if (item.type === 'line') {
      const thickness = Math.max(0.2, item.size / 10);
      page.drawLine({
        start: { x: mm(item.x), y: fromTop(item.y + thickness / 2) },
        end: { x: mm(item.x + item.width), y: fromTop(item.y + thickness / 2) },
        thickness: mm(thickness),
        color,
      });
    } else if (item.type === 'box') {
      drawTopRectangle(page, {
        xMm: item.x,
        yMm: item.y,
        widthMm: item.width,
        heightMm: item.size,
        color: hexToRgb(item.background || '#E4EAF0'),
        borderColor: color,
        borderWidthMm: 0.2,
      });
    } else if (item.type === 'image' && item.url) {
      const image = item.url === PSA_LOGO_ELEMENT_URL
        ? await embedPsaLogo(doc)
        : await embedImageSource(doc, item.url);
      if (image) {
        const height = mm(item.size);
        const width = Math.min((image.width / image.height) * height, mm(item.width));
        page.drawImage(image, {
          x: mm(item.x + item.width / 2) - width / 2,
          y: fromTop(item.y) - height,
          width,
          height,
        });
      }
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
  await drawVerificationQr(doc, page, qrPayload, 30, 145, 22);

  drawAt('Pindai untuk verifikasi', 'footer', regular, muted, { size: 7, centerXmm: 41, yMm: 171 });
  drawAt(settings.note, 'footer', regular, muted, { size: 7.5 });

  return Buffer.from(await doc.save({ useObjectStreams: true }));
}

export interface GeneratedCertificateInput {
  traineeId: string;
  title: string;
  description: string;
  issuedDate?: string;
  availableFrom?: string | null;
  source: 'mission' | 'batch_award' | 'batch_completion';
  missionId?: string | null;
  submissionId?: string | null;
  batchId?: string | null;
  issuedBy?: string;
  issuedByName?: string;
  /** TTD & identitas penandatangan aktual; bila kosong diambil dari users bila issuedBy ada. */
  signatureUrl?: string;
  signerName?: string;
  signerRole?: string;
  signedBy?: string;
  signedByName?: string;
  signedByRole?: string;
  signedAt?: string;
}

/** Menyimpan sertifikat hasil generate server. Idempoten per misi/batch. */
export async function issueGeneratedCertificate(
  pool: Pool,
  input: GeneratedCertificateInput
): Promise<string | null> {
  try {
    if (input.missionId) {
      const [existing] = await pool.query<any[]>(
        'SELECT id FROM internship_certificates WHERE trainee_id = ? AND mission_id = ? LIMIT 1',
        [input.traineeId, input.missionId]
      );
      if (existing.length) return String(existing[0].id);
    }
    if (input.batchId && (input.source === 'batch_award' || input.source === 'batch_completion')) {
      const [existing] = await pool.query<any[]>(
        'SELECT id FROM internship_certificates WHERE trainee_id = ? AND batch_id = ? AND source = ? LIMIT 1',
        [input.traineeId, input.batchId, input.source]
      );
      if (existing.length) return String(existing[0].id);
    }

    const [rows] = await pool.query<any[]>(
      'SELECT id, name, nim, role FROM users WHERE id = ? LIMIT 1',
      [input.traineeId]
    );
    const trainee = rows[0];
    if (!trainee) return null;

    const issuedDate = dateOnly(input.issuedDate) || todayWib();
    const availableFrom = input.availableFrom ? dateOnly(input.availableFrom) : issuedDate;
    const certificateNumber = await generateCertificateNumber(issuedDate, input.traineeId);

    // TTD per penerbit: bila issuedBy adalah user nyata, pakai signature_url
    // miliknya; bila sistem/batch otomatis, resolver jatuh ke TTD global.
    let signerOverride: CertificateSignerOverride = {
      signatureUrl: input.signatureUrl,
      signerName: input.signerName,
      signerRole: input.signerRole,
      signedBy: input.signedBy,
      signedByName: input.signedByName,
      signedByRole: input.signedByRole,
      signedAt: input.signedAt || issuedDate,
    };
    const issuerId = input.issuedBy && input.issuedBy !== 'system' ? input.issuedBy : '';
    if (issuerId && !signerOverride.signatureUrl) {
      try {
        const [issuerRows] = await pool.query<any[]>(
          'SELECT name, role, signature_url FROM users WHERE id = ? LIMIT 1',
          [issuerId]
        );
        const issuer = issuerRows[0];
        if (issuer) {
          signerOverride = {
            ...signerOverride,
            signatureUrl: issuer.signature_url || undefined,
            signedBy: issuerId,
            signedByName: input.issuedByName || String(issuer.name || ''),
            signedByRole: issuer.role === 'admin' ? 'Admin' : issuer.role === 'mentor' ? 'Mentor' : 'Penyelenggara Program',
          };
        }
      } catch { /* fallback global tetap dipakai */ }
    }

    const fileBytes = await buildCertificatePdfBytes({
      settings: await getCertificateSettings(),
      title: input.title.slice(0, 150),
      recipientName: String(trainee.name || 'Peserta'),
      nim: String(trainee.nim || ''),
      description: input.description,
      issuedDate,
      certificateNumber,
      issuerName: input.issuedByName || signerOverride.signedByName || 'Punya Skill Academy',
      issuerRole: signerOverride.signedByRole || (input.issuedBy ? 'Penyelenggara Program' : 'Sistem Sertifikasi PSA'),
      ...signerOverride,
    });
    const id = randomUUID();
    const fileName = `sertifikat-${safeFileSlug(trainee.name)}-${issuedDate}.pdf`;

    await pool.query(
      `INSERT INTO internship_certificates
        (id, trainee_id, trainee_name, trainee_nim, title, description, certificate_number, source,
         mission_id, submission_id, batch_id, portfolio_url, issued_date, available_from,
         file_name, mime_type, file_size, file_data, issued_by, issued_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'application/pdf', ?, ?, ?, ?)`,
      [
        id,
        trainee.id,
        trainee.name,
        trainee.nim,
        input.title.slice(0, 150),
        input.description,
        certificateNumber,
        input.source,
        input.missionId || null,
        input.submissionId || null,
        input.batchId || null,
        issuedDate,
        availableFrom,
        fileName,
        fileBytes.length,
        fileBytes,
        input.issuedBy || 'system',
        input.issuedByName || 'Sistem PSA',
      ]
    );
    // Sertifikat yang langsung rilis dikabari segera; yang dijadwalkan
    // dikabari cron harian saat tanggal available_from tiba.
    try {
      await notifyAvailableCertificates(pool, { certificateIds: [id] });
    } catch (notifyError) {
      console.warn('[Certificate] Gagal mengirim notifikasi rilis:', notifyError);
    }
    return id;
  } catch (error) {
    console.error('[Certificate] Gagal membuat sertifikat otomatis:', error);
    return null;
  }
}

/** Dipanggil saat misi disetujui. Hanya membuat sertifikat bila fitur dicentang. */
export async function issueMissionCertificate(
  pool: Pool,
  submissionId: string,
  issuer?: { id?: string; name?: string }
): Promise<string | null> {
  try {
    const [rows] = await pool.query<any[]>(
      `SELECT s.id, s.trainee_id, s.mission_id, s.mission_title, s.kejuruan_name, s.status,
              s.reviewed_by,
              m.auto_certificate, m.certificate_release_date, m.certificate_title
       FROM mission_submissions s
       JOIN missions m ON m.id = s.mission_id
       WHERE s.id = ? LIMIT 1`,
      [submissionId]
    );
    const row = rows[0];
    if (!row || row.status !== 'approved' || Number(row.auto_certificate) !== 1) return null;

    const missionTitle = String(row.mission_title || 'Misi');
    const title = String(row.certificate_title || '').trim()
      || `Sertifikat Apresiasi Misi - ${missionTitle}`;
    return await issueGeneratedCertificate(pool, {
      traineeId: String(row.trainee_id),
      title: title.slice(0, 150),
      description: `Sebagai apresiasi atas keberhasilan menyelesaikan misi "${missionTitle}" pada program ${row.kejuruan_name || 'Punya Skill Academy'}.`,
      issuedDate: todayWib(),
      availableFrom: row.certificate_release_date ? dateOnly(row.certificate_release_date) : todayWib(),
      source: 'mission',
      missionId: String(row.mission_id),
      submissionId: String(row.id),
      issuedBy: issuer?.id || (row.reviewed_by ? String(row.reviewed_by) : undefined),
      issuedByName: issuer?.name || undefined,
    });
  } catch (error) {
    console.error('[Certificate] Gagal memproses sertifikat misi:', error);
    return null;
  }
}

/**
 * Menyusulkan ulang sertifikat misi yang belum pernah dibuat (mis. karena
 * gangguan sementara saat pengumpulan). Idempoten: hanya submission approved
 * dengan auto_certificate aktif dan belum punya sertifikat.
 */
export async function backfillMissingMissionCertificates(pool: Pool, limit = 200): Promise<number> {
  try {
    const [rows] = await pool.query<any[]>(
      `SELECT s.id
       FROM mission_submissions s
       JOIN missions m ON m.id = s.mission_id
       LEFT JOIN internship_certificates c
         ON c.mission_id = s.mission_id AND c.trainee_id = s.trainee_id
       WHERE s.status = 'approved'
         AND m.auto_certificate = 1
         AND c.id IS NULL
       ORDER BY s.submitted_at ASC
       LIMIT ${Math.max(1, Math.floor(limit))}`
    );
    let created = 0;
    for (const row of rows) {
      const id = await issueMissionCertificate(pool, String(row.id));
      if (id) created += 1;
    }
    if (created) {
      console.log(`[Certificate] Backfill: ${created} sertifikat misi dibuat.`);
    }
    return created;
  } catch (error) {
    console.error('[Certificate] Backfill sertifikat misi gagal:', error);
    return 0;
  }
}

interface BatchReportRow {
  userId: string;
  name: string;
  nim: string;
  kejuruanId: string | null;
  kejuruanName: string | null;
  total: number;
  hadir: number;
  terlambat: number;
  izin: number;
  sakit: number;
  alpha: number;
  latePenalty: number;
  absentPenalty: number;
  missionPoints: number;
  completedMissions: number;
  hallOfFamePoints: number;
  attendanceRate: number;
  finalPoints: number;
  finalScore: number;
}

const gradeFromScore = (score: number): string => {
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  return 'D';
};

/** Urutan peringkat mengikuti kriteria yang dicentang admin. Kriteria lama
 *  (poin misi dikurangi penalti) tetap jadi acuan utama bila tidak diubah. */
const buildRankingComparator = (criteria: RankingCriterion[]) => {
  const selected = new Set<RankingCriterion>(criteria);
  const scoreOf = (row: BatchReportRow) =>
    (selected.has('mission_points') ? row.missionPoints : 0)
    - (selected.has('late_penalty') ? row.latePenalty : 0)
    - (selected.has('absent_penalty') ? row.absentPenalty : 0);

  const tieBreakers: Array<(a: BatchReportRow, b: BatchReportRow) => number> = [];
  if (selected.has('attendance')) {
    tieBreakers.push((a, b) => b.attendanceRate - a.attendanceRate);
  }
  if (selected.has('hall_of_fame')) {
    tieBreakers.push((a, b) => b.hallOfFamePoints - a.hallOfFamePoints);
  }
  if (selected.has('completed_missions')) {
    tieBreakers.push((a, b) => b.completedMissions - a.completedMissions);
  }
  tieBreakers.push(
    (a, b) => b.finalScore - a.finalScore,
    (a, b) => a.name.localeCompare(b.name, 'id-ID')
  );

  return {
    scoreOf,
    compare: (a: BatchReportRow, b: BatchReportRow) => {
      const diff = scoreOf(b) - scoreOf(a);
      if (diff !== 0) return diff;
      for (const tieBreaker of tieBreakers) {
        const tieDiff = tieBreaker(a, b);
        if (tieDiff !== 0) return tieDiff;
      }
      return 0;
    },
  };
};

/** Tanggal libur dari pengaturan; libur nasional ikut otomatis seperti di appData. */
const parseSpecialDayDates = (value: unknown): string[] => {
  let raw = value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = [];
    }
  }
  const days = mergeSpecialDaysWithNationalHolidays(
    (Array.isArray(raw) ? raw : []) as any
  );
  return days.map(day => dateOnly(day.date)).filter(Boolean);
};

/** Tanggal yang dikecualikan dari penalti alpha: ada check-in atau izin disetujui. */
const buildHallOfFameExemptDates = async (
  pool: Pool,
  endDate: string
): Promise<Map<string, Set<string>>> => {
  const exemptByUser = new Map<string, Set<string>>();
  const add = (userId: string, date: string) => {
    if (!userId || !date) return;
    const set = exemptByUser.get(userId) || new Set<string>();
    set.add(date);
    exemptByUser.set(userId, set);
  };

  const [attendanceRows] = await pool.query<any[]>(
    `SELECT user_id, attendance_date FROM attendance_records
      WHERE check_in_time IS NOT NULL
        AND attendance_date >= ? AND attendance_date <= ?`,
    [ABSENT_PENALTY_START_DATE, endDate]
  );
  for (const row of attendanceRows) {
    add(String(row.user_id), dateOnly(row.attendance_date));
  }

  const [leaveRows] = await pool.query<any[]>(
    `SELECT user_id, start_date, end_date FROM leave_requests
      WHERE status = 'approved'
        AND end_date >= ? AND start_date <= ?`,
    [ABSENT_PENALTY_START_DATE, endDate]
  );
  for (const row of leaveRows) {
    const start = dateOnly(row.start_date);
    const end = dateOnly(row.end_date);
    if (!start || !end) continue;
    let timestamp = Math.max(Date.parse(`${start}T00:00:00Z`), Date.parse(`${ABSENT_PENALTY_START_DATE}T00:00:00Z`));
    const endTimestamp = Math.min(Date.parse(`${end}T00:00:00Z`), Date.parse(`${endDate}T00:00:00Z`));
    for (let guard = 0; timestamp <= endTimestamp && guard < 400; timestamp += 86_400_000, guard += 1) {
      add(String(row.user_id), new Date(timestamp).toISOString().slice(0, 10));
    }
  }
  return exemptByUser;
};

/** Skor Hall of Fame mengikuti perhitungan di endpoint hall-of-fame/trainees. */
const computeHallOfFamePoints = async (
  pool: Pool,
  userId: string,
  joinedDate: string | null,
  attendanceStartDate: string | null,
  absentPenaltyPerDay: number,
  today: string,
  specialDayDates: string[],
  exemptDates: Set<string>
): Promise<{ points: number; completedMissions: number }> => {
  const [missionRows] = await pool.query<any[]>(
    `SELECT COALESCE(SUM(points), 0) AS approved_points, COUNT(*) AS completed_missions
       FROM mission_submissions
      WHERE trainee_id = ? AND status = 'approved'`,
    [userId]
  );
  const [lateRows] = await pool.query<any[]>(
    `SELECT COALESCE(SUM(late_penalty_points), 0) AS late_penalty
       FROM attendance_records
      WHERE user_id = ? AND late_penalty_points > 0
        AND check_out_time IS NOT NULL
        AND (verification_status <> 'verified' OR verified_by LIKE 'Sistem%')`,
    [userId]
  );
  const absent = computeAbsentPenalty({
    workDays: [...WORK_DAYS],
    absentPointPenaltyPerDay: absentPenaltyPerDay,
    today,
    joinedDate,
    attendanceStartDate,
    attendedOrLeaveDates: exemptDates,
    specialDayDates,
  });
  const points = Math.max(
    0,
    Number(missionRows[0]?.approved_points || 0)
      - Number(lateRows[0]?.late_penalty || 0)
      - absent.absentPenaltyPoints
  );
  return { points, completedMissions: Number(missionRows[0]?.completed_missions || 0) };
};

/**
 * Membuat rapot akhir batch + sertifikat peringkat 1-3. Aman dipanggil ulang:
 * rapot di-upsert dan sertifikat dicek berdasarkan batch + penerima.
 */
export async function generateBatchReportCards(pool: Pool, batchId: string): Promise<{ reports: number; certificates: number }> {
  const result = { reports: 0, certificates: 0 };
  const [batchRows] = await pool.query<any[]>('SELECT * FROM batches WHERE id = ? LIMIT 1', [batchId]);
  const batch = batchRows[0];
  if (!batch) return result;

  const [enrollmentRows] = await pool.query<any[]>(
    `SELECT be.user_id, be.kejuruan_id, be.kejuruan_name,
            u.name, u.nim, u.joined_date, u.attendance_start_date,
            u.kejuruan_id AS user_kejuruan_id, u.kejuruan_name AS user_kejuruan_name
     FROM batch_enrollments be
     JOIN users u ON u.id = be.user_id
     WHERE be.batch_id = ? AND u.role = 'trainee'
     ORDER BY u.name ASC`,
    [batchId]
  );
  if (!enrollmentRows.length) return result;

  const [settingRows] = await pool.query<any[]>(
    'SELECT absent_point_penalty_per_day, special_days FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
  );
  const absentPenaltyPerDay = normalizeAbsentPointPenaltyPerDay(settingRows[0]?.absent_point_penalty_per_day);
  const specialDayDates = parseSpecialDayDates(settingRows[0]?.special_days);
  const rankingSettings = await getRankingSettings(pool);
  const rankingComparator = buildRankingComparator(rankingSettings.criteria);
  const today = todayWib();
  const hallOfFameExemptDates = await buildHallOfFameExemptDates(pool, today);

  const startDate = dateOnly(batch.start_date) || '2026-10-01';
  const endDate = dateOnly(batch.end_date) || today;
  const rows: BatchReportRow[] = [];

  for (const enrollment of enrollmentRows) {
    const userId = String(enrollment.user_id);
    const [attendanceRows] = await pool.query<any[]>(
      `SELECT status, COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN check_out_time IS NOT NULL
                                 AND (verification_status <> 'verified' OR verified_by LIKE 'Sistem%')
                                THEN late_penalty_points ELSE 0 END), 0) AS late_penalty
       FROM attendance_records
       WHERE user_id = ? AND attendance_date BETWEEN ? AND ?
       GROUP BY status`,
      [userId, startDate, endDate]
    );
    const counts: Record<string, number> = { hadir: 0, terlambat: 0, izin: 0, sakit: 0, alpha: 0 };
    let latePenalty = 0;
    let total = 0;
    for (const row of attendanceRows) {
      const key = String(row.status);
      if (key in counts) counts[key] += Number(row.total || 0);
      total += Number(row.total || 0);
      latePenalty += Number(row.late_penalty || 0);
    }

    const [pointRows] = await pool.query<any[]>(
      `SELECT COALESCE(SUM(points), 0) AS points
       FROM mission_submissions
       WHERE trainee_id = ? AND status = 'approved'
         AND DATE(submitted_at) BETWEEN ? AND ?`,
      [userId, startDate, endDate]
    );
    const missionPoints = Number(pointRows[0]?.points || 0);
    const present = counts.hadir + counts.terlambat;
    const attendanceRate = total > 0 ? Math.round((present / total) * 10000) / 100 : 0;
    // Penalti tidak hadir dihitung dari jadwal kerja + exempi izin/sakit/hadir,
    // konsisten dengan perhitungan penalti di sisi klien (AppContext).
    const absent = computeAbsentPenalty({
      workDays: [...WORK_DAYS],
      absentPointPenaltyPerDay: absentPenaltyPerDay,
      today,
      joinedDate: enrollment.joined_date ? dateOnly(enrollment.joined_date) : null,
      attendanceStartDate: enrollment.attendance_start_date ? dateOnly(enrollment.attendance_start_date) : null,
      attendedOrLeaveDates: hallOfFameExemptDates.get(userId) || new Set<string>(),
      specialDayDates,
    });
    const absentPenalty = absent.absentPenaltyPoints;
    const finalPoints = Math.max(0, missionPoints - latePenalty - absentPenalty);
    // Skala 0-100: 50% kehadiran + maksimal 50 poin dari capaian misi.
    const finalScore = Math.max(0, Math.min(100,
      Math.round((attendanceRate * 0.5 + Math.min(50, missionPoints / 10)) * 100) / 100
    ));
    const hallOfFame = await computeHallOfFamePoints(
      pool,
      userId,
      enrollment.joined_date ? dateOnly(enrollment.joined_date) : null,
      enrollment.attendance_start_date ? dateOnly(enrollment.attendance_start_date) : null,
      absentPenaltyPerDay,
      today,
      specialDayDates,
      hallOfFameExemptDates.get(userId) || new Set<string>()
    );

    rows.push({
      userId,
      name: String(enrollment.name || ''),
      nim: String(enrollment.nim || ''),
      kejuruanId: enrollment.kejuruan_id || enrollment.user_kejuruan_id || null,
      kejuruanName: enrollment.kejuruan_name || enrollment.user_kejuruan_name || null,
      total,
      hadir: counts.hadir,
      terlambat: counts.terlambat,
      izin: counts.izin,
      sakit: counts.sakit,
      alpha: counts.alpha,
      latePenalty,
      absentPenalty,
      missionPoints,
      completedMissions: hallOfFame.completedMissions,
      hallOfFamePoints: hallOfFame.points,
      attendanceRate,
      finalPoints,
      finalScore,
    });
  }

  rows.sort(rankingComparator.compare);
  const batchName = String(batch.name || batch.code || 'Batch');
  const batchCode = String(batch.code || '');

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const rank = index + 1;
    const grade = gradeFromScore(row.finalScore);
    const summary = `Kehadiran ${row.hadir} hadir, ${row.terlambat} terlambat, ${row.izin} izin, ${row.sakit} sakit, ${row.alpha} alpha. `
      + `Capaian misi ${row.missionPoints} poin (${row.completedMissions} misi), penalti keterlambatan ${row.latePenalty} poin, penalti alpha ${row.absentPenalty} poin. `
      + `Poin Hall of Fame ${row.hallOfFamePoints}, skor akhir ${row.finalScore}. `
      + `Kriteria peringkat: ${rankingSettings.criteria.join(', ')}. `
      + `Peringkat ${rank} dari ${rows.length} peserta batch.`;
    const id = `rc-${randomUUID()}`;
    await pool.query(
      `INSERT INTO trainee_report_cards
        (id, trainee_id, trainee_name, trainee_nim, batch_id, batch_name, kejuruan_id, kejuruan_name,
         period_start, period_end, total_work_days, present_days, late_days, leave_days, sick_days,
         alpha_days, attendance_rate, mission_points, late_penalty_points, absent_penalty_points,
         final_points, batch_rank, batch_size, grade, summary, payload, published, generated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'system')
       ON DUPLICATE KEY UPDATE
         trainee_name = VALUES(trainee_name), trainee_nim = VALUES(trainee_nim),
         batch_name = VALUES(batch_name), kejuruan_id = VALUES(kejuruan_id), kejuruan_name = VALUES(kejuruan_name),
         period_start = VALUES(period_start), period_end = VALUES(period_end),
         total_work_days = VALUES(total_work_days), present_days = VALUES(present_days),
         late_days = VALUES(late_days), leave_days = VALUES(leave_days), sick_days = VALUES(sick_days),
         alpha_days = VALUES(alpha_days), attendance_rate = VALUES(attendance_rate),
         mission_points = VALUES(mission_points), late_penalty_points = VALUES(late_penalty_points),
         absent_penalty_points = VALUES(absent_penalty_points), final_points = VALUES(final_points),
         batch_rank = VALUES(batch_rank), batch_size = VALUES(batch_size), grade = VALUES(grade),
         summary = VALUES(summary), payload = VALUES(payload)`,
      [
        id, row.userId, row.name, row.nim, batchId, batchName, row.kejuruanId, row.kejuruanName,
        startDate, endDate, row.total, row.hadir, row.terlambat, row.izin, row.sakit,
        row.alpha, row.attendanceRate, row.missionPoints, row.latePenalty, row.alpha * absentPenaltyPerDay,
        row.finalPoints, rank, rows.length, grade, summary,
        JSON.stringify({
          attendanceRate: row.attendanceRate,
          finalScore: row.finalScore,
          missionPoints: row.missionPoints,
          completedMissions: row.completedMissions,
          latePenalty: row.latePenalty,
          absentPenalty: row.absentPenalty,
          hallOfFamePoints: row.hallOfFamePoints,
          finalPoints: row.finalPoints,
          rankingCriteria: rankingSettings.criteria,
          rankingSnapshot: {
            attendanceRate: row.attendanceRate,
            finalScore: row.finalScore,
            missionPoints: row.missionPoints,
            completedMissions: row.completedMissions,
            latePenalty: row.latePenalty,
            absentPenalty: row.absentPenalty,
            hallOfFamePoints: row.hallOfFamePoints,
            finalPoints: row.finalPoints,
          },
          counts: {
            hadir: row.hadir, terlambat: row.terlambat, izin: row.izin, sakit: row.sakit, alpha: row.alpha,
          },
        }),
      ]
    );
    result.reports += 1;

    if (rank <= 3) {
      const certificateId = await issueGeneratedCertificate(pool, {
        traineeId: row.userId,
        title: `Peringkat ${rank} Batch ${batchCode || batchName}`,
        description: `Penghargaan sebagai peringkat ${rank} dari ${rows.length} peserta pada ${batchName}. `
          + `Kehadiran ${row.attendanceRate}%, ${row.completedMissions} misi selesai, ${row.missionPoints} poin misi, `
          + `poin Hall of Fame ${row.hallOfFamePoints}. Kriteria: ${rankingSettings.criteria.join(', ')}.`,
        issuedDate: todayWib(),
        availableFrom: todayWib(),
        source: 'batch_award',
        batchId,
      });
      if (certificateId) result.certificates += 1;
    }
  }

  return result;
}

/** Membuat rapot + penghargaan untuk batch yang sudah selesai dan belum diproses. */
export async function finalizeCompletedBatches(pool: Pool, _date?: string): Promise<number> {
  const [rows] = await pool.query<any[]>(
    `SELECT b.id FROM batches b
     WHERE b.status = 'selesai'
       AND b.end_date IS NOT NULL
       AND EXISTS (SELECT 1 FROM batch_enrollments be WHERE be.batch_id = b.id)
       AND NOT EXISTS (SELECT 1 FROM trainee_report_cards rc WHERE rc.batch_id = b.id)
     ORDER BY b.end_date ASC
     LIMIT 20`
  );
  let processed = 0;
  for (const row of rows) {
    try {
      await generateBatchReportCards(pool, String(row.id));
      processed += 1;
    } catch (error) {
      console.error('[Certificate] Gagal membuat rapot batch', row.id, error);
    }
  }
  return processed;
}
