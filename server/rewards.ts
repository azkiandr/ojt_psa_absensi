import { randomBytes, randomUUID } from 'node:crypto';
import { Router, Response } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { authenticateToken, AuthenticatedRequest } from './auth.js';
import { getPool } from './db.js';
import {
  ABSENT_PENALTY_START_DATE,
  computeAbsentPenalty,
  normalizeAbsentPointPenaltyPerDay,
  todayWib,
} from './latePenalty.js';
import { kejuruanShortCode } from './kejuruanCodes.js';
import { recalcAbsenNumbers } from './absenNumber.js';
import { sendPushToUser } from './push.js';
import { createInboxNotification } from './notifications.js';
import { compressImageBuffer } from './imageCompression.js';

export const rewardsRouter = Router();

const isValidImageUrl = (value: string) => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

const formatDate = (value: any) => value instanceof Date
  ? value.toISOString()
  : value ? String(value).replace(' ', 'T') : undefined;

const mapReward = (row: any) => ({
  id: String(row.id),
  title: String(row.title),
  description: String(row.description || ''),
  pointsCost: Number(row.points_cost),
  stock: Number(row.stock),
  imageUrl: row.image_url || '',
  imagePublicId: row.image_public_id || '',
  category: String(row.category),
  isActive: Number(row.is_active) === 1,
  createdAt: formatDate(row.created_at),
  updatedAt: formatDate(row.updated_at),
});

const mapRedemption = (row: any) => ({
  id: String(row.id),
  rewardId: String(row.reward_id),
  rewardTitle: String(row.reward_title),
  traineeId: String(row.trainee_id),
  traineeName: String(row.trainee_name),
  pointsSpent: Number(row.points_spent),
  status: String(row.status),
  pickupCode: String(row.pickup_code),
  redeemedAt: formatDate(row.redeemed_at),
  completedAt: formatDate(row.completed_at),
  updatedBy: row.updated_by || undefined,
  updatedAt: formatDate(row.updated_at),
  notes: row.notes || '',
});

const CERTIFICATE_MAX_BYTES = 2.5 * 1024 * 1024;
const CERTIFICATE_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};
const CERTIFICATE_FILE_PREFIX = '/api/rewards/certificates/';
const CERTIFICATE_LEMBAGA_CODE = 'PSA';
const ROMAN_MONTHS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const CERTIFICATE_TYPE_BY_ROLE: Record<string, string> = {
  trainee: 'OJT',
  mentor: 'MTR',
  admin: 'INS',
};

interface CertificateRecipient {
  id: string;
  name: string;
  nim: string;
  role: string;
  batchCode: string;
  noAbsen: string;
  shortCode: string;
}

const loadCertificateRecipient = async (userId: string): Promise<CertificateRecipient | null> => {
  // TiDB belum mendukung subquery pada kondisi ON, jadi enrollment terbaru
  // dipilih lewat derived table + ROW_NUMBER (didukung TiDB/MySQL 8).
  const [rows] = await getPool().query<any[]>(
    `SELECT u.id, u.name, u.nim, u.role, u.no_absen,
            COALESCE(be.kejuruan_name, u.kejuruan_name, k.name) AS kejuruan_name,
            k.code AS kejuruan_code,
            b.code AS batch_code
     FROM users u
     LEFT JOIN (
       SELECT user_id, batch_id, kejuruan_id, kejuruan_name,
              ROW_NUMBER() OVER (
                PARTITION BY user_id
                ORDER BY start_date DESC, created_at DESC, id DESC
              ) AS rn
       FROM batch_enrollments
     ) be ON be.user_id = u.id AND be.rn = 1
     LEFT JOIN batches b ON b.id = be.batch_id
     LEFT JOIN kejuruan k ON k.id = COALESCE(be.kejuruan_id, u.kejuruan_id)
     WHERE u.id = ? LIMIT 1`,
    [userId]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name || ''),
    nim: String(row.nim || ''),
    role: String(row.role || 'trainee'),
    batchCode: String(row.batch_code || '').trim().toUpperCase(),
    noAbsen: String(row.no_absen || '').trim(),
    shortCode: kejuruanShortCode(String(row.kejuruan_name || ''), String(row.kejuruan_code || '')),
  };
};

/**
 * Format nomor sertifikat: {batch}-{noAbsen}/{OJT|MTR|INS}/{kodeJurusan}/PSA/{ROMAWI}/{Tahun}
 * Contoh: B03-007/OJT/WEB/PSA/XII/2026
 */
const formatCertificateNumber = (recipient: CertificateRecipient, issuedDate: string) => {
  const [yearText, monthText] = issuedDate.split('-');
  const monthIndex = Number(monthText) - 1;
  const romanMonth = ROMAN_MONTHS[monthIndex] || monthText;
  const batchCode = recipient.batchCode || 'B00';
  const noAbsen = recipient.noAbsen || '000';
  const certificateType = CERTIFICATE_TYPE_BY_ROLE[recipient.role] || 'OJT';
  return `${batchCode}-${noAbsen}/${certificateType}/${recipient.shortCode}/${CERTIFICATE_LEMBAGA_CODE}/${romanMonth}/${yearText}`;
};

