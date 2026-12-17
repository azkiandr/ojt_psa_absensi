/** Email bawaan sistem yang bukan alamat nyata pengguna. */
const REAL_HADIRKU_EMAILS = new Set(['admin@hadirku.id', 'admin2@hadirku.id']);

export const isPlaceholderEmail = (value?: string | null): boolean => {
  const email = String(value || '').trim().toLowerCase();
  if (!email) return true;
  if (REAL_HADIRKU_EMAILS.has(email)) return false;
  return /@internal\.hadirku\.id$/.test(email) || /^\d{8}@hadirku\.id$/.test(email);
};

/** Tampilan email di UI: placeholder ditampilkan sebagai “Belum diisi”. */
export const displayEmail = (value?: string | null): string =>
  isPlaceholderEmail(value) ? 'Belum diisi' : String(value || '').trim();
