import { ActivitySchedule, ScheduleAudience, ScheduleCategory } from '../types';
import { formatIndonesianDate, INDONESIAN_MONTHS } from './dateUtils';
import { addPdfHeaderLogo } from './pdfBranding';

export interface ScheduleExportParams {
  year: number;
  month: number; // 1-12
  schedules: ActivitySchedule[];
  scopeLabel: string;
  exportedByName?: string;
  exportedByRole?: string;
}

const CATEGORY_LABEL: Record<ScheduleCategory, string> = {
  pelatihan: 'Pelatihan',
  kegiatan: 'Kegiatan',
  evaluasi: 'Evaluasi',
  libur: 'Libur',
  lainnya: 'Lainnya',
};

const categoryLabel = (category: ScheduleCategory) => CATEGORY_LABEL[category] || 'Kegiatan';

const AUDIENCE_LABEL: Record<ScheduleAudience, string> = {
  peserta: 'Peserta',
  mentor: 'Mentor',
  semua: 'Peserta & Mentor',
};

const targetAudienceLabel = (audience: ScheduleAudience | undefined) =>
  AUDIENCE_LABEL[audience || 'peserta'] || 'Peserta';

const timeRange = (schedule: ActivitySchedule) =>
  `${schedule.startTime}${schedule.endTime ? ` - ${schedule.endTime}` : ''} WIB`;

const audienceLabel = (schedule: ActivitySchedule) =>
  schedule.kejuruanName || 'Semua peserta';

