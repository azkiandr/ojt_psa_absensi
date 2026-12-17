import { User, AttendanceRecord, Kejuruan, WorkCalendarDay } from '../types';
import { INDONESIAN_MONTHS, getDatesForMonth, getDaysInMonth, isWeekend, mergeSpecialDaysWithNationalHolidays } from './dateUtils';
import { matchesKejuruanFilter, getKejuruanFilterOptions } from './kejuruanCodes';
import { addPdfHeaderLogo } from './pdfBranding';
 
interface ExportParams {
  year: number;
  month: number; // 1-12
  selectedKejuruanId: string; // 'all' or kejuruan ID
  kejuruanList: Kejuruan[];
  trainees: User[];
  records: AttendanceRecord[];
  specialDays?: WorkCalendarDay[];
  // Identitas & gambar untuk blok tanda tangan dokumen rekap.
  signerName?: string;
  signerRole?: string;
  signatureUrl?: string;
  stampUrl?: string;
  signedBy?: string;
  signedByName?: string;
  signedByRole?: string;
  signedAt?: string;
}

const enrollmentStatusLabel = (status: User['enrollmentStatus']): string => {
  switch (status) {
    case 'active':
      return 'Aktif';
    case 'graduated':
      return 'Selesai';
    case 'withdrawn':
      return 'Keluar';
    default:
      return 'Belum ditetapkan';
  }
};

export interface TraineeRecapSummary {
  trainee: User;
  dailyStatus: Record<number, string>; // day 1..31 -> 'H' | 'T' | 'I' | 'S' | 'A' | '-'
  hadir: number;
  terlambat: number;
  izin: number;
  sakit: number;
  alpha: number;
  totalWorkingDays: number;
  effectivePresent: number; // hadir + terlambat
  attendancePercentage: number;
}

export function computeMonthlyRecapData(params: ExportParams): {
  summaries: TraineeRecapSummary[];
  daysInMonth: number;
  workingDaysCount: number;
  monthName: string;
  kejuruanName: string;
} {
  const { year, month, selectedKejuruanId, kejuruanList, trainees, records } = params;
  const monthName = INDONESIAN_MONTHS[month - 1];
  const daysInMonth = getDaysInMonth(year, month);
  const dates = getDatesForMonth(year, month);
  const specialDayMap = new Map(mergeSpecialDaysWithNationalHolidays(params.specialDays).map(day => [day.date, day]));

  // Filter trainees by selected Kejuruan
  const filteredTrainees = trainees.filter(t =>
    matchesKejuruanFilter(selectedKejuruanId, kejuruanList, t.kejuruanId, t.kejuruanName)
  );

  // Calculate working days in the month (excluding weekends and special non-working days)
  let workingDaysCount = 0;
  dates.forEach(d => {
    if (!isWeekend(d) && !specialDayMap.has(d)) {
      workingDaysCount++;
    }
  });

  const selectedOption = getKejuruanFilterOptions(kejuruanList).find(option => option.value === selectedKejuruanId);
  const kejuruanObj = kejuruanList.find(k => k.id === (selectedOption?.programId || selectedKejuruanId));
  const kejuruanName =
    selectedKejuruanId === 'all'
      ? trainees.length === 1 && trainees[0].kejuruanName
        ? trainees[0].kejuruanName
        : 'Semua Kejuruan'
      : selectedOption?.name || kejuruanObj?.name || 'Kejuruan';

  // Index records by user + date once so the month loop stays O(n) instead of
  // scanning the whole attendance list for every trainee and every day.
  const recordByKey = new Map<string, AttendanceRecord>();
  records.forEach(record => {
    const key = `${record.userId}|${record.date}`;
    if (!recordByKey.has(key)) recordByKey.set(key, record);
  });

  // Compute stats per trainee
  const summaries: TraineeRecapSummary[] = filteredTrainees.map(trainee => {
    let hadir = 0;
    let terlambat = 0;
    let izin = 0;
    let sakit = 0;
    let alpha = 0;
    const dailyStatus: Record<number, string> = {};

    for (let day = 1; day <= daysInMonth; day++) {
      const dayStr = String(day).padStart(2, '0');
      const monthStr = String(month).padStart(2, '0');
      const dateStr = `${year}-${monthStr}-${dayStr}`;
      const isDayWeekend = isWeekend(dateStr);
      const specialDay = specialDayMap.get(dateStr);

      if (isDayWeekend) {
        dailyStatus[day] = 'L'; // Libur akhir pekan
        continue;
      }
      if (specialDay) {
        dailyStatus[day] = specialDay.type === 'cuti-bersama' ? 'CB' : specialDay.type === 'tanpa-kegiatan' ? 'TK' : 'L';
        continue;
      }

      // Find record for this trainee & date
      const record = recordByKey.get(`${trainee.id}|${dateStr}`);

      if (!record) {
        dailyStatus[day] = '-';
      } else {
        switch (record.status) {
          case 'hadir':
            hadir++;
            dailyStatus[day] = 'H';
            break;
          case 'terlambat':
            terlambat++;
            dailyStatus[day] = 'T';
            break;
          case 'izin':
            izin++;
            dailyStatus[day] = 'I';
            break;
          case 'sakit':
            sakit++;
            dailyStatus[day] = 'S';
            break;
          case 'alpha':
            alpha++;
            dailyStatus[day] = 'A';
            break;
          default:
            dailyStatus[day] = '-';
        }
      }
    }

    const effectivePresent = hadir + terlambat;
    const effectiveTotal = workingDaysCount > 0 ? workingDaysCount : 1;
    const attendancePercentage = Math.round((effectivePresent / effectiveTotal) * 100);

    return {
      trainee,
      dailyStatus,
      hadir,
      terlambat,
      izin,
      sakit,
      alpha,
      totalWorkingDays: workingDaysCount,
      effectivePresent,
      attendancePercentage
    };
  });

  return {
    summaries,
    daysInMonth,
    workingDaysCount,
    monthName,
    kejuruanName
  };
}