/** Membuat nomor sertifikat yang belum dipakai untuk penerima tersebut. */
export const generateCertificateNumber = async (issuedDate: string, userId: string) => {
  let recipient = await loadCertificateRecipient(userId);
  if (!recipient) throw new Error('Penerima sertifikat tidak ditemukan.');
  if (!recipient.noAbsen) {
    await recalcAbsenNumbers();
    recipient = await loadCertificateRecipient(userId);
    if (!recipient) throw new Error('Penerima sertifikat tidak ditemukan.');
  }
  const base = formatCertificateNumber(recipient, issuedDate);
  for (let attempt = 1; attempt <= 100; attempt++) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`;
    const [rows] = await getPool().query<any[]>(
      'SELECT id FROM internship_certificates WHERE certificate_number = ? LIMIT 1',
      [candidate]
    );
    if (!rows.length) return candidate;
  }
  return base;
};

const mapCertificate = (row: any) => {
  const availableFrom = row.available_from
    ? (row.available_from instanceof Date
      ? row.available_from.toISOString().slice(0, 10)
      : String(row.available_from).slice(0, 10))
    : '';
  return {
    id: String(row.id),
    traineeId: String(row.trainee_id),
    traineeName: String(row.trainee_name),
    traineeNim: String(row.trainee_nim || ''),
    title: String(row.title),
    description: String(row.description || ''),
    certificateNumber: String(row.certificate_number || ''),
    portfolioUrl: String(row.portfolio_url || ''),
    source: String(row.source || 'manual'),
    status: String(row.status || 'issued'),
    cancelledAt: row.cancelled_at ? formatDate(row.cancelled_at) : undefined,
    missionId: row.mission_id ? String(row.mission_id) : undefined,
    submissionId: row.submission_id ? String(row.submission_id) : undefined,
    batchId: row.batch_id ? String(row.batch_id) : undefined,
    availableFrom: availableFrom || undefined,
    isAvailable: !availableFrom || availableFrom <= todayWib(),
    issuedDate: row.issued_date instanceof Date
      ? row.issued_date.toISOString().slice(0, 10)
      : String(row.issued_date || '').slice(0, 10),
    fileName: String(row.file_name || ''),
    mimeType: String(row.mime_type || ''),
    fileSize: Number(row.file_size || 0),
    fileUrl: `${CERTIFICATE_FILE_PREFIX}${row.id}/file`,
    issuedBy: String(row.issued_by || ''),
    issuedByName: String(row.issued_by_name || ''),
    createdAt: formatDate(row.created_at),
  };
};

async function getSpendableBalance(connection: PoolConnection, traineeId: string) {
  const [userRows] = await connection.query<any[]>(
    `SELECT id, joined_date, attendance_start_date FROM users
     WHERE id = ? AND role = 'trainee' AND status = 'active'
     LIMIT 1`,
    [traineeId]
  );
  const user = userRows[0];
  if (!user) return null;

  const [earnedRows] = await connection.query<any[]>(
    `SELECT COALESCE(SUM(points_delta), 0) AS points
     FROM point_ledger
     WHERE trainee_id = ?`,
    [traineeId]
  );
  const [lateRows] = await connection.query<any[]>(
    `SELECT COALESCE(SUM(late_penalty_points), 0) AS points
     FROM attendance_records
     WHERE user_id = ? AND late_penalty_points > 0
       AND check_out_time IS NOT NULL
       AND (verification_status <> 'verified' OR verified_by LIKE 'Sistem%')`,
    [traineeId]
  );
  const [settingsRows] = await connection.query<any[]>(
    'SELECT work_days, absent_point_penalty_per_day, special_days FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
  );
  const setting = settingsRows[0];
  let workDays = [1, 2, 3, 4, 5];
  try {
    const parsed = typeof setting?.work_days === 'string' ? JSON.parse(setting.work_days) : setting?.work_days;
    if (Array.isArray(parsed)) {
      const validDays = parsed.map(Number).filter((day: number) => Number.isInteger(day) && day >= 0 && day <= 6);
      if (validDays.length) workDays = validDays;
    }
  } catch (error) {
    throw new Error(`Pengaturan hari kerja tidak valid: ${error instanceof Error ? error.message : String(error)}`);
  }
  let specialDayDates: string[] = [];
  try {
    const parsedSpecialDays = typeof setting?.special_days === 'string' ? JSON.parse(setting.special_days) : setting?.special_days;
    if (Array.isArray(parsedSpecialDays)) {
      specialDayDates = parsedSpecialDays
        .map((day: any) => String(day?.date || '').slice(0, 10))
        .filter((date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date));
    }
  } catch {
    specialDayDates = [];
  }

  const today = todayWib();
  const [attendanceRows] = await connection.query<any[]>(
    `SELECT attendance_date FROM attendance_records
     WHERE user_id = ? AND check_in_time IS NOT NULL AND attendance_date >= ? AND attendance_date <= ?`,
    [traineeId, ABSENT_PENALTY_START_DATE, today]
  );
  const [leaveRows] = await connection.query<any[]>(
    `SELECT start_date, end_date FROM leave_requests
     WHERE user_id = ? AND status = 'approved' AND end_date >= ? AND start_date <= ?`,
    [traineeId, ABSENT_PENALTY_START_DATE, today]
  );
  const exemptDates = new Set<string>();
  const asDate = (value: any) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  for (const row of attendanceRows) exemptDates.add(asDate(row.attendance_date));
  for (const row of leaveRows) {
    const start = asDate(row.start_date);
    const end = asDate(row.end_date);
    let timestamp = Math.max(Date.parse(`${start}T00:00:00Z`), Date.parse(`${ABSENT_PENALTY_START_DATE}T00:00:00Z`));
    const endTimestamp = Math.min(Date.parse(`${end}T00:00:00Z`), Date.parse(`${today}T00:00:00Z`));
    for (let guard = 0; timestamp <= endTimestamp && guard < 400; guard++, timestamp += 86_400_000) {
      exemptDates.add(new Date(timestamp).toISOString().slice(0, 10));
    }
  }
  const absent = computeAbsentPenalty({
    workDays,
    absentPointPenaltyPerDay: normalizeAbsentPointPenaltyPerDay(setting?.absent_point_penalty_per_day),
    today,
    joinedDate: user.joined_date ? asDate(user.joined_date) : null,
    attendanceStartDate: user.attendance_start_date ? asDate(user.attendance_start_date) : null,
    attendedOrLeaveDates: exemptDates,
    specialDayDates,
  });

  const [spentRows] = await connection.query<any[]>(
    `SELECT COALESCE(SUM(points_spent), 0) AS points
     FROM reward_redemptions
     WHERE trainee_id = ? AND status <> 'cancelled'`,
    [traineeId]
  );
  const earnedPoints = Number(earnedRows[0]?.points || 0);
  const latePenaltyPoints = Number(lateRows[0]?.points || 0);
  const absentPenaltyPoints = absent.absentPenaltyPoints;
  const pointsSpent = Number(spentRows[0]?.points || 0);
  const netBalance = earnedPoints - latePenaltyPoints - absentPenaltyPoints - pointsSpent;
  return {
    earnedPoints,
    latePenaltyPoints,
    absentPenaltyPoints,
    absentDays: absent.absentDays,
    pointsSpent,
    netBalance,
    availablePoints: Math.max(0, netBalance),
  };
}

rewardsRouter.use(authenticateToken);

rewardsRouter.get('/items', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const includeInactive = req.user?.role !== 'trainee';
    const [rows] = await getPool().query<any[]>(
      `SELECT * FROM reward_items ${includeInactive ? '' : 'WHERE is_active = 1'} ORDER BY created_at DESC`
    );
    return res.json({ success: true, items: rows.map(mapReward) });
  } catch (error) {
    console.error('[Rewards] Gagal memuat katalog:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat katalog hadiah.' });
  }
});

rewardsRouter.get('/balance', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'trainee') {
    return res.status(403).json({ success: false, message: 'Saldo penukaran hanya tersedia untuk peserta.' });
  }
  let connection: PoolConnection | undefined;
  try {
    connection = await getPool().getConnection();
    const balance = await getSpendableBalance(connection, req.user.id);
    if (!balance) return res.status(403).json({ success: false, message: 'Hanya peserta aktif yang dapat menukar hadiah.' });
    return res.json({ success: true, balance });
  } catch (error) {
    console.error('[Rewards] Gagal menghitung saldo:', error);
    return res.status(500).json({ success: false, message: 'Gagal menghitung saldo poin.' });
  } finally {
    connection?.release();
  }
});

rewardsRouter.get('/redemptions', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const isTrainee = req.user?.role === 'trainee';
    const [rows] = await getPool().query<any[]>(
      `SELECT * FROM reward_redemptions
       ${isTrainee ? 'WHERE trainee_id = ?' : ''}
       ORDER BY redeemed_at DESC LIMIT 500`,
      isTrainee ? [req.user!.id] : []
    );
    return res.json({ success: true, redemptions: rows.map(mapRedemption) });
  } catch (error) {
    console.error('[Rewards] Gagal memuat riwayat:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat riwayat penukaran.' });
  }
});

rewardsRouter.get('/certificates', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const isTrainee = req.user?.role === 'trainee';
    const clauses: string[] = [];
    const params: any[] = [];
    if (isTrainee) {
      clauses.push('c.trainee_id = ?');
      params.push(req.user!.id);
      clauses.push('(c.available_from IS NULL OR c.available_from <= ?)');
      params.push(todayWib());
      clauses.push("COALESCE(c.status, 'issued') <> 'revoked'");
    } else {
      const traineeId = String(req.query.traineeId || '').trim();
      const batchId = String(req.query.batchId || '').trim();
      const kejuruanId = String(req.query.kejuruanId || '').trim();
      const role = String(req.query.role || '').trim();
      if (traineeId) { clauses.push('c.trainee_id = ?'); params.push(traineeId); }
      if (batchId) { clauses.push('c.batch_id = ?'); params.push(batchId); }
      if (kejuruanId) { clauses.push('u.kejuruan_id = ?'); params.push(kejuruanId); }
      if (role && ['trainee', 'mentor', 'admin'].includes(role)) { clauses.push('u.role = ?'); params.push(role); }
    }
    const [rows] = await getPool().query<any[]>(
      `SELECT c.id, c.trainee_id, c.trainee_name, c.trainee_nim, c.title, c.description,
              c.certificate_number, c.portfolio_url, c.source, c.status, c.cancelled_at, c.mission_id, c.submission_id,
              c.batch_id, c.available_from, c.issued_date, c.file_name, c.mime_type, c.file_size,
              c.issued_by, c.issued_by_name, c.created_at
       FROM internship_certificates c
       LEFT JOIN users u ON u.id = c.trainee_id
       ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
       ORDER BY c.issued_date DESC, c.created_at DESC LIMIT 500`,
      params
    );
    return res.json({ success: true, certificates: rows.map(mapCertificate) });
  } catch (error) {
    console.error('[Rewards] Gagal memuat sertifikat:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat sertifikat.' });
  }
});

rewardsRouter.get('/certificates/next-number', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat membaca nomor sertifikat.' });
  }
  const issuedDate = String(req.query.issuedDate || '').trim();
  const userId = String(req.query.userId || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issuedDate) || Number.isNaN(Date.parse(`${issuedDate}T00:00:00Z`))) {
    return res.status(400).json({ success: false, message: 'Tanggal terbit tidak valid.' });
  }
  if (!userId) {
    return res.status(400).json({ success: false, message: 'Penerima sertifikat belum dipilih.' });
  }
  try {
    return res.json({ success: true, certificateNumber: await generateCertificateNumber(issuedDate, userId) });
  } catch (error: any) {
    if (error?.message === 'Penerima sertifikat tidak ditemukan.') {
      return res.status(404).json({ success: false, message: error.message });
    }
    console.error('[Rewards] Gagal membuat nomor sertifikat:', error);
    return res.status(500).json({ success: false, message: 'Gagal membuat nomor sertifikat.' });
  }
});

rewardsRouter.get('/certificates/:id/file', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const [rows] = await getPool().query<any[]>(
      'SELECT trainee_id, file_name, mime_type, file_data, available_from, status FROM internship_certificates WHERE id = ? LIMIT 1',
      [req.params.id]
    );
    const row = rows[0];
    if (!row) {
      return res.status(404).json({ success: false, message: 'Sertifikat tidak ditemukan.' });
    }
    if (String(row.status || 'issued') === 'revoked') {
      return res.status(404).json({ success: false, message: 'Penerbitan sertifikat ini telah dibatalkan.' });
    }
    if (req.user?.role === 'trainee' && String(row.trainee_id) !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Anda tidak memiliki akses ke sertifikat ini.' });
    }
    if (req.user?.role === 'trainee' && row.available_from) {
      const availableFrom = row.available_from instanceof Date
        ? row.available_from.toISOString().slice(0, 10)
        : String(row.available_from).slice(0, 10);
      if (availableFrom > todayWib()) {
        return res.status(403).json({
          success: false,
          message: `Sertifikat ini baru dapat diunduh mulai ${availableFrom}.`,
        });
      }
    }
    const fileBuffer = Buffer.isBuffer(row.file_data) ? row.file_data : Buffer.from(row.file_data || '');
    res.setHeader('Content-Type', String(row.mime_type || 'application/octet-stream'));
    res.setHeader('Content-Length', String(fileBuffer.length));
    // Penting: header Content-Disposition membuat Chromium menganggap respons ini
    // sebagai unduhan sehingga isi berkas dibuang (fetch menerima 204 kosong).
    // Jadi header hanya dikirim saat memang diminta unduh eksplisit.
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(String(row.file_name || 'sertifikat'))}`);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.send(fileBuffer);
  } catch (error) {
    console.error('[Rewards] Gagal memuat berkas sertifikat:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat berkas sertifikat.' });
  }
});

