/**
 * Konfigurasi & tata letak sertifikat yang dipakai bersama oleh:
 * - pratinjau HTML (CertificateTemplatePreview),
 * - generator PDF di browser (certificateTemplate.ts),
 * - generator PDF di server (server/certificates.ts).
 *
 * Semua posisi dalam milimeter, diukur dari sisi kiri-atas kertas A4 landscape
 * (297 x 210 mm). Satu "cqw" di pratinjau = 2,97 mm.
 */

export const CERTIFICATE_PAGE_WIDTH_MM = 297;
export const CERTIFICATE_PAGE_HEIGHT_MM = 210;
export const mmToCqw = (value: number) => (value / CERTIFICATE_PAGE_WIDTH_MM) * 100;

export interface CertificatePartnerLogo {
  name: string;
  url: string;
}

/**
 * Teks elemen yang bisa diubah admin. Nilai bawaan memakai token dinamis agar
 * pratinjau contoh dan PDF sertifikat nyata tetap memakai data yang sama.
 */
export const CERTIFICATE_TEXT_KEYS = [
  'heading',
  'number',
  'title',
  'recipientLabel',
  'recipientName',
  'nim',
  'description',
  'date',
  'dateLabel',
] as const;

export type CertificateTextKey = typeof CERTIFICATE_TEXT_KEYS[number];
export type CertificateTextSettings = Record<CertificateTextKey, string>;

export const CERTIFICATE_TEXT_TOKENS = [
  'certificateNumber',
  'title',
  'recipientName',
  'nim',
  'description',
  'date',
  'issuerName',
  'issuerRole',
  'signerName',
  'signerRole',
  'signedAt',
] as const;

export const DEFAULT_CERTIFICATE_TEXTS: CertificateTextSettings = {
  heading: 'SERTIFIKAT',
  number: '{certificateNumber}',
  title: '{title}',
  recipientLabel: 'Diberikan dengan bangga kepada',
  recipientName: '{recipientName}',
  nim: 'NIM {nim}',
  description: '{description}',
  date: '{date}',
  dateLabel: 'Tanggal terbit',
};

export type CertificateElementKey =
  | 'logoMain'
  | 'partnerLogos'
  | 'orgName'
  | 'contact'
  | 'heading'
  | 'number'
  | 'title'
  | 'recipientLabel'
  | 'recipientName'
  | 'nim'
  | 'description'
  | 'date'
  | 'signatureImage'
  | 'signature'
  | 'footer';

export interface CertificateElementBox {
  /** Posisi kiri (mm). */
  x: number;
  /** Posisi atas (mm). */
  y: number;
  /** Lebar kotak (mm). Untuk gambar, tinggi mengikuti rasio/field size. */
  width: number;
  /** Ukuran font (pt) atau tinggi gambar (mm) untuk elemen gambar. */
  size: number;
  visible: boolean;
}

export type CertificateLayout = Record<CertificateElementKey, CertificateElementBox>;

export type CertificateCustomElementType = 'text' | 'line' | 'box' | 'image';

/** Elemen buatan pengguna (mode Canva) yang ikut tersimpan dan tercetak di PDF. */
export interface CertificateCustomElement {
  id: string;
  type: CertificateCustomElementType;
  x: number;
  y: number;
  width: number;
  /** Ukuran font (pt), tinggi gambar (mm), atau ketebalan garis (mm). */
  size: number;
  visible: boolean;
  z: number;
  text?: string;
  url?: string;
  color?: string;
  background?: string;
}

/**
 * Penanda gambar elemen bebas yang harus dirender memakai logo PSA bawaan.
 * Disimpan sebagai URL khusus supaya pilihan ini ikut tersimpan di database
 * dan bisa dirender sama oleh pratinjau, PDF browser, maupun PDF server.
 */
export const PSA_LOGO_ELEMENT_URL = '__PSA_LOGO__';

export interface CertificateSettings {
  orgName: string;
  address: string;
  email: string;
  phone: string;
  note: string;
  logoMainUrl: string;
  partnerLogos: CertificatePartnerLogo[];
  signatureUrl: string;
  signerName: string;
  signerRole: string;
  texts: CertificateTextSettings;
  layout: CertificateLayout;
  customElements: CertificateCustomElement[];
}