const printedAtLabel = () =>
  new Date().toLocaleDateString('id-ID', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

const safeFilePart = (value: string) => value.replace(/[^a-zA-Z0-9]/g, '_');

const exportFileName = (params: ScheduleExportParams, extension: 'xlsx' | 'pdf') => {
  const monthName = INDONESIAN_MONTHS[params.month - 1] || `Bulan_${params.month}`;
  return `Jadwal_Kegiatan_${safeFilePart(monthName)}_${params.year}.${extension}`;
};

export async function exportSchedulesToExcel(params: ScheduleExportParams): Promise<void> {
  const { Workbook } = await import('exceljs');
  const { schedules, year, month, scopeLabel, exportedByName, exportedByRole } = params;
  const monthName = INDONESIAN_MONTHS[month - 1] || `Bulan ${month}`;
  const workbook = new Workbook();
  const createdAt = new Date();

  workbook.creator = 'HadirKu - Punya Skill Akademi';
  workbook.created = createdAt;
  workbook.modified = createdAt;

  const worksheet = workbook.addWorksheet(`Jadwal ${monthName.substring(0, 3)} ${year}`, {
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9, // A4
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
    views: [{ state: 'frozen', ySplit: 6 }],
  });

  const totalCols = 12;
  worksheet.columns = [
    { width: 6 },   // No
    { width: 18 },  // Hari
    { width: 16 },  // Tanggal
    { width: 14 },  // Waktu
    { width: 40 },  // Kegiatan
    { width: 14 },  // Kategori
    { width: 16 },  // Ditujukan untuk
    { width: 28 },  // Lokasi
    { width: 26 },  // Kejuruan / Peserta
    { width: 34 },  // Deskripsi
    { width: 24 },  // Dibuat oleh
    { width: 14 },  // Kode
  ];

  const thinBorder = {
    top: { style: 'thin' as const, color: { argb: 'FFE2E8F0' } },
    left: { style: 'thin' as const, color: { argb: 'FFE2E8F0' } },
    bottom: { style: 'thin' as const, color: { argb: 'FFE2E8F0' } },
    right: { style: 'thin' as const, color: { argb: 'FFE2E8F0' } },
  };

  worksheet.mergeCells(1, 1, 1, totalCols);
  const titleCell = worksheet.getCell(1, 1);
  titleCell.value = 'JADWAL KEGIATAN PESERTA';
  titleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF123B59' } };
  worksheet.getRow(1).height = 28;

  worksheet.mergeCells(2, 1, 2, totalCols);
  const subtitleCell = worksheet.getCell(2, 1);
  subtitleCell.value = 'PUNYA SKILL AKADEMI, BANDUNG  ·  SISTEM ABSENSI & JADWAL PELATIHAN KEJURUAN';
  subtitleCell.font = { italic: true, size: 9, color: { argb: 'FF475569' } };
  subtitleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  worksheet.getRow(2).height = 18;

  worksheet.mergeCells(4, 1, 4, totalCols);
  const infoCell = worksheet.getCell(4, 1);
  infoCell.value = `Periode: ${monthName} ${year}   |   Cakupan: ${scopeLabel}   |   Total Agenda: ${schedules.length}`;
  infoCell.font = { bold: true, size: 10, color: { argb: 'FF1E293B' } };

  worksheet.mergeCells(5, 1, 5, totalCols);
  const printInfoCell = worksheet.getCell(5, 1);
  printInfoCell.value = [
    `Tanggal Cetak: ${printedAtLabel()}`,
    exportedByName ? `Diekspor oleh: ${exportedByName}${exportedByRole ? ` (${exportedByRole})` : ''}` : '',
    'Sumber: Aplikasi HadirKu',
  ].filter(Boolean).join('   |   ');
  printInfoCell.font = { size: 9, color: { argb: 'FF475569' } };

  const header = [
    'No',
    'Hari',
    'Tanggal',
    'Waktu',
    'Kegiatan',
    'Kategori',
    'Ditujukan Untuk',
    'Lokasi',
    'Kejuruan / Peserta',
    'Deskripsi',
    'Dibuat Oleh',
    'Kode Agenda',
  ];
  const headerRow = worksheet.getRow(6);
  header.forEach((label, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = label;
    cell.font = { bold: true, size: 8.5, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = thinBorder;
  });
  headerRow.height = 30;

  schedules.forEach((schedule, index) => {
    const excelRow = worksheet.getRow(7 + index);
    const values = [
      index + 1,
      formatIndonesianDate(schedule.date).split(',')[0] || '-',
      formatIndonesianDate(schedule.date),
      timeRange(schedule),
      schedule.title,
      categoryLabel(schedule.category),
      targetAudienceLabel(schedule.audience),
      schedule.location || '-',
      audienceLabel(schedule),
      schedule.description || '-',
      schedule.createdByName || '-',
      schedule.id,
    ];

    values.forEach((value, colIndex) => {
      const cell = excelRow.getCell(colIndex + 1);
      cell.value = value as string | number;
      cell.font = { size: 8.5, color: { argb: 'FF1E293B' } };
      cell.border = thinBorder;
      cell.alignment = {
        horizontal: colIndex === 0 || colIndex === 3 || colIndex === 5 || colIndex === 6 ? 'center' : 'left',
        vertical: 'middle',
        wrapText: colIndex === 4 || colIndex === 7 || colIndex === 9 || colIndex === 10,
      };
      if (index % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      }
    });
    excelRow.height = 30;
  });

  const footerRow = 8 + schedules.length;
  worksheet.mergeCells(footerRow, 1, footerRow, totalCols);
  const footerCell = worksheet.getCell(footerRow, 1);
  footerCell.value = 'Dokumen ini dicetak otomatis melalui Aplikasi HadirKu - Sistem Absensi Terpadu.';
  footerCell.font = { italic: true, size: 8, color: { argb: 'FF94A3B8' } };
  footerCell.alignment = { horizontal: 'center', vertical: 'middle' };

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = exportFileName(params, 'xlsx');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(downloadUrl);
}

export async function exportSchedulesToPDF(params: ScheduleExportParams): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const { schedules, year, month, scopeLabel, exportedByName, exportedByRole } = params;
  const monthName = INDONESIAN_MONTHS[month - 1] || `Bulan ${month}`;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(13, 47, 71);
  doc.rect(0, 0, pageWidth, 18, 'F');
  await addPdfHeaderLogo(doc, pageWidth);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('PUNYA SKILL AKADEMI - JADWAL KEGIATAN PESERTA', 14, 11);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(`JADWAL KEGIATAN - ${monthName.toUpperCase()} ${year}`, 14, 27);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Cakupan : ${scopeLabel}  |  Total Agenda: ${schedules.length}`, 14, 34);
  doc.text(
    [
      `Tanggal Cetak: ${printedAtLabel()}`,
      exportedByName ? `Diekspor oleh: ${exportedByName}${exportedByRole ? ` (${exportedByRole})` : ''}` : '',
    ].filter(Boolean).join('  |  '),
    14,
    40
  );

  const tableHead = [[
    'No',
    'Hari / Tanggal',
    'Waktu',
    'Kegiatan',
    'Kategori',
    'Ditujukan',
    'Lokasi',
    'Kejuruan / Peserta',
    'Deskripsi',
  ]];

  const tableBody = schedules.map((schedule, index) => [
    index + 1,
    formatIndonesianDate(schedule.date),
    timeRange(schedule),
    schedule.title,
    categoryLabel(schedule.category),
    targetAudienceLabel(schedule.audience),
    schedule.location || '-',
    audienceLabel(schedule),
    schedule.description || '-',
  ]);

  autoTable(doc, {
    startY: 46,
    head: tableHead,
    body: tableBody,
    theme: 'grid',
    headStyles: {
      fillColor: [37, 99, 235],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
      halign: 'center',
    },
    bodyStyles: {
      fontSize: 7.5,
      cellPadding: 2,
      overflow: 'linebreak',
      valign: 'top',
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      1: { halign: 'left', cellWidth: 30 },
      2: { halign: 'center', cellWidth: 20 },
      3: { halign: 'left', cellWidth: 50 },
      4: { halign: 'center', cellWidth: 18 },
      5: { halign: 'center', cellWidth: 24 },
      6: { halign: 'left', cellWidth: 32 },
      7: { halign: 'left', cellWidth: 28 },
      8: { halign: 'left', cellWidth: 40 },
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text('Dokumen ini dicetak otomatis melalui Aplikasi HadirKu - Sistem Absensi Terpadu.', 14, 205);
    doc.text(`Halaman ${page} dari ${pageCount}`, 265, 205);
  }

  doc.save(exportFileName(params, 'pdf'));
}