rewardsRouter.post('/certificates', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat menerbitkan sertifikat.' });
  }
  const traineeId = String(req.body?.traineeId || '').trim();
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  const certificateNumber = String(req.body?.certificateNumber || '').trim();
  const portfolioUrl = String(req.body?.portfolioUrl || '').trim();
  const issuedDate = String(req.body?.issuedDate || '').trim();
  const availableFrom = String(req.body?.availableFrom || '').trim();
  const mimeType = String(req.body?.mimeType || '').trim().toLowerCase();
  const fileName = String(req.body?.fileName || '').trim();
  const dataBase64 = String(req.body?.dataBase64 || '').trim();

  const extension = CERTIFICATE_MIME_EXT[mimeType];
  if (!extension) {
    return res.status(400).json({ success: false, message: 'Berkas sertifikat harus JPG, PNG, WEBP, atau PDF.' });
  }
  if (!traineeId || !title || title.length > 150 || description.length > 5_000 ||
      certificateNumber.length > 100 || portfolioUrl.length > 2048 || !isValidImageUrl(portfolioUrl) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(issuedDate) ||
      (availableFrom && !/^\d{4}-\d{2}-\d{2}$/.test(availableFrom)) ||
      Number.isNaN(Date.parse(`${issuedDate}T00:00:00Z`))) {
    return res.status(400).json({ success: false, message: 'Data sertifikat tidak valid.' });
  }
  if (!dataBase64) {
    return res.status(400).json({ success: false, message: 'Berkas sertifikat tidak ditemukan.' });
  }
  const base64Body = dataBase64.includes(',') ? dataBase64.slice(dataBase64.indexOf(',') + 1) : dataBase64;
  const fileBuffer = Buffer.from(base64Body, 'base64');
  if (!fileBuffer.length) {
    return res.status(400).json({ success: false, message: 'Berkas sertifikat kosong atau tidak valid.' });
  }
  if (fileBuffer.length > CERTIFICATE_MAX_BYTES) {
    return res.status(413).json({ success: false, message: 'Ukuran berkas sertifikat maksimal 2,5 MB.' });
  }
  // Kompresi ulang gambar di server bila klien mengirim gambar besar.
  const optimized = await compressImageBuffer(fileBuffer, mimeType, {
    maxDimension: 1600,
    quality: 0.8,
    maxBytes: 800 * 1024,
  });
  const storedBuffer = optimized.buffer;
  const storedMime = optimized.mimeType;
  const storedExtension = optimized.extension || extension;

  try {
    const [userRows] = await getPool().query<any[]>(
      `SELECT id, name, nim, role FROM users WHERE id = ? LIMIT 1`,
      [traineeId]
    );
    const trainee = userRows[0];
    if (!trainee) {
      return res.status(404).json({ success: false, message: 'Penerima sertifikat tidak ditemukan.' });
    }

    const id = randomUUID();
    // Nomor sertifikat dibuat otomatis (B03-007/OJT/WEB/PSA/XII/2026) bila tidak diisi manual.
    const finalCertificateNumber = certificateNumber || await generateCertificateNumber(issuedDate, traineeId);
    const fallbackName = `sertifikat.${storedExtension}`;
    const safeName = String(fileName || fallbackName)
      .replace(/[^\w.\-() ]+/g, '_')
      .trim()
      .slice(0, 200) || fallbackName;

    await getPool().query(
      `INSERT INTO internship_certificates
       (id, trainee_id, trainee_name, trainee_nim, title, description, certificate_number, source, portfolio_url, issued_date,
        available_from, file_name, mime_type, file_size, file_data, issued_by, issued_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        trainee.id,
        trainee.name,
        trainee.nim,
        title,
        description,
        finalCertificateNumber || null,
        portfolioUrl || null,
        issuedDate,
        availableFrom || null,
        safeName,
        storedMime,
        storedBuffer.length,
        storedBuffer,
        req.user.id,
        req.user.name,
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Sertifikat berhasil diterbitkan dan langsung tersedia di akun penerima.',
      certificate: mapCertificate({
        id,
        trainee_id: trainee.id,
        trainee_name: trainee.name,
        trainee_nim: trainee.nim,
        title,
        description,
        certificate_number: finalCertificateNumber,
        source: 'manual',
        portfolio_url: portfolioUrl,
        issued_date: issuedDate,
        available_from: availableFrom || null,
        file_name: safeName,
        mime_type: mimeType,
        file_size: fileBuffer.length,
        issued_by: req.user.id,
        issued_by_name: req.user.name,
        created_at: new Date(),
      }),
    });
  } catch (error) {
    console.error('[Rewards] Gagal menerbitkan sertifikat:', error);
    return res.status(500).json({ success: false, message: 'Gagal menerbitkan sertifikat.' });
  }
});

rewardsRouter.patch('/certificates/:id/cancel-approval', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat membatalkan penerbitan sertifikat.' });
  }
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if (!reason) {
    return res.status(400).json({ success: false, message: 'Alasan pembatalan persetujuan wajib diisi.' });
  }
  try {
    const [rows] = await getPool().query<any[]>(
      `SELECT id, trainee_id, title, status FROM internship_certificates WHERE id = ? LIMIT 1`,
      [req.params.id]
    );
    const certificate = rows[0];
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Sertifikat tidak ditemukan.' });
    }
    if (String(certificate.status || 'issued') === 'revoked') {
      return res.status(409).json({ success: false, message: 'Penerbitan sertifikat ini sudah dibatalkan.' });
    }
    await getPool().query(
      `UPDATE internship_certificates
          SET status = 'revoked', cancelled_at = NOW(), cancel_reason = ?
        WHERE id = ?`,
      [reason, certificate.id]
    );
    const title = 'Penerbitan sertifikat dibatalkan';
    const body = `Sertifikat "${String(certificate.title || 'Sertifikat magang')}" dibatalkan oleh ${req.user.name || 'admin'}. Alasan: ${reason}`;
    await sendPushToUser(String(certificate.trainee_id), {
      title, body, url: '/?tab=sertifikat', tag: `certificate-${certificate.id}-cancel-approval`,
    }).catch(error => console.warn('[Rewards] Push cancel-approval sertifikat gagal:', error));
    await createInboxNotification(getPool(), {
      userId: String(certificate.trainee_id), title, body, tone: 'danger', tab: 'sertifikat',
      payload: { certificateId: String(certificate.id), reason },
    });
    return res.json({ success: true, message: 'Penerbitan sertifikat berhasil dibatalkan.' });
  } catch (error) {
    console.error('[Rewards] Gagal membatalkan penerbitan sertifikat:', error);
    return res.status(500).json({ success: false, message: 'Gagal membatalkan penerbitan sertifikat.' });
  }
});

rewardsRouter.delete('/certificates/:id', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat menghapus sertifikat.' });
  }
  try {
    const [result]: any = await getPool().query(
      'DELETE FROM internship_certificates WHERE id = ?',
      [req.params.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: 'Sertifikat tidak ditemukan.' });
    }
    return res.json({ success: true, message: 'Sertifikat berhasil dihapus.' });
  } catch (error) {
    console.error('[Rewards] Gagal menghapus sertifikat:', error);
    return res.status(500).json({ success: false, message: 'Gagal menghapus sertifikat.' });
  }
});

rewardsRouter.post('/redemptions', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'trainee') {
    return res.status(403).json({ success: false, message: 'Hanya peserta yang dapat menukar hadiah.' });
  }
  const rewardId = String(req.body?.rewardId || '').trim();
  const requestId = String(req.body?.requestId || '').trim();
  if (!rewardId || !/^[\w-]{16,64}$/.test(requestId)) {
    return res.status(400).json({ success: false, message: 'Permintaan penukaran tidak valid.' });
  }

  let connection: PoolConnection | undefined;
  try {
    connection = await getPool().getConnection();
    await connection.beginTransaction();
    const [userRows] = await connection.query<any[]>(
      `SELECT id FROM users WHERE id = ? AND role = 'trainee' AND status = 'active' FOR UPDATE`,
      [req.user.id]
    );
    if (!userRows.length) {
      if (connection) await connection.rollback();
      return res.status(403).json({ success: false, message: 'Hanya peserta aktif yang dapat menukar hadiah.' });
    }
    const [existingRows] = await connection.query<any[]>(
      'SELECT * FROM reward_redemptions WHERE id = ? LIMIT 1',
      [requestId]
    );
    if (existingRows.length) {
      if (String(existingRows[0].trainee_id) !== req.user.id ||
          String(existingRows[0].reward_id) !== rewardId) {
        await connection.rollback();
        return res.status(409).json({ success: false, message: 'ID permintaan sudah digunakan.' });
      }
      const balance = await getSpendableBalance(connection, req.user.id);
      await connection.commit();
      return res.json({ success: true, redemption: mapRedemption(existingRows[0]), balance });
    }

    const [rewardRows] = await connection.query<any[]>(
      'SELECT * FROM reward_items WHERE id = ? AND is_active = 1 FOR UPDATE',
      [rewardId]
    );
    const reward = rewardRows[0];
    if (!reward) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Hadiah tidak tersedia.' });
    }
    if (Number(reward.stock) < 1) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Stok hadiah sudah habis.' });
    }
    const balance = await getSpendableBalance(connection, req.user.id);
    if (!balance) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Hanya peserta aktif yang dapat menukar hadiah.' });
    }
    if (balance.availablePoints < Number(reward.points_cost)) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: 'Saldo poin tidak mencukupi.',
        availablePoints: balance.availablePoints,
      });
    }

    await connection.query('UPDATE reward_items SET stock = stock - 1 WHERE id = ? AND stock > 0', [rewardId]);
    const pickupCode = `PSA-${randomBytes(3).toString('hex').toUpperCase()}`;
    await connection.query(
      `INSERT INTO reward_redemptions
       (id, reward_id, reward_title, trainee_id, trainee_name, points_spent, status, pickup_code, redeemed_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NOW())`,
      [requestId, rewardId, reward.title, req.user.id, req.user.name, Number(reward.points_cost), pickupCode]
    );
    const updatedBalance = await getSpendableBalance(connection, req.user.id);
    await connection.commit();
    return res.status(201).json({
      success: true,
      redemption: {
        id: requestId,
        rewardId,
        rewardTitle: String(reward.title),
        traineeId: req.user.id,
        traineeName: req.user.name,
        pointsSpent: Number(reward.points_cost),
        status: 'pending',
        pickupCode,
        redeemedAt: new Date().toISOString(),
        notes: '',
      },
      balance: updatedBalance,
    });
  } catch (error: any) {
    if (connection) await connection.rollback();
    console.error('[Rewards] Penukaran gagal:', error);
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Permintaan penukaran sudah diproses.' });
    }
    return res.status(500).json({ success: false, message: 'Penukaran hadiah gagal diproses.' });
  } finally {
    connection?.release();
  }
});

rewardsRouter.post('/items', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat mengelola katalog.' });
  }
  const title = String(req.body?.title || '').trim();
  const category = String(req.body?.category || '').trim();
  const pointsCost = Number(req.body?.pointsCost);
  const stock = Number(req.body?.stock);
  const description = String(req.body?.description || '').trim();
  const imageUrl = String(req.body?.imageUrl || '').trim();
  const imagePublicId = String(req.body?.imagePublicId || '').trim();
  if (!title || title.length > 150 || !category || category.length > 64 ||
      !Number.isSafeInteger(pointsCost) || pointsCost < 1 || pointsCost > 2_147_483_647 ||
      !Number.isSafeInteger(stock) || stock < 0 || stock > 2_147_483_647 ||
      description.length > 60_000 || imageUrl.length > 2_048 || !isValidImageUrl(imageUrl) || imagePublicId.length > 255) {
    return res.status(400).json({ success: false, message: 'Data hadiah atau URL gambar tidak valid.' });
  }
  const item = {
    id: randomUUID(),
    title,
    description,
    pointsCost,
    stock,
    imageUrl,
    imagePublicId,
    category,
    isActive: req.body?.isActive !== false,
  };
  try {
    await getPool().query(
      `INSERT INTO reward_items
       (id, title, description, points_cost, stock, image_url, image_public_id, category, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [item.id, item.title, item.description, item.pointsCost, item.stock, item.imageUrl, item.imagePublicId, item.category, item.isActive]
    );
    return res.status(201).json({ success: true, item });
  } catch (error) {
    console.error('[Rewards] Gagal membuat hadiah:', error);
    return res.status(500).json({ success: false, message: 'Gagal menyimpan hadiah.' });
  }
});