/**
 * Hash SHA-256 (hex). Falls back to FNV-1a when Web Crypto is unavailable.
 */
async function sha256Hex(text: string): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest))
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index++) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }
}

interface EmbeddedImage {
  base64: string;
  extension: 'png' | 'jpeg' | 'gif';
}

const dataUrlToBase64 = (dataUrl: string): string =>
  dataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

/**
 * Fetch an uploaded image (Cloudinary URL or data URL) and convert it into a
 * base64 payload that ExcelJS can embed. Returns null on any failure so the
 * report can still be exported without the image.
 */
async function loadRemoteImage(url?: string): Promise<EmbeddedImage | null> {
  if (!url) return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) return null;
    const isJpeg = blob.type.includes('jpeg') || blob.type.includes('jpg');
    const extension: EmbeddedImage['extension'] = blob.type.includes('gif') ? 'gif' : isJpeg ? 'jpeg' : 'png';
    // Perkecil ke ≤480px sebelum disematkan — TTD/cap hanya tampil ~120px di dokumen,
    // jadi file Cloudinary 800KB tidak perlu ikut membengkakkan Excel/PDF.
    try {
      const objectUrl = URL.createObjectURL(blob);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el); el.onerror = reject; el.src = objectUrl;
      });
      const maxDim = 480;
      const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
      if (w0 > maxDim || h0 > maxDim) {
        const scale = Math.min(1, maxDim / Math.max(w0, h0));
        const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
        const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(objectUrl);
          const dataUrl = canvas.toDataURL(isJpeg ? 'image/jpeg' : 'image/png', 0.85);
          return { base64: dataUrlToBase64(dataUrl), extension };
        }
      }
      URL.revokeObjectURL(objectUrl);
    } catch { /* lanjut pakai gambar asli */ }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return { base64: dataUrlToBase64(dataUrl), extension };
  } catch (error) {
    console.warn('Gambar tanda tangan/cap tidak dapat dimuat untuk laporan Excel:', error);
    return null;
  }
}

/** Data URL gambar (sudah diperkecil) untuk jsPDF. */
async function loadImageDataUrl(url?: string): Promise<string> {
  if (!url) return '';
  const embedded = await loadRemoteImage(url);
  if (!embedded) return '';
  return `data:image/${embedded.extension};base64,${embedded.base64}`;
}

