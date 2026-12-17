const normalize = (value: string) => value.trim().toLocaleLowerCase('id-ID');

/** Kode jurusan buatan admin: tepat 3 huruf A-Z. */
export const isShortKejuruanCode = (value: string) => /^[A-Za-z]{3}$/.test(String(value || '').trim());

const legacyCodes: Record<string, string> = {
  'imp-1nl422t': 'SBC',
  'imp-1t5ojqc': 'SIP',
  'imp-hyd7hm': 'WEB',
  'sb-04': 'SBC',
  'st-04': 'SIP',
  'web-04': 'WEB',
  'sc-04': 'SCR',
};

/** Nama kejuruan lama yang dipetakan ke kode 3 huruf. */
const legacyNameCodes: Array<{ match: (name: string) => boolean; code: string }> = [
  { match: name => name.includes('pemasangan sistem integrasi bangunan cerdas'), code: 'SBC' },
  { match: name => name.includes('pembuatan sistem informasi pariwisata berbasis website'), code: 'SIP' },
  { match: name => name.includes('pengembangan web dengan node.js dan react'), code: 'WEB' },
  { match: name => name === 'smart creative' || name.includes('generative ai') || name.includes('konten visual') || name.includes('optimalisasi pemasaran'), code: 'SCR' },
];

export const canonicalKejuruanCode = (name: string, currentCode: string) => {
  // Kode 3 huruf buatan admin selalu dipertahankan (mis. WEB, OPM, KVS, SBC, AIG).
  if (isShortKejuruanCode(currentCode)) return String(currentCode).trim().toUpperCase();
  const named = legacyNameCodes.find(item => item.match(normalize(name)));
  if (named) return named.code;
  return legacyCodes[normalize(currentCode)] || currentCode;
};

/** Pemetaan nama kejuruan ke kode 3 huruf untuk nomor sertifikat. */
const shortCodeByName: Array<{ match: (name: string) => boolean; code: string }> = [
  { match: name => name.includes('pemasangan sistem integrasi bangunan cerdas'), code: 'SBC' },
  { match: name => name.includes('pengembangan web'), code: 'WEB' },
  { match: name => name.includes('sistem informasi pariwisata'), code: 'SIP' },
  { match: name => name.includes('optimalisasi pemasaran'), code: 'OPM' },
  { match: name => name.includes('konten visual'), code: 'KVS' },
  { match: name => name.includes('generative ai') || name.includes('ai generative') || name.includes('konten digital'), code: 'AIG' },
  { match: name => name === 'smart creative', code: 'SCR' },
];

/**
 * Kode jurusan 3 huruf untuk nomor sertifikat.
 * Urutan: nama kejuruan -> kode valid 3 huruf -> huruf dari kode lama -> inisial nama -> GEN.
 */
export const kejuruanShortCode = (name: string, code: string) => {
  const normalizedName = normalize(name || '');
  const named = shortCodeByName.find(item => item.match(normalizedName));
  if (named) return named.code;
  if (isShortKejuruanCode(code)) return String(code).trim().toUpperCase();

  const letters = String(code || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (letters.length >= 3) return letters.slice(0, 3);
  if (letters.length > 0) return letters;

  const initials = normalizedName
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(word => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 3);
  return initials.length ? initials : 'GEN';
};

/** Saran kode 3 huruf saat admin menambah kejuruan baru. */
export const suggestKejuruanCode = (name: string) => {
  const normalizedName = normalize(name || '');
  const named = shortCodeByName.find(item => item.match(normalizedName));
  if (named) return named.code;

  const initials = normalizedName
    .split(/[^a-z0-9]+/)
    .filter(word => word.length > 2)
    .map(word => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 3);
  return initials.length >= 2 ? initials : '';
};