rewardsRouter.put('/items/:id', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat mengelola katalog.' });
  }
  const title = String(req.body?.title || '').trim();
  const category = String(req.body?.category || '').trim();
  const pointsCost = Number(req.body?.pointsCost);
  const stock = Number(req.body?.stock);
  const description = String(req.body?.description || '').trim();
  const imageUrl = String(req.body?.imageUrl || '').trim();
  const imagePublicId = String(req.body?.imagePublicId || '').trim();
  if (!title || title.length > 150 || !category || category.length > 64 ||
      !Number.isSafeInteger(pointsCost) || pointsCost < 1 || pointsCost > 2_147_483_647 ||
      !Number.isSafeInteger(stock) || stock < 0 || stock > 2_147_483_647 ||
      description.length > 60_000 || imageUrl.length > 2_048 || !isValidImageUrl(imageUrl) || imagePublicId.length > 255) {
    return res.status(400).json({ success: false, message: 'Data hadiah atau URL gambar tidak valid.' });
  }
  try {
    const [result]: any = await getPool().query(
      `UPDATE reward_items
       SET title = ?, description = ?, points_cost = ?, stock = ?, image_url = ?, image_public_id = ?, category = ?, is_active = ?
       WHERE id = ?`,
      [
        title,
        description,
        pointsCost,
        stock,
        imageUrl,
        imagePublicId,
        category,
        req.body?.isActive === false ? 0 : 1,
        req.params.id,
      ]
    );
    if (!result.affectedRows) return res.status(404).json({ success: false, message: 'Hadiah tidak ditemukan.' });
    return res.json({ success: true, message: 'Hadiah berhasil diperbarui.' });
  } catch (error) {
    console.error('[Rewards] Gagal memperbarui hadiah:', error);
    return res.status(500).json({ success: false, message: 'Gagal memperbarui hadiah.' });
  }
});

