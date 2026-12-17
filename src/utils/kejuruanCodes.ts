import { Kejuruan } from '../types';

export interface KejuruanFilterOption {
  value: string;
  programId: string;
  name: string;
  label: string;
}

const legacyKejuruanCodes: Record<string, string> = {
  'IMP-1nl422t': 'SBC',
  'IMP-1t5ojqc': 'SIP',
  'IMP-hyd7hm': 'WEB',
  'SB-04': 'SBC',
  'ST-04': 'SIP',
  'WEB-04': 'WEB',
  'SC-04': 'SCR',
};

/** Kode jurusan buatan admin: tepat 3 huruf A-Z (WEB, OPM, KVS, SBC, AIG). */
export const isShortKejuruanCode = (value: string) => /^[A-Za-z]{3}$/.test(String(value || '').trim());

const shortCodeByName: Array<{ match: (name: string) => boolean; code: string }> = [
  { match: name => name.includes('pemasangan sistem integrasi bangunan cerdas'), code: 'SBC' },
  { match: name => name.includes('pengembangan web'), code: 'WEB' },
  { match: name => name.includes('sistem informasi pariwisata'), code: 'SIP' },
  { match: name => name.includes('optimalisasi pemasaran'), code: 'OPM' },
  { match: name => name.includes('konten visual'), code: 'KVS' },
  { match: name => name.includes('generative ai') || name.includes('ai generative') || name.includes('konten digital'), code: 'AIG' },
  { match: name => name === 'smart creative', code: 'SCR' },
];

const legacyNameCodes: Array<{ match: (name: string) => boolean; code: string }> = [
  { match: name => name.includes('pemasangan sistem integrasi bangunan cerdas'), code: 'SBC' },
  { match: name => name.includes('pembuatan sistem informasi pariwisata berbasis website'), code: 'SIP' },
  { match: name => name.includes('pengembangan web dengan node.js dan react'), code: 'WEB' },
  { match: name => name === 'smart creative', code: 'SCR' },
];

export const canonicalKejuruanCode = (name: string, code: string) => {
  // Kode 3 huruf buatan admin selalu dipertahankan.
  if (isShortKejuruanCode(code)) return String(code).trim().toUpperCase();
  const normalizedName = name.trim().toLocaleLowerCase('id-ID');
  const named = legacyNameCodes.find(item => item.match(normalizedName));
  if (named) return named.code;
  const legacy = legacyKejuruanCodes[code.trim().toUpperCase()] || legacyKejuruanCodes[code.trim()];
  return legacy || code;
};

const initialsOf = (name: string, minWordLength: number) =>
  name
    .split(/[^a-z0-9]+/)
    .filter(word => word.length >= minWordLength)
    .map(word => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 3);