const formatSignedAt = (value?: string) =>
  value ? new Date(`${String(value).slice(0, 10)}T00:00:00+07:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }) : '';

/**
 * Export to Excel format (.xlsx) with embedded signature, stamp, and a
 * verification QR code (document code + data hash).
 */
export async function exportToExcel(params: ExportParams): Promise<void> {
  const { Workbook } = await import('exceljs');
  const { toDataURL } = await import('qrcode');
  const { summaries, daysInMonth, monthName, kejuruanName } = computeMonthlyRecapData(params);
  const { year, month, signerName, signerRole, signatureUrl, stampUrl } = params;
  const isSingle = summaries.length === 1;
  const totalCols = 6 + daysInMonth + 6;
  const printDate = new Date();
  const printDateLabel = printDate.toLocaleDateString('id-ID', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // Kode dokumen + hash isi laporan untuk validasi lewat QR.
  const hashSource = [
    year,
    month,
    kejuruanName,
    summaries
      .map(s =>
        [
          s.trainee.nim,
          s.attendancePercentage,
          s.hadir,
          s.terlambat,
          s.izin,
          s.sakit,
          s.alpha,
        ].join(':')
      )
      .join('|'),
    params.signedBy || params.signedByName || signerName || '',
    params.signedAt || '',
  ].join('#');
  const dataHash = await sha256Hex(hashSource);
  const documentCode = `HDK-RKP-${year}${String(month).padStart(2, '0')}-${dataHash
    .slice(0, 10)
    .toUpperCase()}`;
  const qrPayload = [
    'HadirKu - Punya Skill Akademi',
    `Dokumen: ${documentCode}`,
    `Periode: ${monthName} ${year}`,
    `Kejuruan: ${kejuruanName}`,
    `Peserta: ${summaries.length}`,
    `SHA256: ${dataHash}`,
  ].join('\n');

  const [signatureImage, stampImage, qrDataUrl] = await Promise.all([
    loadRemoteImage(signatureUrl),
    loadRemoteImage(stampUrl),
    toDataURL(qrPayload, { margin: 1, width: 240, errorCorrectionLevel: 'M' }).catch(error => {
      console.warn('QR validasi tidak dapat dibuat:', error);
      return '';
    }),
  ]);

  const workbook = new Workbook();
  workbook.creator = 'HadirKu - Punya Skill Akademi';
  workbook.created = printDate;
  workbook.modified = printDate;

  const sheetName = `Rekap ${monthName.substring(0, 3)} ${year}`;
  const worksheet = workbook.addWorksheet(sheetName, {
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9, // A4
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
    views: [{ state: 'frozen', ySplit: 7 }],
  });

  const colWidths = [
    5, 15, 25, 24, 18, 22, // No s.d. Status Kepesertaan
    ...Array.from({ length: daysInMonth }, () => 5),
    10, 12, 9, 9, 10, 13, // H, T, I, S, A, %
  ];
  worksheet.columns = colWidths.map(width => ({ width }));

  const thinBorder = {
    top: { style: 'thin' as const, color: { argb: 'FFE2E8F0' } },
    left: { style: 'thin' as const, color: { argb: 'FFE2E8F0' } },
    bottom: { style: 'thin' as const, color: { argb: 'FFE2E8F0' } },
    right: { style: 'thin' as const, color: { argb: 'FFE2E8F0' } },
  };

  // ── Judul & informasi dokumen ──────────────────────────────────────────
  worksheet.mergeCells(1, 1, 1, totalCols);
  const titleCell = worksheet.getCell(1, 1);
  titleCell.value = isSingle
    ? `SLIP REKAPITULASI KEHADIRAN BULANAN - ${summaries[0].trainee.name.toUpperCase()}`
    : 'LAPORAN REKAPITULASI KEHADIRAN BULANAN PESERTA';
  titleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF123B59' } };
  worksheet.getRow(1).height = 28;

  worksheet.mergeCells(2, 1, 2, totalCols);
  const subtitleCell = worksheet.getCell(2, 1);
  subtitleCell.value =
    'PUNYA SKILL AKADEMI, BANDUNG  ·  SISTEM ABSENSI & REKAPITULASI PELATIHAN KEJURUAN';
  subtitleCell.font = { italic: true, size: 9, color: { argb: 'FF475569' } };
  subtitleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  worksheet.getRow(2).height = 18;

  worksheet.mergeCells(4, 1, 4, totalCols);
  const infoCell1 = worksheet.getCell(4, 1);
  infoCell1.value = isSingle
    ? `Periode: ${monthName} ${year}   |   Nama: ${summaries[0].trainee.name} (NIM: ${summaries[0].trainee.nim})   |   Kejuruan: ${summaries[0].trainee.kejuruanName || kejuruanName}`
    : `Periode: ${monthName} ${year}   |   Kejuruan: ${kejuruanName}   |   Total Peserta: ${summaries.length} Orang`;
  infoCell1.font = { bold: true, size: 10, color: { argb: 'FF1E293B' } };

  worksheet.mergeCells(5, 1, 5, totalCols);
  const infoCell2 = worksheet.getCell(5, 1);
  infoCell2.value = `Tanggal Cetak: ${printDateLabel}   |   Dokumen: ${documentCode}   |   Koordinator: Abdul Rozzak Junaidi`;
  infoCell2.font = { size: 9, color: { argb: 'FF475569' } };

  // ── Header tabel ───────────────────────────────────────────────────────
  const header = [
    'No',
    'NIM',
    'Nama Peserta',
    'Kejuruan',
    'Batch',
    'Status Kepesertaan',
    ...Array.from({ length: daysInMonth }, (_, i) => `Tgl ${i + 1}`),
    'Hadir (H)',
    'Terlambat (T)',
    'Izin (I)',
    'Sakit (S)',
    'Alpha (A)',
    '% Kehadiran',
  ];
  const headerRow = worksheet.getRow(7);
  header.forEach((label, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = label;
    cell.font = { bold: true, size: 8, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = thinBorder;
  });
  headerRow.height = 30;

  // ── Baris data ─────────────────────────────────────────────────────────
  const dataRows = summaries.map((s, idx) => [
    idx + 1,
    s.trainee.nim,
    s.trainee.name,
    s.trainee.kejuruanName || '-',
    s.trainee.batchName || 'Belum ditetapkan',
    enrollmentStatusLabel(s.trainee.enrollmentStatus),
    ...Array.from({ length: daysInMonth }, (_, i) => s.dailyStatus[i + 1] || '-'),
    s.hadir,
    s.terlambat,
    s.izin,
    s.sakit,
    s.alpha,
    `${s.attendancePercentage}%`,
  ]);

  dataRows.forEach((row, rowIndex) => {
    const excelRow = worksheet.getRow(8 + rowIndex);
    row.forEach((value, colIndex) => {
      const cell = excelRow.getCell(colIndex + 1);
      cell.value = value as string | number;
      cell.font = { size: 8.5, color: { argb: 'FF1E293B' } };
      cell.border = thinBorder;
      const isLeftAligned = colIndex === 2 || colIndex === 3 || colIndex === 4;
      cell.alignment = {
        horizontal: isLeftAligned ? 'left' : 'center',
        vertical: 'middle',
        wrapText: colIndex === 3,
      };
      if (rowIndex % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      }
    });
    excelRow.height = 18;
  });

  // ── Legenda ────────────────────────────────────────────────────────────
  let cursor = 8 + dataRows.length;
  cursor += 1;
  worksheet.mergeCells(cursor, 1, cursor, totalCols);
  const legendTitleCell = worksheet.getCell(cursor, 1);
  legendTitleCell.value = 'KETERANGAN KODE:';
  legendTitleCell.font = { bold: true, size: 8, color: { argb: 'FF123B59' } };

  cursor += 1;
  worksheet.mergeCells(cursor, 1, cursor, totalCols);
  const legendCell = worksheet.getCell(cursor, 1);
  legendCell.value =
    'H: Hadir Tepat Waktu    T: Terlambat    I: Izin    S: Sakit    A: Alpha / Tanpa Keterangan    L: Libur    CB: Cuti Bersama    TK: Tanpa Kegiatan';
  legendCell.font = { italic: true, size: 8, color: { argb: 'FF475569' } };
  legendCell.alignment = { wrapText: true };
  worksheet.getRow(cursor).height = 18;

  // ── Blok tanda tangan digital, cap, dan QR ─────────────────────────────
  cursor += 2;
  const signatureTopRow = cursor; // 1-based
  const signatureLabelRow = signatureTopRow;
  const signatureRoleRow = signatureTopRow + 1;
  const signatureNameRow = signatureTopRow + 4;
  const signatureNoteRow = signatureTopRow + 5;
  const leftCol = 2;
  const rightCol = Math.max(leftCol + 10, totalCols - 10);
  const nameSpan = 4;
  const qrCol = Math.max(rightCol + nameSpan + 1, totalCols - 4);

  worksheet.getRow(signatureLabelRow).height = 16;
  worksheet.getRow(signatureRoleRow).height = 16;
  worksheet.getRow(signatureNameRow - 2).height = 24;
  worksheet.getRow(signatureNameRow - 1).height = 24;
  worksheet.getRow(signatureNameRow).height = 18;
  worksheet.getRow(signatureNoteRow).height = 16;

  const setSignatureText = (row: number, col: number, value: string, bold = false) => {
    const cell = worksheet.getCell(row, col);
    cell.value = value;
    cell.font = { size: 9, bold, color: { argb: 'FF334155' } };
    cell.alignment = { horizontal: 'left', vertical: 'middle' };
  };

  setSignatureText(signatureLabelRow, leftCol, 'Dibuat oleh,');
  setSignatureText(signatureRoleRow, leftCol, signerRole || 'Administrator');
  setSignatureText(signatureLabelRow, rightCol, 'Disahkan oleh,');
  setSignatureText(signatureRoleRow, rightCol, 'Koordinator Program Pelatihan');

  const applySignatureLine = (row: number, startCol: number) => {
    worksheet.mergeCells(row, startCol, row, startCol + nameSpan - 1);
    for (let col = startCol; col < startCol + nameSpan; col++) {
      worksheet.getCell(row, col).border = {
        top: { style: 'thin', color: { argb: 'FF94A3B8' } },
      };
    }
  };
  applySignatureLine(signatureNameRow, leftCol);
  applySignatureLine(signatureNameRow, rightCol);

  const leftNameCell = worksheet.getCell(signatureNameRow, leftCol);
  leftNameCell.value = signerName || '( ........................................... )';
  leftNameCell.font = { bold: true, size: 9, color: { argb: 'FF123B59' } };
  leftNameCell.alignment = { horizontal: 'left', vertical: 'middle' };

  const rightNameCell = worksheet.getCell(signatureNameRow, rightCol);
  rightNameCell.value = 'Abdul Rozzak Junaidi';
  rightNameCell.font = { bold: true, size: 9, color: { argb: 'FF123B59' } };
  rightNameCell.alignment = { horizontal: 'left', vertical: 'middle' };

  const noteCell = worksheet.getCell(signatureNoteRow, rightCol);
  const signedMeta = [params.signedByName || signerName, params.signedByRole || signerRole, formatSignedAt(params.signedAt)].filter(Boolean).join(' · ');
  noteCell.value = `Hash: ${dataHash.slice(0, 32)}…${signedMeta ? `  |  Ditandatangani: ${signedMeta}` : ''}`;
  noteCell.font = { size: 7, color: { argb: 'FF94A3B8' } };

  if (signatureImage) {
    const imageId = workbook.addImage({
      base64: signatureImage.base64,
      extension: signatureImage.extension,
    });
    worksheet.addImage(imageId, {
      tl: { col: leftCol - 1 + 0.15, row: signatureRoleRow },
      ext: { width: 120, height: 52 },
      editAs: 'oneCell',
    });
  }

  if (stampImage) {
    const stampId = workbook.addImage({
      base64: stampImage.base64,
      extension: stampImage.extension,
    });
    worksheet.addImage(stampId, {
      tl: { col: leftCol - 1 + 1.15, row: signatureRoleRow + 0.15 },
      ext: { width: 64, height: 64 },
      editAs: 'oneCell',
    });
  }

  if (qrDataUrl) {
    const qrId = workbook.addImage({
      base64: dataUrlToBase64(qrDataUrl),
      extension: 'png',
    });
    worksheet.addImage(qrId, {
      tl: { col: qrCol - 1, row: signatureRoleRow },
      ext: { width: 64, height: 64 },
      editAs: 'oneCell',
    });
    const qrCaption = worksheet.getCell(signatureNoteRow, qrCol);
    qrCaption.value = 'Scan validasi';
    qrCaption.font = { size: 7, italic: true, color: { argb: 'FF64748B' } };
    qrCaption.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  }

  // Footer dokumen
  const footerRow = signatureNoteRow + 2;
  worksheet.mergeCells(footerRow, 1, footerRow, totalCols);
  const footerCell = worksheet.getCell(footerRow, 1);
  footerCell.value =
    'Dokumen ini dicetak otomatis melalui Aplikasi HadirKu - Sistem Absensi Terpadu. Keaslian dokumen dapat diverifikasi melalui kode dokumen dan QR di atas.';
  footerCell.font = { italic: true, size: 7.5, color: { argb: 'FF94A3B8' } };
  footerCell.alignment = { horizontal: 'center', vertical: 'middle' };

  const safeKejuruanName = kejuruanName.replace(/[^a-zA-Z0-9]/g, '_');
  const safeName = isSingle
    ? summaries[0].trainee.name.replace(/[^a-zA-Z0-9]/g, '_')
    : safeKejuruanName;
  const fileName = isSingle
    ? `Slip_Kehadiran_${safeName}_${monthName}_${year}.xlsx`
    : `Rekap_Kehadiran_${monthName}_${year}_${safeKejuruanName}.xlsx`;

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(downloadUrl);
}

/**
 * Export to PDF format (.pdf)
 */
export async function exportToPDF(params: ExportParams): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const { summaries, monthName, kejuruanName, workingDaysCount } = computeMonthlyRecapData(params);
  const { year } = params;
  const isSingle = summaries.length === 1;

  // Use landscape A4 for wider monthly attendance table
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  // Header Banner styling
  doc.setFillColor(13, 47, 71); // #0D2F47
  doc.rect(0, 0, 297, 18, 'F');
  await addPdfHeaderLogo(doc, 297);

  // Title
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('PUNYA SKILL AKADEMI - SISTEM ABSENSI & REKAPITULASI PELATIHAN KEJURUAN', 14, 11);

  // Subtitle / Info text
  doc.setTextColor(30, 41, 59);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(
    isSingle
      ? 'SLIP REKAPITULASI KEHADIRAN BULANAN (INDIVIDU)'
      : 'LAPORAN REKAPITULASI KEHADIRAN BULANAN',
    14,
    27
  );

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Periode Pelatihan : ${monthName} ${year}  |  Hari Kerja Efektif: ${workingDaysCount} Hari`, 14, 33);
  if (isSingle) {
    doc.text(`Nama Peserta      : ${summaries[0].trainee.name} (${summaries[0].trainee.nim})  |  Kejuruan: ${summaries[0].trainee.kejuruanName || kejuruanName}`, 14, 38);
    doc.text(`Tanggal Cetak     : ${new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`, 14, 43);
  } else {
    doc.text(`Kejuruan / Bidang : ${kejuruanName}  |  Total Peserta: ${summaries.length} Siswa`, 14, 38);
    doc.text(`Tanggal Cetak     : ${new Date().toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`, 14, 43);
  }

  // Table Data
  const tableHead = [
    ['No', 'NIM', 'Nama Peserta', 'Kejuruan', 'Batch', 'Status Kepesertaan', 'Hadir (H)', 'Telat (T)', 'Izin (I)', 'Sakit (S)', 'Alpha (A)', 'Tingkat Kehadiran', 'Predikat']
  ];

  const tableBody = summaries.map((s, idx) => {
    let predikat = 'Sangat Baik';
    if (s.attendancePercentage < 75) predikat = 'Perlu Perhatian';
    else if (s.attendancePercentage < 85) predikat = 'Cukup';
    else if (s.attendancePercentage < 95) predikat = 'Baik';

    return [
      idx + 1,
      s.trainee.nim,
      s.trainee.name,
      s.trainee.kejuruanName || '-',
      s.trainee.batchName || 'Belum ditetapkan',
      enrollmentStatusLabel(s.trainee.enrollmentStatus),
      s.hadir,
      s.terlambat,
      s.izin,
      s.sakit,
      s.alpha,
      `${s.attendancePercentage}%`,
      predikat
    ];
  });

  autoTable(doc, {
    startY: 48,
    head: tableHead,
    body: tableBody,
    theme: 'grid',
    headStyles: {
      fillColor: [37, 99, 235],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      halign: 'center'
    },
    bodyStyles: {
      fontSize: 8,
      cellPadding: 2
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      1: { halign: 'center', cellWidth: 20 },
      2: { halign: 'left', cellWidth: 36 },
      3: { halign: 'left', cellWidth: 34 },
      4: { halign: 'left', cellWidth: 19 },
      5: { halign: 'center', cellWidth: 24 },
      6: { halign: 'center', cellWidth: 12 },
      7: { halign: 'center', cellWidth: 12 },
      8: { halign: 'center', cellWidth: 12 },
      9: { halign: 'center', cellWidth: 12 },
      10: { halign: 'center', cellWidth: 12 },
      11: { halign: 'center', cellWidth: 22 },
      12: { halign: 'center', cellWidth: 22 }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  // Calculate final Y position for signature block
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const finalY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 12 : 150;
  
  // Signature Block — disamakan dengan Excel: kiri = penandatangan aktual
  // (TTD per user, fallback global sudah diterapkan pemanggil), kanan = koordinator.
  if (finalY < 175) {
    const { signerName, signerRole, signatureUrl, stampUrl, signedByName, signedByRole, signedAt } = params;
    const displaySignerName = signedByName || signerName || '';
    const displaySignerRole = signedByRole || signerRole || 'Administrator';
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.setFont('helvetica', 'normal');

    // Left Signature ("Dibuat oleh")
    doc.text('Dibuat oleh,', 30, finalY);
    doc.text(displaySignerRole, 30, finalY + 5);
    const [sigDataUrl, stampDataUrl] = await Promise.all([
      loadImageDataUrl(signatureUrl),
      loadImageDataUrl(stampUrl),
    ]);
    if (sigDataUrl) {
      try { doc.addImage(sigDataUrl, sigDataUrl.includes('image/jpeg') ? 'JPEG' : 'PNG', 32, finalY + 6, 28, 14, undefined, 'FAST'); } catch { /* abaikan */ }
    }
    if (stampDataUrl) {
      try { doc.addImage(stampDataUrl, stampDataUrl.includes('image/jpeg') ? 'JPEG' : 'PNG', 58, finalY + 8, 14, 14, undefined, 'FAST'); } catch { /* abaikan */ }
    }
    doc.line(30, finalY + 25, 80, finalY + 25);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(18, 59, 89);
    doc.text(displaySignerName || '( ........................................... )', 30, finalY + 29);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(51, 65, 85);
    const signedAtLabel = formatSignedAt(signedAt);
    if (signedAtLabel) {
      doc.setFontSize(7); doc.setTextColor(148, 163, 184);
      doc.text(`Ditandatangani ${signedAtLabel}`, 30, finalY + 34);
      doc.setFontSize(8.5); doc.setTextColor(51, 65, 85);
    }

    // Right Signature ("Disahkan oleh") — koordinator program
    doc.text('Disahkan oleh,', 210, finalY);
    doc.text('Koordinator Program Pelatihan', 210, finalY + 5);
    doc.line(210, finalY + 25, 265, finalY + 25);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(18, 59, 89);
    doc.text('Abdul Rozzak Junaidi', 210, finalY + 29);
    doc.setFont('helvetica', 'normal');
  }

  // Footer notes & page number
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text('Dokumen ini dicetak otomatis melalui Aplikasi HadirKu - Sistem Absensi Terpadu.', 14, 205);
    doc.text(`Halaman ${i} dari ${pageCount}`, 265, 205);
  }

  const safeKejuruanName = kejuruanName.replace(/[^a-zA-Z0-9]/g, '_');
  const safeName = isSingle
    ? summaries[0].trainee.name.replace(/[^a-zA-Z0-9]/g, '_')
    : safeKejuruanName;
  const fileName = isSingle
    ? `Slip_Kehadiran_${safeName}_${monthName}_${year}.pdf`
    : `Rekap_Kehadiran_${monthName}_${year}_${safeKejuruanName}.pdf`;
  doc.save(fileName);
}