rewardsRouter.delete('/items/:id', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat mengelola katalog.' });
  }
  try {
    const [result]: any = await getPool().query(
      'DELETE FROM reward_items WHERE id = ?',
      [req.params.id]
    );
    if (!result.affectedRows) return res.status(404).json({ success: false, message: 'Hadiah tidak ditemukan.' });
    return res.json({ success: true, message: 'Hadiah berhasil dihapus.' });
  } catch (error) {
    console.error('[Rewards] Gagal menghapus hadiah:', error);
    return res.status(500).json({ success: false, message: 'Gagal menghapus hadiah.' });
  }
});

rewardsRouter.patch('/redemptions/:id', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat memproses penukaran.' });
  }
  const status = String(req.body?.status || '');
  const notes = String(req.body?.notes || '').trim();
  if (!['ready', 'completed', 'cancelled'].includes(status)) {
    return res.status(400).json({ success: false, message: 'Status penukaran tidak valid.' });
  }
  let connection: PoolConnection | undefined;
  try {
    connection = await getPool().getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query<any[]>(
      'SELECT * FROM reward_redemptions WHERE id = ? FOR UPDATE',
      [req.params.id]
    );
    const redemption = rows[0];
    if (!redemption) {
      if (connection) await connection.rollback();
      return res.status(404).json({ success: false, message: 'Permintaan penukaran tidak ditemukan.' });
    }
    const currentStatus = String(redemption.status);
    const validTransition =
      (status === 'ready' && currentStatus === 'pending') ||
      (status === 'completed' && currentStatus === 'ready') ||
      (status === 'cancelled' && (currentStatus === 'pending' || currentStatus === 'ready'));
    if (!validTransition) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Perubahan status ini tidak diperbolehkan.' });
    }
    if (status === 'cancelled') {
      await connection.query('UPDATE reward_items SET stock = stock + 1 WHERE id = ?', [redemption.reward_id]);
    }
    const combinedNotes = [String(redemption.notes || '').trim(), notes].filter(Boolean).join('\n');
    await connection.query(
      `UPDATE reward_redemptions
       SET status = ?, notes = ?, updated_by = ?, completed_at = ${status === 'completed' ? 'NOW()' : 'NULL'}
       WHERE id = ?`,
      [status, combinedNotes, req.user.id, req.params.id]
    );
    await connection.commit();
    return res.json({ success: true, message: 'Status penukaran berhasil diperbarui.' });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('[Rewards] Gagal memperbarui status penukaran:', error);
    return res.status(500).json({ success: false, message: 'Gagal memperbarui status penukaran.' });
  } finally {
    connection?.release();
  }
});