/** Kode jurusan 3 huruf untuk nomor sertifikat. */
export const kejuruanShortCode = (name: string, code: string) => {
  const normalizedName = String(name || '').trim().toLocaleLowerCase('id-ID');
  const named = shortCodeByName.find(item => item.match(normalizedName));
  if (named) return named.code;
  if (isShortKejuruanCode(code)) return String(code).trim().toUpperCase();

  const letters = String(code || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (letters.length >= 3) return letters.slice(0, 3);
  if (letters.length > 0) return letters;

  const initials = initialsOf(normalizedName, 1);
  return initials.length ? initials : 'GEN';
};

/** Saran kode 3 huruf saat admin menambah kejuruan baru. */
export const suggestKejuruanCode = (name: string) => {
  const normalizedName = String(name || '').trim().toLocaleLowerCase('id-ID');
  const named = shortCodeByName.find(item => item.match(normalizedName));
  if (named) return named.code;
  const initials = initialsOf(normalizedName, 3);
  return initials.length >= 2 ? initials : '';
};

export const canonicalizeKejuruanCatalog = (programs: Kejuruan[]): Kejuruan[] => {
  const isProgram = (program: Kejuruan, kind: 'SB' | 'ST' | 'WEB' | 'SC') => {
    const name = program.name.trim().toLocaleLowerCase('id-ID');
    const code = canonicalKejuruanCode(program.name, program.code).toUpperCase();
    if (kind === 'SB') return code === 'SBC' || name.includes('pemasangan sistem integrasi bangunan cerdas');
    if (kind === 'ST') return code === 'SIP' || name.includes('pembuatan sistem informasi pariwisata berbasis website');
    if (kind === 'WEB') return code === 'WEB' || name.includes('pengembangan web dengan node.js dan react');
    // Hanya sub-program legacy yang digabung; kejuruan baru (OPM, KVS, AIG) tetap sendiri.
    return program.category?.toLowerCase() === 'smart creative' || name === 'smart creative' ||
      name.includes('pengoperasian tools generative ai') ||
      name.includes('pembuatan konten visual untuk sosial media') ||
      name.includes('optimalisasi pemasaran melalui media sosial');
  };
  const choose = (kind: 'SB' | 'ST' | 'WEB' | 'SC') => {
    const matches = programs.filter(program => isProgram(program, kind));
    if (kind === 'SC') return matches.find(program => program.name.toLowerCase().includes('generative ai')) || matches[0];
    return matches[0];
  };
  // Kode 3 huruf buatan admin tidak boleh ditimpa kode legacy.
  const keepCode = (program: Kejuruan, fallback: string) =>
    isShortKejuruanCode(program.code) ? String(program.code).trim().toUpperCase() : fallback;

  const sb = choose('SB');
  const st = choose('ST');
  const web = choose('WEB');
  const smartCreative = choose('SC');
  const specialIds = new Set(
    [sb, st, web, smartCreative].filter(Boolean).map(program => String((program as Kejuruan).id))
  );

  return [
    ...(sb ? [{ ...sb, code: keepCode(sb, 'SBC') }] : []),
    ...(st ? [{ ...st, code: keepCode(st, 'SIP') }] : []),
    ...(web ? [{ ...web, code: keepCode(web, 'WEB') }] : []),
    ...(smartCreative ? [{
      ...smartCreative,
      name: 'Smart Creative',
      code: keepCode(smartCreative, 'SCR'),
      category: 'Smart Creative',
      description: 'Program gabungan Generative AI, konten visual, dan pemasaran media sosial.',
      mentorName: 'Mas Dzikri',
      subPrograms: [
        'Pengoperasian Tools Generative AI untuk Konten Digital dan Bisnis',
        'Pembuatan Konten Visual untuk Sosial Media',
        'Optimalisasi Pemasaran Melalui Media Sosial',
      ],
    }] : []),
    // Kejuruan tambahan buatan admin tetap tampil (mis. WEB, OPM, KVS, SBC, AIG).
    ...programs.filter(program => !specialIds.has(String(program.id))),
  ];
};

export const getKejuruanFilterOptions = (programs: Kejuruan[]): KejuruanFilterOption[] =>
  programs.flatMap(program => program.subPrograms?.length
    ? program.subPrograms.map(name => ({
        value: `subprogram:${program.id}:${encodeURIComponent(name)}`,
        programId: program.id,
        name,
        label: `${kejuruanShortCode(program.name, program.code)} - ${name}`,
      }))
    : [{ value: program.id, programId: program.id, name: program.name, label: `${kejuruanShortCode(program.name, program.code)} - ${program.name}` }]
  );

export const matchesKejuruanFilter = (
  value: string,
  programs: Kejuruan[],
  kejuruanId?: string,
  kejuruanName?: string,
) => {
  if (value === 'all') return true;
  if (value === 'smart-creative') {
    return programs.some(program => program.id === kejuruanId && program.category === 'Smart Creative') ||
      !!kejuruanName && getKejuruanFilterOptions(programs)
        .some(option => option.programId === programs.find(program => program.category === 'Smart Creative')?.id &&
          option.name.toLocaleLowerCase('id-ID') === kejuruanName.trim().toLocaleLowerCase('id-ID'));
  }
  const option = getKejuruanFilterOptions(programs).find(item => item.value === value);
  if (!option) return kejuruanId === value;
  if (value.startsWith('subprogram:') && kejuruanName) {
    return kejuruanName.trim().toLocaleLowerCase('id-ID') === option.name.toLocaleLowerCase('id-ID');
  }
  return kejuruanId === option.programId ||
    (!!kejuruanName && kejuruanName.trim().toLocaleLowerCase('id-ID') === option.name.toLocaleLowerCase('id-ID'));
};