export interface CertificateTemplatePreset {
  id: string;
  name: string;
  settings: CertificateSettings;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

const box = (
  x: number,
  y: number,
  width: number,
  size: number,
  visible = true
): CertificateElementBox => ({ x, y, width, size, visible });

/** Tata letak bawaan mengikuti deset lama supaya tampilan tidak berubah. */
export const DEFAULT_CERTIFICATE_LAYOUT: CertificateLayout = {
  logoMain: box(128.5, 17, 40, 18),
  partnerLogos: box(18, 17, 45, 14, false),
  orgName: box(48.5, 47, 200, 10),
  contact: box(48.5, 52, 200, 7.5, false),
  heading: box(48.5, 62, 200, 34),
  number: box(48.5, 70, 200, 9.5),
  title: box(38.5, 78, 220, 11),
  recipientLabel: box(48.5, 86, 200, 10),
  recipientName: box(43.5, 101, 210, 32),
  nim: box(48.5, 114, 200, 10),
  description: box(53.5, 124, 190, 10),
  date: box(98.5, 148, 100, 10.5),
  // Gambar tanda tangan dipisah dari nama/jabatan agar bisa digeser mandiri.
  // signatureImage: gambar TTD (atas), signature: garis + nama/jabatan (bawah).
  signatureImage: box(206, 147, 62, 17),
  signature: box(206, 170, 62, 11),
  footer: box(18.5, 194, 260, 7.5),
};

export const DEFAULT_CERTIFICATE_SETTINGS: CertificateSettings = {
  orgName: 'PUNYA SKILL ACADEMY',
  address: '',
  email: '',
  phone: '',
  note: 'Dokumen ini diterbitkan secara digital melalui sistem absensi Punya Skill Academy.',
  logoMainUrl: '',
  partnerLogos: [],
  signatureUrl: '',
  signerName: '',
  signerRole: 'Mentor',
  texts: DEFAULT_CERTIFICATE_TEXTS,
  layout: DEFAULT_CERTIFICATE_LAYOUT,
  customElements: [],
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const clampLayout = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export const normalizeCertificateLayout = (value: unknown): CertificateLayout => {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<CertificateLayout>;
  const result = {} as CertificateLayout;
  (Object.keys(DEFAULT_CERTIFICATE_LAYOUT) as CertificateElementKey[]).forEach(key => {
    const fallback = DEFAULT_CERTIFICATE_LAYOUT[key];
    const item = raw[key] as Partial<CertificateElementBox> | undefined;
    result[key] = {
      x: isFiniteNumber(item?.x) ? Math.max(0, Math.min(CERTIFICATE_PAGE_WIDTH_MM, item!.x!)) : fallback.x,
      y: isFiniteNumber(item?.y) ? Math.max(0, Math.min(CERTIFICATE_PAGE_HEIGHT_MM, item!.y!)) : fallback.y,
      width: isFiniteNumber(item?.width) ? Math.max(5, Math.min(CERTIFICATE_PAGE_WIDTH_MM, item!.width!)) : fallback.width,
      size: isFiniteNumber(item?.size) ? Math.max(4, Math.min(48, item!.size!)) : fallback.size,
      visible: typeof item?.visible === 'boolean' ? item.visible : fallback.visible,
    };
  });

  // Backward compat: layout lama menyimpan signature (gambar+nama) sebagai satu elemen.
  // Jika signatureImage belum ada, turunkan posisinya dari signature agar tidak menimpa nama.
  const rawHasSignatureImage = !!(raw as any).signatureImage;
  if (!rawHasSignatureImage && (raw as any).signature) {
    const signature = result.signature;
    result.signatureImage = {
      x: signature.x,
      y: Math.max(0, signature.y - Math.min(20, signature.size + 6) - 4),
      width: signature.width,
      size: Math.max(8, Math.min(48, signature.size + 6)),
      visible: signature.visible,
    };
  }

  return result;
};

const asText = (value: unknown, fallback = '') =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;

export const normalizeCertificateTexts = (value: unknown): CertificateTextSettings => {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<CertificateTextSettings>;
  const result = { ...DEFAULT_CERTIFICATE_TEXTS };
  (CERTIFICATE_TEXT_KEYS as readonly CertificateTextKey[]).forEach(key => {
    const text = asText(raw[key], DEFAULT_CERTIFICATE_TEXTS[key]).trim();
    result[key] = text ? text.slice(0, 500) : DEFAULT_CERTIFICATE_TEXTS[key];
  });
  return result;
};

/** Identitas penandatangan aktual (mentor/admin yang menerbitkan dokumen). */
export interface CertificateSignerOverride {
  signatureUrl?: string;
  signerName?: string;
  signerRole?: string;
  signedBy?: string;
  signedByName?: string;
  signedByRole?: string;
  signedAt?: string;
}

export interface ResolvedCertificateSigner {
  signatureUrl: string;
  signerName: string;
  signerRole: string;
  signedBy?: string;
  signedAt?: string;
  usingUserSignature: boolean;
}

/**
 * Tanda tangan per pengguna selalu didahulukan. Bila pengguna belum mengunggah
 * TTD sendiri, dipakai TTD global dari pengaturan sertifikat. Nama/jabatan
 * mengikuti sumber gambarnya agar gambar dan identitas tidak tertukar.
 */
export const resolveCertificateSigner = (
  settings: CertificateSettings,
  override: CertificateSignerOverride = {},
  fallbackName = '',
  fallbackRole = ''
): ResolvedCertificateSigner => {
  const userSignatureUrl = String(override.signatureUrl || '').trim();
  const userName = String(override.signedByName || override.signerName || '').trim();
  const userRole = String(override.signedByRole || override.signerRole || '').trim();
  const usingUserSignature = Boolean(userSignatureUrl);

  if (usingUserSignature) {
    return {
      signatureUrl: userSignatureUrl,
      signerName: userName || fallbackName || settings.signerName || 'Mentor',
      signerRole: userRole || fallbackRole || settings.signerRole || 'Mentor',
      signedBy: override.signedBy,
      signedAt: override.signedAt,
      usingUserSignature,
    };
  }

  const hasGlobalSigner = Boolean(settings.signerName?.trim());
  return {
    signatureUrl: settings.signatureUrl || '',
    signerName: hasGlobalSigner ? settings.signerName : userName || fallbackName || settings.signerName || 'Mentor',
    signerRole: hasGlobalSigner
      ? settings.signerRole || userRole || fallbackRole || 'Mentor'
      : userRole || fallbackRole || settings.signerRole || 'Mentor',
    signedBy: override.signedBy,
    signedAt: override.signedAt,
    usingUserSignature,
  };
};

export interface CertificateTextContext {
  certificateNumber?: string;
  title?: string;
  recipientName?: string;
  nim?: string;
  description?: string;
  date?: string;
  issuerName?: string;
  issuerRole?: string;
  signerName?: string;
  signerRole?: string;
  signedAt?: string;
}

/** Render teks konfigurasi; token yang tidak ada datanya dihilangkan. */
export const resolveCertificateText = (
  settings: CertificateSettings | undefined,
  key: CertificateTextKey,
  context: CertificateTextContext = {},
  fallback = ''
): string => {
  const template = settings?.texts?.[key] || DEFAULT_CERTIFICATE_TEXTS[key] || fallback;
  return template
    .replace(/\{\s*([A-Za-z]+)\s*\}/g, (_match, token: string) => {
      const value = (context as Record<string, string | undefined>)[token];
      return value == null ? '' : String(value);
    })
    .trim();
};

export const normalizeCertificateSettings = (value: unknown): CertificateSettings => {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<CertificateSettings>;
  const partnerLogos = Array.isArray(raw.partnerLogos)
    ? raw.partnerLogos
      .slice(0, 6)
      .map(item => ({
        name: asText((item as CertificatePartnerLogo)?.name).slice(0, 80),
        url: asText((item as CertificatePartnerLogo)?.url).slice(0, 2000),
      }))
      .filter(item => item.url)
    : [];
  const customElements = (Array.isArray(raw.customElements) ? raw.customElements : [])
    .slice(0, 80)
    .map((item, index) => {
      const source = item as Partial<CertificateCustomElement>;
      const type: CertificateCustomElementType = ['text', 'line', 'box', 'image'].includes(source.type || '')
        ? source.type as CertificateCustomElementType
        : 'text';
      return {
        id: asText(source.id).slice(0, 64) || `custom-${index + 1}`,
        type,
        x: isFiniteNumber(source.x) ? clampLayout(source.x!, 0, CERTIFICATE_PAGE_WIDTH_MM - 5) : 40,
        y: isFiniteNumber(source.y) ? clampLayout(source.y!, 0, CERTIFICATE_PAGE_HEIGHT_MM - 5) : 40,
        width: isFiniteNumber(source.width) ? clampLayout(source.width!, 5, CERTIFICATE_PAGE_WIDTH_MM) : 60,
        size: isFiniteNumber(source.size) ? clampLayout(source.size!, 2, 80) : 12,
        visible: typeof source.visible === 'boolean' ? source.visible : true,
        z: isFiniteNumber(source.z) ? Math.round(clampLayout(source.z!, 0, 100)) : index + 1,
        text: asText(source.text).slice(0, 500),
        url: asText(source.url).slice(0, 2000),
        color: asText(source.color, '#123B59').slice(0, 32),
        background: asText(source.background, '#E4EAF0').slice(0, 32),
      } as CertificateCustomElement;
    });

  return {
    orgName: asText(raw.orgName, DEFAULT_CERTIFICATE_SETTINGS.orgName).slice(0, 120) || DEFAULT_CERTIFICATE_SETTINGS.orgName,
    address: asText(raw.address).slice(0, 300),
    email: asText(raw.email).slice(0, 120),
    phone: asText(raw.phone).slice(0, 60),
    note: asText(raw.note, DEFAULT_CERTIFICATE_SETTINGS.note).slice(0, 500),
    logoMainUrl: asText(raw.logoMainUrl).slice(0, 2000),
    partnerLogos,
    signatureUrl: asText(raw.signatureUrl).slice(0, 2000),
    signerName: asText(raw.signerName).slice(0, 120),
    signerRole: asText(raw.signerRole, DEFAULT_CERTIFICATE_SETTINGS.signerRole).slice(0, 120),
    texts: normalizeCertificateTexts(raw.texts),
    layout: normalizeCertificateLayout(raw.layout),
    customElements,
  };
};