/** Admin/mentor mengembalikan penukaran yang sudah disetujui ke status menunggu. */
rewardsRouter.patch('/redemptions/:id/cancel-approval', async (req: AuthenticatedRequest, res: Response) => {
  if (req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat membatalkan persetujuan penukaran.' });
  }
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if (!reason) {
    return res.status(400).json({ success: false, message: 'Alasan pembatalan persetujuan wajib diisi.' });
  }
  let connection: PoolConnection | undefined;
  try {
    connection = await getPool().getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query<any[]>(
      'SELECT * FROM reward_redemptions WHERE id = ? LIMIT 1 FOR UPDATE',
      [req.params.id]
    );
    const redemption = rows[0];
    if (!redemption) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Permintaan penukaran tidak ditemukan.' });
    }
    if (!['ready', 'completed'].includes(String(redemption.status))) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Hanya penukaran yang sudah disetujui yang dapat dibatalkan persetujuannya.' });
    }
    const combinedNotes = [String(redemption.notes || '').trim(), `[Persetujuan dibatalkan] ${reason}`]
      .filter(Boolean)
      .join('\n');
    await connection.query(
      `UPDATE reward_redemptions
          SET status = 'pending', notes = ?, updated_by = ?, completed_at = NULL,
              cancelled_at = NOW(), cancel_reason = ?
        WHERE id = ?`,
      [combinedNotes, req.user.id, reason, redemption.id]
    );
    await connection.commit();

    const title = 'Persetujuan penukaran hadiah dibatalkan';
    const body = `Penukaran "${String(redemption.reward_title || 'Hadiah')}" dikembalikan ke menunggu oleh ${req.user.name || 'admin'}. Alasan: ${reason}`;
    await sendPushToUser(String(redemption.trainee_id), {
      title, body, url: '/?tab=reward', tag: `redemption-${redemption.id}-cancel-approval`,
    }).catch(error => console.warn('[Rewards] Push cancel-approval gagal:', error));
    await createInboxNotification(getPool(), {
      userId: String(redemption.trainee_id), title, body, tone: 'warning', tab: 'reward',
      payload: { redemptionId: String(redemption.id), reason },
    });
    return res.json({ success: true, message: 'Persetujuan penukaran berhasil dibatalkan.' });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('[Rewards] Gagal membatalkan persetujuan penukaran:', error);
    return res.status(500).json({ success: false, message: 'Gagal membatalkan persetujuan penukaran.' });
  } finally {
    connection?.release();
  }
});
