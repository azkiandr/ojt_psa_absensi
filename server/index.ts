import express, { Response } from 'express';
import type { Pool, PoolConnection } from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import cors from 'cors';
import dotenv from 'dotenv';
import { getPool, initDatabase, pingDatabase, describeDatabaseConfig, DbUser } from './db.js';
import { appDataRouter } from './appData.js';
import { rewardsRouter } from './rewards.js';
import { pushRouter, sendPushToUser } from './push.js';
import {
  autoCheckoutAttendance,
  completeExpiredBatchEnrollments,
  getJakartaDateTime,
} from './attendanceAutoCheckout.js';
import { sendCheckoutReminders } from './checkoutReminder.js';
import { runAutoAlpha } from './autoAlpha.js';
import { isFonnteConfigured } from './whatsapp.js';
import { completeExpiredMissions } from './missionLifecycle.js';
import {
  backfillMissingMissionCertificates,
  finalizeCompletedBatches,
  generateBatchReportCards,
  issueMissionCertificate,
} from './certificates.js';
import { attendanceRevisionRouter } from './revisions.js';
import { reportCardRouter } from './reportCards.js';
import { rankingSettingsRouter } from './rankingSettings.js';
import { notificationsRouter, createInboxNotification, isPlaceholderEmail } from './notifications.js';
import { certificateSettingsRouter } from './certificateSettings.js';
import { notifySchedules } from './scheduleNotifications.js';
import { canonicalKejuruanCode, suggestKejuruanCode } from './kejuruanCodes.js';
import { scheduleAbsenRecalc } from './absenNumber.js';
import { compressImageBuffer } from './imageCompression.js';
import bcrypt from 'bcryptjs';
import { createDirectUploadSignature, uploadToCloudinary, isCloudinaryConfigured } from './cloudinary.js';
import {
  generateToken,
  authenticateToken,
  authorizeRoles,
  comparePassword,
  AuthenticatedRequest,
  Role,
} from './auth.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const AUTH_COOKIE = 'hadirku_auth';
const AUTH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const isVercelRuntime = process.env.VERCEL === '1';
const authCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production' || isVercelRuntime,
  sameSite: 'lax' as const,
  path: '/',
  maxAge: AUTH_COOKIE_MAX_AGE,
};

function importedKejuruanId(programName: string): string {
  let hash = 2166136261;
  for (const char of programName.trim().toLowerCase()) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  }
  return `kj-import-${(hash >>> 0).toString(36)}`;
}

interface BatchEnrollmentRow {
  user_id: string;
  batch_id: string;
  enrollment_status: 'active' | 'graduated' | 'withdrawn';
  batch_name: string | null;
  batch_status: string | null;
  batch_end_date: string | null;
  kejuruan_id: string | null;
  kejuruan_name: string | null;
  attendance_enabled?: number | null;
}

async function enrollInCurrentBatch(
  connection: Pool | PoolConnection,
  userId: string,
  kejuruanId: string | null,
  kejuruanName: string | null,
  joinedDate: string
) {
  await connection.query(
    `INSERT INTO batch_enrollments (
       id, user_id, batch_id, kejuruan_id, kejuruan_name, status, start_date
     )
     SELECT CONCAT('be-', LEFT(SHA2(CONCAT(?, ':', b.id), 256), 32)), ?, b.id, ?, ?, 'active', GREATEST(?, b.start_date)
     FROM batches b
     WHERE b.start_date <= CURDATE() AND b.end_date >= CURDATE()
     ORDER BY b.start_date DESC
     LIMIT 1
     ON DUPLICATE KEY UPDATE
       kejuruan_id = VALUES(kejuruan_id),
       kejuruan_name = VALUES(kejuruan_name)`,
    [userId, userId, kejuruanId, kejuruanName, joinedDate]
  );
}

async function loadLatestBatchEnrollments(userIds: string[]) {
  const uniqueUserIds = [...new Set(userIds)];
  if (!uniqueUserIds.length) return new Map<string, BatchEnrollmentRow>();

  const placeholders = uniqueUserIds.map(() => '?').join(', ');
  const [rows] = await getPool().query<any[]>(
    `SELECT be.user_id, be.batch_id, be.status AS enrollment_status, b.name AS batch_name,
            b.status AS batch_status, b.end_date AS batch_end_date,
            be.attendance_enabled,
            be.kejuruan_id, COALESCE(be.kejuruan_name, k.name) AS kejuruan_name
     FROM batch_enrollments be
     JOIN users u ON u.id = be.user_id AND u.role = 'trainee'
     LEFT JOIN batches b ON b.id = be.batch_id
     LEFT JOIN kejuruan k ON k.id = be.kejuruan_id
     WHERE be.user_id IN (${placeholders})
     ORDER BY be.user_id, be.start_date DESC, be.created_at DESC, be.id DESC`,
    uniqueUserIds
  );
  const latestByUser = new Map<string, BatchEnrollmentRow>();
  for (const row of rows) {
    const userId = String(row.user_id);
    if (!latestByUser.has(userId)) latestByUser.set(userId, row as BatchEnrollmentRow);
  }
  return latestByUser;
}

const configuredClientOrigins = (process.env.CLIENT_ORIGIN || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

function startAttendanceAutoCheckoutScheduler() {
  let lastRunDate = '';
  let isRunning = false;
  const runIfDue = async () => {
    const { date, time } = getJakartaDateTime();
    if (time < '19:00:00' || lastRunDate === date || isRunning) return;
    isRunning = true;
    try {
      const updatedCount = await autoCheckoutAttendance(getPool(), date);
      lastRunDate = date;
      console.log(`[Attendance] Auto check-out ${date} WIB: ${updatedCount} record diperbarui.`);
    } catch (error) {
      console.error('[Attendance] Auto check-out terjadwal gagal:', error);
    } finally {
      isRunning = false;
    }
  };
  void runIfDue();
  const timer = setInterval(() => void runIfDue(), 60_000);
  timer.unref();
}

function startCheckoutReminderScheduler() {
  let lastRunDate = '';
  let isRunning = false;
  const runIfDue = async () => {
    const { date, time } = getJakartaDateTime();
    if (time < '17:00:00' || lastRunDate === date || isRunning) return;
    if (!isFonnteConfigured()) return;
    isRunning = true;
    try {
      const result = await sendCheckoutReminders(getPool(), date);
      lastRunDate = date;
      console.log(
        `[Checkout Reminder] ${date} WIB: ${result.sent} terkirim, ${result.failed} gagal, ${result.skipped} dilewati dari ${result.candidates} kandidat.`
      );
    } catch (error) {
      console.error('[Checkout Reminder] Pengingat check-out terjadwal gagal:', error);
    } finally {
      isRunning = false;
    }
  };
  void runIfDue();
  const timer = setInterval(() => void runIfDue(), 60_000);
  timer.unref();
}

function startAutoAlphaScheduler() {
  let lastRunDate = '';
  let isRunning = false;
  const runIfDue = async () => {
    const { date, time } = getJakartaDateTime();
    if (time < '19:10:00' || lastRunDate === date || isRunning) return;
    isRunning = true;
    try {
      const result = await runAutoAlpha(getPool(), date, 14);
      lastRunDate = date;
      console.log(`[Auto Alpha] ${date} WIB: ${result.created} alpha dibuat, ${result.skipped} dilewati, ${result.scannedDates} hari kerja diperiksa.`);
    } catch (error) {
      console.error('[Auto Alpha] Penandaan alpha otomatis terjadwal gagal:', error);
    } finally {
      isRunning = false;
    }
  };
  void runIfDue();
  const timer = setInterval(() => void runIfDue(), 60_000);
  timer.unref();
}

function startBatchCompletionScheduler() {
  let lastRunDate = '';
  let isRunning = false;
  const runIfNeeded = async () => {
    const { date } = getJakartaDateTime();
    if (lastRunDate === date || isRunning) return;
    isRunning = true;
    try {
      const result = await completeExpiredBatchEnrollments(getPool(), date);
      const finalized = await finalizeCompletedBatches(getPool(), date);
      lastRunDate = date;
      if (result.enrollments || result.batches) {
        console.log(`[Batch] ${date} WIB: ${result.enrollments} enrollment dan ${result.batches} batch ditandai selesai.`);
      }
      if (finalized) {
        console.log(`[Batch] ${date} WIB: rapot dan penghargaan dibuat untuk ${finalized} batch.`);
      }
    } catch (error) {
      console.error('[Batch] Penandaan batch selesai terjadwal gagal:', error);
    } finally {
      isRunning = false;
    }
  };
  void runIfNeeded();
  const timer = setInterval(() => void runIfNeeded(), 60_000);
  timer.unref();
}

function startMissionCompletionScheduler() {
  let lastRunDate = '';
  let isRunning = false;
  const runIfNeeded = async () => {
    const { date } = getJakartaDateTime();
    if (lastRunDate === date || isRunning) return;
    isRunning = true;
    try {
      const completedCount = await completeExpiredMissions(getPool(), date);
      lastRunDate = date;
      if (completedCount) {
        console.log(`[Mission] ${date} WIB: ${completedCount} misi ditandai selesai.`);
      }
    } catch (error) {
      console.error('[Mission] Penandaan misi selesai terjadwal gagal:', error);
    } finally {
      isRunning = false;
    }
  };
  void runIfNeeded();
  const timer = setInterval(() => void runIfNeeded(), 60_000);
  timer.unref();
}

function startScheduleNotificationScheduler() {
  let lastRunDate = '';
  let isRunning = false;
  const runIfNeeded = async () => {
    const { date } = getJakartaDateTime();
    if (lastRunDate === date || isRunning) return;
    isRunning = true;
    try {
      const result = await notifySchedules(getPool(), { today: date });
      lastRunDate = date;
      if (result.notified) {
        console.log(`[Schedule] ${date} WIB: ${result.notified} notifikasi jadwal dikirim.`);
      }
    } catch (error) {
      console.error('[Schedule] Notifikasi jadwal terjadwal gagal:', error);
    } finally {
      isRunning = false;
    }
  };
  void runIfNeeded();
  const timer = setInterval(() => void runIfNeeded(), 5 * 60_000);
  timer.unref();
}

function isAllowedOrigin(origin: string): boolean {
  if (configuredClientOrigins.includes(origin)) return true;
  const vercelHost = process.env.VERCEL_URL;
  if (vercelHost && origin === `https://${vercelHost}`) return true;
  try {
    const hostname = new URL(origin).hostname;
    if (hostname.endsWith('.vercel.app')) return true;
  } catch {
    return false;
  }
  return process.env.NODE_ENV !== 'production' && configuredClientOrigins.length === 0;
}

app.set('trust proxy', 1);
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (isAllowedOrigin(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));
app.use((req, res, next) => {
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return next();
  }
  if (typeof req.body === 'string') {
    try {
      req.body = req.body ? JSON.parse(req.body) : {};
      return next();
    } catch {
      req.body = {};
      return next();
    }
  }
  if (Buffer.isBuffer(req.body)) {
    try {
      const text = req.body.toString('utf8');
      req.body = text ? JSON.parse(text) : {};
    } catch {
      req.body = {};
    }
    return next();
  }
  return express.json({ limit: '10mb' })(req, res, next);
});

app.use('/api/app-data', appDataRouter);
app.use('/api/rewards', rewardsRouter);
app.use('/api/push', pushRouter);
app.use('/api/attendance-revisions', attendanceRevisionRouter);
app.use('/api/report-cards', reportCardRouter);
app.use('/api/ranking-settings', rankingSettingsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/certificate-settings', certificateSettingsRouter);

app.post('/api/upload/signature', authenticateToken, (req: AuthenticatedRequest, res: Response) => {
  const folder = String(req.body?.folder || '');
  if (!['hadirku/profile', 'hadirku/reports', 'hadirku/rewards', 'hadirku/attendance', 'hadirku/leaves', 'hadirku/signatures', 'hadirku/stamps', 'hadirku/certificates'].includes(folder)) {
    return res.status(400).json({ success: false, message: 'Folder upload tidak valid.' });
  }
  if (folder === 'hadirku/rewards' && req.user?.role !== 'admin' && req.user?.role !== 'mentor') {
    return res.status(403).json({ success: false, message: 'Hanya mentor/admin yang dapat mengunggah gambar hadiah.' });
  }

  try {
    return res.json({ success: true, ...createDirectUploadSignature(folder) });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message || 'Gagal menyiapkan upload.' });
  }
});

app.post('/api/upload', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { image, folder = 'hadirku' } = req.body || {};

    if (!image || typeof image !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Gambar tidak ditemukan untuk diupload.',
      });
    }

    if (!isCloudinaryConfigured) {
      return res.status(500).json({
        success: false,
        message: 'Cloudinary belum dikonfigurasi di server. Hubungi admin untuk menyiapkan variabel environment.',
      });
    }

    const uploadResult = await uploadToCloudinary(String(image), String(folder));

    return res.json({
      success: true,
      url: uploadResult.url,
      publicId: uploadResult.publicId,
      message: 'Gambar berhasil diupload ke Cloudinary.',
    });
  } catch (error: any) {
    console.error('[Cloudinary Upload Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Gagal mengupload gambar ke Cloudinary.',
      error: error.message,
    });
  }
});

// Allow every authenticated user to change only their own profile photo.
app.put('/api/profile/avatar', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { avatar } = req.body || {};
    if (typeof avatar !== 'string' || !avatar.trim()) {
      return res.status(400).json({ success: false, message: 'Foto profil tidak valid.' });
    }
    const pool = getPool();
    const [result] = await pool.query<any>('UPDATE users SET avatar = ? WHERE id = ?', [avatar, req.user!.id]);
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, message: 'Pengguna tidak ditemukan.' });
    }
    return res.json({ success: true, message: 'Foto profil berhasil diperbarui.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal menyimpan foto profil.', error: error.message });
  }
});

// Profil dasar milik pengguna: email & tanda tangan digital.
app.put('/api/profile', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { email, signatureUrl } = req.body || {};
    const pool = getPool();
    const [rows] = await pool.query<any[]>('SELECT email, login_code, nim, signature_url FROM users WHERE id = ? LIMIT 1', [req.user!.id]);
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pengguna tidak ditemukan.' });
    }

    const trimmed = String(email ?? '').trim().toLowerCase();
    const placeholder = `${rows[0].login_code || rows[0].nim}@internal.hadirku.id`;
    const nextEmail = trimmed && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : placeholder;

    if (trimmed && nextEmail !== placeholder) {
      const [duplicates] = await pool.query<any[]>(
        'SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1',
        [nextEmail, req.user!.id]
      );
      if (duplicates.length > 0) {
        return res.status(409).json({ success: false, message: 'Email tersebut sudah digunakan akun lain.' });
      }
    }

    const signatureValue = signatureUrl === undefined ? undefined : String(signatureUrl || '').trim() || null;
    await pool.query(
      'UPDATE users SET email = ?, signature_url = ? WHERE id = ?',
      [
        nextEmail,
        signatureValue === undefined ? rows[0].signature_url : signatureValue,
        req.user!.id,
      ]
    );

    return res.json({ success: true, message: 'Profil berhasil diperbarui.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal menyimpan profil.', error: error.message });
  }
});

// Authoritative server clock in WIB (Asia/Jakarta) for attendance watermarking & sync.
app.get('/api/server-time', (_req, res) => {
  const now = new Date();
  const { date, time } = getJakartaDateTime(now);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  return res.json({
    success: true,
    date,
    time,
    epochMs: now.getTime(),
    iso: now.toISOString(),
    timezone: 'Asia/Jakarta',
  });
});

// 1. Health check & DB status
app.get('/api/health', async (_req, res) => {
  const dbConfig = describeDatabaseConfig();
  const jwtConfigured = Boolean(process.env.JWT_SECRET);
  const requiresJwt = isVercelRuntime || process.env.NODE_ENV === 'production';

  if (requiresJwt && !jwtConfigured) {
    return res.status(503).json({
      status: 'error',
      database: dbConfig.ok ? 'TiDB Cloud' : 'not configured',
      jwt: 'missing JWT_SECRET',
      error: 'JWT_SECRET belum diisi di Environment Variables Vercel.',
      timestamp: new Date().toISOString(),
    });
  }

  if (!dbConfig.ok) {
    return res.status(503).json({
      status: 'error',
      database: 'not configured',
      jwt: jwtConfigured ? 'enabled' : 'missing JWT_SECRET',
      error: `Konfigurasi database belum lengkap: ${dbConfig.missing.join(', ')}.`,
      timestamp: new Date().toISOString(),
    });
  }

  const ping = await pingDatabase();
  if (!ping.ok) {
    return res.status(503).json({
      status: 'error',
      database: 'TiDB Cloud Error',
      jwt: jwtConfigured ? 'enabled' : 'missing JWT_SECRET',
      error: ping.error,
      timestamp: new Date().toISOString(),
    });
  }

  return res.json({
    status: 'online',
    database: 'TiDB Cloud',
    jwt: 'enabled',
    timestamp: new Date().toISOString(),
  });
});

// 2. Login Endpoint (Supports all 3 roles: admin, mentor, trainee)
// Accepts either { code, password } or { identifier, password }
app.post('/api/auth/change-password', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    const trimmedCurrent = String(currentPassword ?? '').trim();
    const trimmedNew = String(newPassword ?? '').trim();

    if (!trimmedCurrent || !trimmedNew) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi lama dan kata sandi baru wajib diisi.',
      });
    }

    if (!/^\d{8}$/.test(trimmedNew)) {
      return res.status(400).json({
        success: false,
        message: 'Kata sandi baru harus berupa 8 digit angka.',
      });
    }

    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Sesi login tidak valid.',
      });
    }

    const pool = getPool();
    const [rows] = await pool.query<any[]>(
      'SELECT password_hash FROM users WHERE id = ? LIMIT 1',
      [userId]
    );

    if (!rows || rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Pengguna tidak ditemukan.',
      });
    }

    const isMatch = await comparePassword(trimmedCurrent, rows[0].password_hash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Kata sandi lama tidak sesuai.',
      });
    }

    const salt = await bcrypt.genSalt(10);
    const newHash = await bcrypt.hash(trimmedNew, salt);

    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, userId]);

    return res.json({
      success: true,
      message: 'Kata sandi berhasil diperbarui.',
    });
  } catch (error: any) {
    console.error('[Change Password Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Gagal memperbarui kata sandi. Silakan coba lagi.',
      error: error.message,
    });
  }
});

app.post('/api/auth/login', async (req, res: Response) => {
  try {
    const { code, identifier, password } = req.body;
    const searchKey = (code || identifier || '').trim();

    if (!searchKey) {
      return res.status(400).json({
        success: false,
        message: 'Silakan masukkan Kode Login 8-digit atau NIM Anda.',
      });
    }

    const pool = getPool();
    // Query user by login_code or nim from TiDB
    const [rows] = await pool.query<any[]>(
      `SELECT * FROM users 
       WHERE login_code = ? OR LOWER(nim) = LOWER(?)
       LIMIT 1`,
      [searchKey, searchKey]
    );

    if (!rows || rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Akun dengan kode login atau NIM tersebut tidak ditemukan.',
      });
    }

    const user: DbUser = rows[0];

    // Admin masuk hanya dengan login_code numerik 8 digit.
    if (user.role === 'admin' && !/^\d{8}$/.test(searchKey)) {
      return res.status(401).json({
        success: false,
        message: 'Administrator harus masuk menggunakan kode login 8 digit.',
      });
    }

    // Check account status
    if (user.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Akun Anda sedang dinonaktifkan. Silakan hubungi Administrator.',
      });
    }

    const enrollment = (await loadLatestBatchEnrollments([String(user.id)])).get(String(user.id));
    const kejuruanId = enrollment?.kejuruan_id || user.kejuruan_id;
    const kejuruanName = enrollment?.kejuruan_name || user.kejuruan_name;

    // Semua role wajib melalui verifikasi password.
    if (password && password.trim()) {
      const isMatch = await comparePassword(password.trim(), user.password_hash);
      if (!isMatch) {
        return res.status(401).json({
          success: false,
          message: 'Password yang Anda masukkan salah.',
        });
      }
    } else {
      return res.status(400).json({
        success: false,
        message: 'Password akun wajib diisi.',
      });
    }

    // Generate JWT token
    const token = generateToken({
      id: user.id,
      nim: user.nim,
      name: user.name,
      role: user.role,
      kejuruanId,
      kejuruanName,
      loginCode: user.login_code,
    });
    res.cookie(AUTH_COOKIE, token, authCookieOptions);

    const safeUser = {
      id: user.id,
      nim: user.nim,
      name: user.name,
      role: user.role,
      avatar: user.avatar,
      phone: user.phone,
      email: user.email,
      signatureUrl: user.signature_url || undefined,
      kejuruanId,
      kejuruanName,
      status: user.status,
      joinedDate: user.joined_date,
      loginCode: user.login_code,
      batchId: enrollment?.batch_id || null,
      batchName: enrollment?.batch_name || null,
      enrollmentStatus: enrollment?.enrollment_status || null,
    };

    if (isPlaceholderEmail(user.email)) {
      await createInboxNotification(getPool(), {
        id: `ntf-email-${user.id}`,
        userId: user.id,
        title: 'Lengkapi email Anda',
        body: 'Email belum diisi. Buka Profil untuk menambahkan email agar notifikasi penting dapat dikirim.',
        tone: 'warning',
        tab: 'profil',
        payload: { reason: 'missing_email' },
      });
    }

    return res.json({
      success: true,
      message: `Login berhasil sebagai ${user.role.toUpperCase()} (${user.name})`,
      token,
      user: safeUser,
    });
  } catch (error: any) {
    console.error('[TiDB Auth Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat memproses login ke database TiDB.',
      error: error.message,
    });
  }
});

app.post('/api/auth/logout', (_req, res: Response) => {
  res.clearCookie(AUTH_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || isVercelRuntime,
    sameSite: 'lax',
    path: '/',
  });
  return res.json({ success: true, message: 'Sesi berhasil diakhiri.' });
});

// 3. Current User Profile (Protected by JWT)
app.get('/api/auth/me', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    const pool = getPool();

    const [rows] = await pool.query<any[]>(
      `SELECT id, nim, name, role, avatar, phone, email, signature_url, kejuruan_id, kejuruan_name,
              status, joined_date, login_code 
       FROM users WHERE id = ? LIMIT 1`,
      [userId]
    );

    if (!rows || rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Pengguna tidak ditemukan di TiDB.',
      });
    }

    const row = rows[0];
    const enrollment = (await loadLatestBatchEnrollments([String(row.id)])).get(String(row.id));
    const user = {
      id: row.id,
      nim: row.nim,
      name: row.name,
      role: row.role as Role,
      avatar: row.avatar,
      phone: row.phone,
      email: row.email,
      signatureUrl: row.signature_url || undefined,
      kejuruanId: enrollment?.kejuruan_id || row.kejuruan_id,
      kejuruanName: enrollment?.kejuruan_name || row.kejuruan_name,
      status: row.status,
      joinedDate: row.joined_date,
      loginCode: row.login_code,
      batchId: enrollment?.batch_id || null,
      batchName: enrollment?.batch_name || null,
      enrollmentStatus: enrollment?.enrollment_status || null,
    };

    if (isPlaceholderEmail(row.email)) {
      await createInboxNotification(pool, {
        id: `ntf-email-${user.id}`,
        userId: user.id,
        title: 'Lengkapi email Anda',
        body: 'Email belum diisi. Buka Profil untuk menambahkan email agar notifikasi penting dapat dikirim.',
        tone: 'warning',
        tab: 'profil',
        payload: { reason: 'missing_email' },
      });
    }

    return res.json({
      success: true,
      user,
      tokenPayload: req.user,
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: 'Gagal memuat profil pengguna dari TiDB.',
      error: error.message,
    });
  }
});

// 5. Get Users List from TiDB (RBAC: Admin & Mentor only)
app.get(
  '/api/users',
  authenticateToken,
  authorizeRoles('admin', 'mentor'),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const pool = getPool();
      let query = `
        SELECT id, nim, name, role, avatar, phone, kejuruan_id, kejuruan_name,
               status, joined_date, attendance_start_date, login_code, no_absen 
        FROM users ORDER BY role ASC, name ASC
      `;
      const [rows] = await pool.query<any[]>(query);
      const batchEnrollments = await loadLatestBatchEnrollments(rows.map(row => String(row.id)));

      const mappedUsers = rows.map(r => ({
        id: r.id,
        nim: r.nim,
        name: r.name,
        role: r.role,
        avatar: r.avatar,
        phone: r.phone,
        email: r.email,
        signatureUrl: r.signature_url || undefined,
        kejuruanId: batchEnrollments.get(String(r.id))?.kejuruan_id || r.kejuruan_id,
        kejuruanName: batchEnrollments.get(String(r.id))?.kejuruan_name || r.kejuruan_name,
        status: r.status,
        joinedDate: r.joined_date,
        attendanceStartDate: r.attendance_start_date || null,
        loginCode: r.login_code,
        noAbsen: r.no_absen || null,
        batchId: batchEnrollments.get(String(r.id))?.batch_id || null,
        batchName: batchEnrollments.get(String(r.id))?.batch_name || null,
        batchStatus: batchEnrollments.get(String(r.id))?.batch_status || null,
        batchEndDate: batchEnrollments.get(String(r.id))?.batch_end_date || null,
        enrollmentStatus: batchEnrollments.get(String(r.id))?.enrollment_status || null,
        attendanceEnabled: batchEnrollments.get(String(r.id))?.attendance_enabled === undefined
          || batchEnrollments.get(String(r.id))?.attendance_enabled === null
          ? null
          : Number(batchEnrollments.get(String(r.id))?.attendance_enabled) === 1,
      }));

      return res.json({
        success: true,
        count: mappedUsers.length,
        users: mappedUsers,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error.message });
    }
  }
);

// 5b. Batch management (Admin only)
const BATCH_STATUS_VALUES = ['planned', 'aktif', 'selesai', 'keluar'] as const;
type BatchStatusDb = (typeof BATCH_STATUS_VALUES)[number];

const normalizeBatchStatus = (value: unknown): BatchStatusDb => {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'aktif' || raw === 'active' || raw === 'berjalan') return 'aktif';
  if (raw === 'selesai' || raw === 'completed' || raw === 'done') return 'selesai';
  if (raw === 'keluar' || raw === 'cancelled' || raw === 'canceled') return 'keluar';
  return 'planned';
};

const batchDateText = (value: any) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const mapBatchEnrollmentRow = (row: any) => ({
  id: String(row.id),
  userId: String(row.user_id),
  userName: String(row.user_name || ''),
  userNim: String(row.user_nim || ''),
  batchId: String(row.batch_id),
  kejuruanId: row.kejuruan_id || null,
  kejuruanName: row.kejuruan_name || null,
  status: row.status,
  startDate: batchDateText(row.start_date),
  endDate: row.end_date ? batchDateText(row.end_date) : null,
});

const mapBatchRow = (row: any, enrollments: any[] = []) => ({
  id: String(row.id),
  code: String(row.code),
  name: String(row.name),
  startDate: batchDateText(row.start_date),
  endDate: batchDateText(row.end_date),
  status: normalizeBatchStatus(row.status),
  enrollmentCount: Number(row.enrollment_count || 0),
  activeCount: Number(row.active_count || 0),
  graduatedCount: Number(row.graduated_count || 0),
  enrollments: enrollments.map(mapBatchEnrollmentRow),
});

const loadBatchRows = async (pool: Pool, batchId?: string) => {
  const params: string[] = [];
  const where = batchId ? 'WHERE b.id = ?' : '';
  if (batchId) params.push(batchId);
  const [rows] = await pool.query<any[]>(
    `SELECT b.id, b.code, b.name, b.start_date, b.end_date, b.status,
            (SELECT COUNT(*) FROM batch_enrollments be WHERE be.batch_id = b.id) AS enrollment_count,
            (SELECT COUNT(*) FROM batch_enrollments be WHERE be.batch_id = b.id AND be.status = 'active') AS active_count,
            (SELECT COUNT(*) FROM batch_enrollments be WHERE be.batch_id = b.id AND be.status = 'graduated') AS graduated_count
     FROM batches b
     ${where}
     ORDER BY b.start_date DESC, b.code DESC`,
    params
  );
  return rows;
};

const loadBatchEnrollmentsByBatch = async (pool: Pool, batchIds: string[]) => {
  const grouped = new Map<string, any[]>();
  if (!batchIds.length) return grouped;
  const placeholders = batchIds.map(() => '?').join(', ');
  const [rows] = await pool.query<any[]>(
    `SELECT be.*, u.name AS user_name, u.nim AS user_nim
     FROM batch_enrollments be
     JOIN users u ON u.id = be.user_id
     WHERE be.batch_id IN (${placeholders})
     ORDER BY u.name ASC`,
    batchIds
  );
  rows.forEach(row => {
    const key = String(row.batch_id);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(row);
  });
  return grouped;
};

app.get(
  '/api/batches',
  authenticateToken,
  authorizeRoles('admin'),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const pool = getPool();
      const rows = await loadBatchRows(pool);
      const enrollments = await loadBatchEnrollmentsByBatch(pool, rows.map(row => String(row.id)));
      return res.json({
        success: true,
        batches: rows.map(row => mapBatchRow(row, enrollments.get(String(row.id)) || [])),
      });
    } catch (error: any) {
      console.error('GET /api/batches error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat daftar batch dari TiDB.' });
    }
  }
);

app.post(
  '/api/batches',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const code = String(req.body?.code || '').trim().toUpperCase();
      const name = String(req.body?.name || '').trim();
      const startDate = batchDateText(req.body?.startDate);
      const endDate = batchDateText(req.body?.endDate);
      const status = normalizeBatchStatus(req.body?.status);

      if (!code || !name || !startDate || !endDate) {
        return res.status(400).json({ success: false, message: 'Kode, nama, tanggal mulai, dan tanggal selesai batch wajib diisi.' });
      }
      if (endDate < startDate) {
        return res.status(400).json({ success: false, message: 'Tanggal selesai tidak boleh sebelum tanggal mulai.' });
      }

      const pool = getPool();
      const [existing] = await pool.query<any[]>('SELECT id FROM batches WHERE code = ? LIMIT 1', [code]);
      if (existing.length > 0) {
        return res.status(409).json({ success: false, message: `Batch dengan kode ${code} sudah ada.` });
      }

      const id = `batch-${randomUUID()}`;
      await pool.query(
        'INSERT INTO batches (id, code, name, start_date, end_date, status) VALUES (?, ?, ?, ?, ?, ?)',
        [id, code, name, startDate, endDate, status]
      );

      const rows = await loadBatchRows(pool, id);
      return res.status(201).json({
        success: true,
        message: `Batch ${code} berhasil dibuat.`,
        batch: mapBatchRow(rows[0]),
      });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ success: false, message: 'Kode batch sudah digunakan.' });
      }
      console.error('POST /api/batches error:', error);
      return res.status(500).json({ success: false, message: 'Gagal membuat batch baru.' });
    }
  }
);

app.put(
  '/api/batches/:id',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const pool = getPool();
      const [existing] = await pool.query<any[]>('SELECT * FROM batches WHERE id = ? LIMIT 1', [id]);
      if (!existing.length) {
        return res.status(404).json({ success: false, message: 'Batch tidak ditemukan.' });
      }

      const code = req.body?.code !== undefined
        ? String(req.body.code || '').trim().toUpperCase()
        : String(existing[0].code);
      const name = req.body?.name !== undefined
        ? String(req.body.name || '').trim()
        : String(existing[0].name);
      const startDate = req.body?.startDate !== undefined
        ? batchDateText(req.body.startDate)
        : batchDateText(existing[0].start_date);
      const endDate = req.body?.endDate !== undefined
        ? batchDateText(req.body.endDate)
        : batchDateText(existing[0].end_date);
      const status = req.body?.status !== undefined
        ? normalizeBatchStatus(req.body.status)
        : normalizeBatchStatus(existing[0].status);

      if (!code || !name || !startDate || !endDate) {
        return res.status(400).json({ success: false, message: 'Kode, nama, tanggal mulai, dan tanggal selesai batch wajib diisi.' });
      }
      if (endDate < startDate) {
        return res.status(400).json({ success: false, message: 'Tanggal selesai tidak boleh sebelum tanggal mulai.' });
      }

      const [duplicate] = await pool.query<any[]>(
        'SELECT id FROM batches WHERE code = ? AND id <> ? LIMIT 1',
        [code, id]
      );
      if (duplicate.length > 0) {
        return res.status(409).json({ success: false, message: `Batch dengan kode ${code} sudah ada.` });
      }

      await pool.query(
        'UPDATE batches SET code = ?, name = ?, start_date = ?, end_date = ?, status = ? WHERE id = ?',
        [code, name, startDate, endDate, status, id]
      );

      if (status === 'selesai' || status === 'keluar') {
        // Presensi batch yang sudah berakhir ditutup untuk semua peserta. Admin
        // tetap dapat membukanya kembali per orang lewat saklar presensi.
        await pool.query(
          `UPDATE batch_enrollments
           SET attendance_enabled = 0,
               status = CASE WHEN ? = 'selesai' AND status = 'active' THEN 'graduated' ELSE status END,
               end_date = COALESCE(end_date, ?)
           WHERE batch_id = ?`,
          [status, endDate, id]
        );
      }

      if (status === 'selesai') {
        try {
          await generateBatchReportCards(pool, id);
        } catch (reportError) {
          console.error('[Batch] Gagal membuat rapot dan penghargaan batch:', reportError);
        }
      }

      const rows = await loadBatchRows(pool, id);
      return res.json({
        success: true,
        message: `Batch ${code} berhasil diperbarui.`,
        batch: mapBatchRow(rows[0]),
      });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ success: false, message: 'Kode batch sudah digunakan.' });
      }
      console.error('PUT /api/batches/:id error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memperbarui batch.' });
    }
  }
);

app.post(
  '/api/batches/:id/finalize',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const pool = getPool();
      const [rows] = await pool.query<any[]>('SELECT id, code, name, end_date FROM batches WHERE id = ? LIMIT 1', [req.params.id]);
      const batch = rows[0];
      if (!batch) {
        return res.status(404).json({ success: false, message: 'Batch tidak ditemukan.' });
      }

      // Tandai batch selesai lebih dulu agar presensi ditutup dan peserta
      // diluluskan sebelum rapot serta penghargaan dibuat.
      await pool.query("UPDATE batches SET status = 'selesai' WHERE id = ?", [batch.id]);
      await pool.query(
        `UPDATE batch_enrollments
         SET attendance_enabled = 0,
             status = CASE WHEN status = 'active' THEN 'graduated' ELSE status END,
             end_date = COALESCE(end_date, ?)
         WHERE batch_id = ?`,
        [batch.end_date || null, batch.id]
      );

      const result = await generateBatchReportCards(pool, String(batch.id));
      return res.json({
        success: true,
        message: `Batch ${batch.code} diselesaikan. Rapot ${result.reports} peserta dan ${result.certificates} sertifikat penghargaan berhasil dibuat.`,
        ...result,
      });
    } catch (error) {
      console.error('POST /api/batches/:id/finalize error:', error);
      return res.status(500).json({ success: false, message: 'Gagal membuat rapot dan penghargaan batch.' });
    }
  }
);

app.delete(
  '/api/batches/:id',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const pool = getPool();
      const [existing] = await pool.query<any[]>('SELECT id, code FROM batches WHERE id = ? LIMIT 1', [id]);
      if (!existing.length) {
        return res.status(404).json({ success: false, message: 'Batch tidak ditemukan.' });
      }

      const [enrollments] = await pool.query<any[]>(
        'SELECT COUNT(*) AS count FROM batch_enrollments WHERE batch_id = ?',
        [id]
      );
      if (Number(enrollments[0]?.count || 0) > 0) {
        return res.status(409).json({
          success: false,
          message: 'Batch masih memiliki peserta. Keluarkan peserta terlebih dahulu sebelum menghapus batch.',
        });
      }

      await pool.query('DELETE FROM batches WHERE id = ?', [id]);
      return res.json({ success: true, message: `Batch ${existing[0].code} berhasil dihapus.` });
    } catch (error: any) {
      console.error('DELETE /api/batches/:id error:', error);
      return res.status(500).json({ success: false, message: 'Gagal menghapus batch.' });
    }
  }
);

app.post(
  '/api/batches/:id/enrollments',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    const connection = await getPool().getConnection();
    let transactionStarted = false;
    let released = false;
    try {
      const { id: batchId } = req.params;
      const userIds = Array.isArray(req.body?.userIds)
        ? [...new Set(req.body.userIds.map((value: unknown) => String(value)).filter(Boolean))]
        : [];

      if (!userIds.length) {
        return res.status(400).json({ success: false, message: 'Pilih minimal satu peserta untuk dimasukkan ke batch.' });
      }

      const [batchRows] = await connection.query<any[]>('SELECT * FROM batches WHERE id = ? LIMIT 1', [batchId]);
      const batch = batchRows[0];
      if (!batch) {
        return res.status(404).json({ success: false, message: 'Batch tidak ditemukan.' });
      }

      const placeholders = userIds.map(() => '?').join(', ');
      const [userRows] = await connection.query<any[]>(
        `SELECT id, role, kejuruan_id, kejuruan_name FROM users WHERE id IN (${placeholders})`,
        userIds
      );
      const trainees = userRows.filter(row => row.role === 'trainee');
      if (!trainees.length) {
        return res.status(400).json({ success: false, message: 'Peserta yang dipilih tidak ditemukan.' });
      }

      await connection.beginTransaction();
      transactionStarted = true;
      for (const trainee of trainees) {
        // Pindahkan peserta dari batch lain: tutup enrollment aktif sebelumnya.
        await connection.query(
          `UPDATE batch_enrollments
           SET status = 'withdrawn', end_date = COALESCE(end_date, CURDATE())
           WHERE user_id = ? AND batch_id <> ? AND status = 'active'`,
          [String(trainee.id), String(batch.id)]
        );
        await connection.query(
          `INSERT INTO batch_enrollments (id, user_id, batch_id, kejuruan_id, kejuruan_name, status, attendance_enabled, start_date)
           VALUES (CONCAT('be-', LEFT(SHA2(CONCAT(?, ':', ?), 256), 32)), ?, ?, ?, ?, 'active', ?, GREATEST(?, CURDATE()))
           ON DUPLICATE KEY UPDATE
             kejuruan_id = VALUES(kejuruan_id),
             kejuruan_name = VALUES(kejuruan_name),
             status = 'active',
             attendance_enabled = VALUES(attendance_enabled),
             end_date = NULL,
             start_date = VALUES(start_date)`,
          [
            String(trainee.id),
            String(batch.id),
            String(trainee.id),
            String(batch.id),
            trainee.kejuruan_id || null,
            trainee.kejuruan_name || null,
            ['selesai', 'keluar'].includes(normalizeBatchStatus(batch.status)) ? 0 : 1,
            batchDateText(batch.start_date),
          ]
        );
      }
      await connection.commit();
      connection.release();
      released = true;
      await scheduleAbsenRecalc();

      return res.json({
        success: true,
        count: trainees.length,
        message: `${trainees.length} peserta berhasil dimasukkan ke ${batch.code}.`,
      });
    } catch (error: any) {
      if (transactionStarted) {
        await connection.rollback();
      }
      console.error('POST /api/batches/:id/enrollments error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memasukkan peserta ke batch.' });
    } finally {
      if (!released) connection.release();
    }
  }
);

app.delete(
  '/api/batches/:id/enrollments/:userId',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id: batchId, userId } = req.params;
      const pool = getPool();
      const [result] = await pool.query<any>(
        'DELETE FROM batch_enrollments WHERE batch_id = ? AND user_id = ?',
        [batchId, userId]
      );
      if (!result.affectedRows) {
        return res.status(404).json({ success: false, message: 'Peserta tidak terdaftar pada batch ini.' });
      }
      await scheduleAbsenRecalc();
      return res.json({ success: true, message: 'Peserta berhasil dikeluarkan dari batch.' });
    } catch (error: any) {
      console.error('DELETE /api/batches/:id/enrollments/:userId error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengeluarkan peserta dari batch.' });
    }
  }
);

// 6. Create User (Mentor or Trainee by Admin)
app.post(
  '/api/users',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const {
        name,
        nim,
        role,
        avatar,
        phone,
        email,
        kejuruanId,
        kejuruanName,
        status = 'active',
        loginCode,
        password,
        attendanceStartDate,
        joinedDate: joinedDateInput,
      } = req.body;

      if (!name || !nim || !role) {
        return res.status(400).json({
          success: false,
          message: 'Nama, NIM, dan Role wajib diisi.',
        });
      }

      if (role !== 'mentor' && role !== 'trainee') {
        return res.status(400).json({
          success: false,
          message: 'Role yang dapat dibuat oleh Admin hanya "mentor" atau "trainee". Akun admin dibuat langsung di database MySQL.',
        });
      }

      const normalizedNim = String(nim).trim();
      const code = String(loginCode || normalizedNim).trim();
      const rawPassword = String(password || '').trim();
      if (!/^\d{8}$/.test(normalizedNim) || normalizedNim !== code) {
        return res.status(400).json({ success: false, message: 'NIM/Kode Login harus satu nilai yang sama dan tepat 8 digit angka.' });
      }
      if (!/^\d{8}$/.test(rawPassword)) {
        return res.status(400).json({ success: false, message: 'Sandi harus tepat 8 digit angka.' });
      }

      const pool = getPool();

      // Check if NIM or login code already exists
      const [dupes] = await pool.query<any[]>(
        'SELECT id, nim, login_code FROM users WHERE nim = ? OR login_code = ? LIMIT 1',
        [nim.trim(), code]
      );

      if (dupes && dupes.length > 0) {
        const found = dupes[0];
        let field = 'Data';
        if (found.nim.toLowerCase() === nim.trim().toLowerCase()) field = 'NIM';
        else if (found.login_code === code) field = 'Kode login';
        return res.status(409).json({
          success: false,
          message: `${field} "${found.nim || code}" sudah terdaftar di sistem.`,
        });
      }

      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(rawPassword, salt);
      const id = `user-${role}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const joinedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(joinedDateInput || ''))
        ? String(joinedDateInput)
        : new Date().toISOString().split('T')[0];
      const attendanceStart = /^\d{4}-\d{2}-\d{2}$/.test(String(attendanceStartDate || ''))
        ? String(attendanceStartDate)
        : joinedDate;

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.query(
          `INSERT INTO users (
            id, nim, name, email, role, avatar, phone, kejuruan_id, kejuruan_name,
            status, joined_date, attendance_start_date, login_code, password_hash
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            nim.trim(),
            name.trim(),
            String(email || '').trim() || `${code}@internal.hadirku.id`,
            role,
            avatar || null,
            phone || null,
            kejuruanId || null,
            kejuruanName || null,
            status,
            joinedDate,
            attendanceStart,
            code,
            passwordHash,
          ]
        );
        if (role === 'trainee') {
          await enrollInCurrentBatch(connection, id, kejuruanId || null, kejuruanName || null, joinedDate);
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }

      const enrollment = role === 'trainee'
        ? (await loadLatestBatchEnrollments([id])).get(id)
        : undefined;
      await scheduleAbsenRecalc();
      const [absenRows] = await pool.query<any[]>('SELECT no_absen FROM users WHERE id = ? LIMIT 1', [id]);
      const createdUser = {
        id,
        nim: nim.trim(),
        name: name.trim(),
        role,
        avatar: avatar || '',
        phone: phone || '',
        email: String(email || '').trim() || `${code}@internal.hadirku.id`,
        kejuruanId: enrollment?.kejuruan_id || kejuruanId || null,
        kejuruanName: enrollment?.kejuruan_name || kejuruanName || null,
        status,
        joinedDate,
        attendanceStartDate: attendanceStart,
        loginCode: code,
        noAbsen: absenRows[0]?.no_absen || null,
        password: rawPassword,
        batchId: enrollment?.batch_id || null,
        batchName: enrollment?.batch_name || null,
        enrollmentStatus: enrollment?.enrollment_status || null,
      };

      return res.status(201).json({
        success: true,
        message: `Akun ${role === 'mentor' ? 'Mentor' : 'Peserta'} (${name}) berhasil dibuat di database TiDB.`,
        user: createdUser,
      });
    } catch (error: any) {
      console.error('[Create User Error]', error);
      return res.status(500).json({ success: false, message: 'Gagal membuat user di database TiDB.', error: error.message });
    }
  }
);

// 7. Batch Import Users (for Trainees/Mentors via Excel)
app.post(
  '/api/users/batch',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { users } = req.body;
      if (!Array.isArray(users) || users.length === 0) {
        return res.status(400).json({ success: false, message: 'Daftar data pengguna tidak boleh kosong.' });
      }

      const invalidIndex = users.findIndex((item: any) => {
        const identifier = String(item?.loginCode || item?.nim || '').trim();
        const nimValue = String(item?.nim || '').trim();
        const passwordValue = String(item?.password || '').trim();
        return !item?.name?.trim() ||
          !['admin', 'mentor', 'trainee'].includes(item?.role) ||
          !/^\d{8}$/.test(identifier) ||
          nimValue !== identifier ||
          !/^\d{8}$/.test(passwordValue) ||
          (item?.role !== 'admin' && !item?.kejuruanName?.trim());
      });
      if (invalidIndex !== -1) {
        return res.status(400).json({
          success: false,
          message: `Data pengguna pada baris ${invalidIndex + 1} tidak sesuai. Isi nama, NIM/Kode Login 8 digit, sandi 8 digit, role admin/mentor/trainee, dan program kejuruan untuk mentor/peserta.`,
        });
      }

      const seenIdentifiers = new Set<string>();
      const duplicateIndex = users.findIndex((item: any) => {
        const code = String(item.loginCode || item.nim).trim();
        if (seenIdentifiers.has(code)) return true;
        seenIdentifiers.add(code);
        return false;
      });
      if (duplicateIndex !== -1) {
        return res.status(400).json({
          success: false,
          message: `Kode login atau NIM duplikat pada baris ${duplicateIndex + 1}. Setiap akun harus memakai kode login yang unik.`,
        });
      }

      const pool = getPool();
      const connection = await pool.getConnection();
      let insertedCount = 0;
      let processedCount = 0;
      let adminCount = 0;
      let mentorCount = 0;
      let traineeCount = 0;
      const createdUsers: any[] = [];

      try {
        await connection.beginTransaction();
        for (let rowIndex = 0; rowIndex < users.length; rowIndex++) {
          const item = users[rowIndex];
          if (!item.name || !item.name.trim()) continue;
          processedCount++;

          const role = item.role as Role;
          const code = String(item.loginCode || item.nim).trim();
          const nim = code;
          const internalEmail = String(item.email || '').trim().toLowerCase() || `${code}@internal.hadirku.id`;
          const rawPassword = String(item.password).trim();
          const kejuruanName = String(item.kejuruanName || '').trim();
          let kejuruanId = String(item.kejuruanId || '').trim();
          if (kejuruanName && (kejuruanId.startsWith('kj-import-') || kejuruanId.length > 64)) {
            kejuruanId = importedKejuruanId(kejuruanName);
            const programHash = kejuruanId.slice('kj-import-'.length);
            await connection.query(
              `INSERT INTO kejuruan (id,name,code,category,color,description)
               VALUES (?,?,?,'Lainnya','#4C83B5','Program ditambahkan melalui impor akun.')
               ON DUPLICATE KEY UPDATE name=VALUES(name),code=VALUES(code)`,
              [kejuruanId, kejuruanName, suggestKejuruanCode(kejuruanName) || canonicalKejuruanCode(kejuruanName, `IMP-${programHash}`)]
            );
          }
          if (role === 'admin') adminCount++;
          else if (role === 'mentor') mentorCount++;
          else traineeCount++;

          const [existing] = await connection.query<any[]>(
            'SELECT id, role FROM users WHERE nim = ? OR login_code = ? LIMIT 2',
            [nim, code]
          );
          if (existing.some(user => user.role === 'admin')) {
            throw Object.assign(new Error(`Baris ${rowIndex + 1} memakai kredensial akun administrator.`), { code: 'IMPORT_ADMIN_COLLISION', rowIndex });
          }
          if (existing.length > 1) {
            throw Object.assign(new Error(`Baris ${rowIndex + 1} mencocokkan lebih dari satu akun lama.`), { code: 'IMPORT_ACCOUNT_COLLISION', rowIndex });
          }

          const salt = await bcrypt.genSalt(10);
          const hash = await bcrypt.hash(rawPassword, salt);
          const joinedDate = item.joinedDate || new Date().toISOString().split('T')[0];

          if (existing.length > 0) {
            await connection.query(
            `UPDATE users SET
              nim = ?, name = ?, role = ?, avatar = ?, phone = ?, email = ?,
              kejuruan_id = ?, kejuruan_name = ?, status = ?, joined_date = ?,
              login_code = ?, password_hash = ?
             WHERE id = ?`,
            [
              nim,
              item.name.trim(),
              role,
              item.avatar || null,
              item.phone || null,
              internalEmail,
              kejuruanId || null,
              kejuruanName || null,
              item.status || 'active',
              joinedDate,
              code,
              hash,
              existing[0].id,
            ]
            );
            if (role === 'trainee') {
              await enrollInCurrentBatch(connection, String(existing[0].id), kejuruanId || null, kejuruanName || null, joinedDate);
            }
          } else {
            const id = `user-${role}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

            await connection.query(
            `INSERT INTO users (
              id, nim, name, email, role, avatar, phone, kejuruan_id, kejuruan_name,
              status, joined_date, login_code, password_hash
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              id,
              nim,
              item.name.trim(),
              internalEmail,
              role,
              item.avatar || null,
              item.phone || null,
              kejuruanId || null,
              kejuruanName || null,
              item.status || 'active',
              joinedDate,
              code,
              hash,
            ]
            );
            if (role === 'trainee') {
              await enrollInCurrentBatch(connection, id, kejuruanId || null, kejuruanName || null, joinedDate);
            }

            createdUsers.push({
            id,
            nim,
            name: item.name.trim(),
            role,
            kejuruanId: item.kejuruanId || null,
            kejuruanName: item.kejuruanName || null,
            status: item.status || 'active',
            joinedDate,
            loginCode: code,
            password: rawPassword,
            });
            insertedCount++;
          }
        }
        await connection.commit();
      } catch (error: any) {
        await connection.rollback();
        const rowNumber = Number.isInteger(error.rowIndex) ? error.rowIndex + 1 : undefined;
        const message = error.code === 'ER_DUP_ENTRY'
          ? `Impor gagal pada baris ${rowNumber || '?'}: kode login atau NIM sudah digunakan akun lain.`
          : error.code?.startsWith('IMPORT_')
          ? error.message
          : `Gagal mengimpor data ke TiDB${rowNumber ? ` pada baris ${rowNumber}` : ''}. Periksa panjang data dan pastikan kode login atau NIM tidak duplikat.`;
        console.error('[Batch Import Error]', { code: error.code, row: rowNumber, message: error.message });
        return res.status(400).json({ success: false, message, errorCode: error.code || 'BATCH_IMPORT_FAILED' });
      } finally {
        connection.release();
      }

      await scheduleAbsenRecalc();

      return res.json({
        success: true,
        count: processedCount,
        traineeCount,
        mentorCount,
        adminCount,
        message: `Berhasil memproses ${processedCount} akun (${adminCount} Admin, ${mentorCount} Mentor, ${traineeCount} Peserta) di database TiDB. ${insertedCount} akun baru ditambahkan.`,
        createdUsers,
      });
    } catch (error: any) {
      console.error('[Batch Import Error]', { code: error.code, message: error.message });
      return res.status(500).json({ success: false, message: 'Gagal terhubung ke TiDB untuk memproses impor.', errorCode: error.code || 'DATABASE_ERROR' });
    }
  }
);

// 8. Update User (Admins can manage accounts; users can update their own avatar)
app.put(
  '/api/users/:id',
  authenticateToken,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const { name, nim, phone, email, avatar, signatureUrl, kejuruanId, kejuruanName, status, loginCode, password, attendanceStartDate } = req.body;

      const isAdmin = req.user?.role === 'admin';
      const selfEditableFields = ['avatar', 'email', 'signatureUrl'];
      const bodyKeys = Object.keys(req.body || {});
      const isSelfProfileUpdate = req.user?.id === id &&
        bodyKeys.length > 0 &&
        bodyKeys.every(key => selfEditableFields.includes(key));

      if (!isAdmin && !isSelfProfileUpdate) {
        return res.status(403).json({
          success: false,
          message: 'Anda hanya dapat mengubah foto profil, email, dan tanda tangan akun sendiri.',
        });
      }

      const pool = getPool();
      const [existing] = await pool.query<any[]>('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
      if (!existing || existing.length === 0) {
        return res.status(404).json({ success: false, message: 'Pengguna tidak ditemukan.' });
      }

      const normalizeEmail = (value: unknown): string => {
        const text = String(value ?? '').trim().toLowerCase();
        if (!text) return '';
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text : '';
      };
      const nextEmail = email !== undefined ? normalizeEmail(email) : String(existing[0].email || '');
      const placeholderEmail = `${existing[0].login_code || existing[0].nim}@internal.hadirku.id`;

      if (!isAdmin) {
        const emailValue = email !== undefined ? (nextEmail || placeholderEmail) : existing[0].email;
        if (email !== undefined && nextEmail) {
          const [duplicates] = await pool.query<any[]>(
            'SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1',
            [nextEmail, id]
          );
          if (duplicates.length > 0) {
            return res.status(409).json({ success: false, message: 'Email tersebut sudah digunakan akun lain.' });
          }
        }
        await pool.query(
          'UPDATE users SET avatar = ?, email = ?, signature_url = ? WHERE id = ?',
          [
            avatar !== undefined ? avatar : existing[0].avatar,
            emailValue,
            signatureUrl !== undefined ? signatureUrl : existing[0].signature_url,
            id,
          ]
        );
        return res.json({ success: true, message: 'Profil berhasil diperbarui.' });
      }

      if (email !== undefined && nextEmail) {
        const [duplicates] = await pool.query<any[]>(
          'SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1',
          [nextEmail, id]
        );
        if (duplicates.length > 0) {
          return res.status(409).json({ success: false, message: 'Email tersebut sudah digunakan akun lain.' });
        }
      }

      let passwordClause = '';
      const attendanceStartValue = attendanceStartDate !== undefined
        ? (String(attendanceStartDate || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(attendanceStartDate) : null)
        : (existing[0].attendance_start_date || null);
      const params: any[] = [
        name !== undefined ? name : existing[0].name,
        nim !== undefined ? nim : existing[0].nim,
        phone !== undefined ? phone : existing[0].phone,
        email !== undefined ? (nextEmail || placeholderEmail) : existing[0].email,
        avatar !== undefined ? avatar : existing[0].avatar,
        signatureUrl !== undefined ? signatureUrl : existing[0].signature_url,
        kejuruanId !== undefined ? kejuruanId : existing[0].kejuruan_id,
        kejuruanName !== undefined ? kejuruanName : existing[0].kejuruan_name,
        status !== undefined ? status : existing[0].status,
        loginCode !== undefined ? loginCode : existing[0].login_code,
        attendanceStartValue,
      ];

      if (password && password.trim()) {
        const salt = await bcrypt.genSalt(10);
        const hash = await bcrypt.hash(password.trim(), salt);
        passwordClause = ', password_hash = ?';
        params.push(hash);
      }

      params.push(id);

      await pool.query(
        `UPDATE users SET
          name = ?, nim = ?, phone = ?, email = ?, avatar = ?, signature_url = ?, kejuruan_id = ?,
          kejuruan_name = ?, status = ?, login_code = ?, attendance_start_date = ? ${passwordClause}
         WHERE id = ?`,
        params
      );

      if (existing[0].role === 'trainee' && (kejuruanId !== undefined || kejuruanName !== undefined)) {
        const [enrollments] = await pool.query<any[]>(
          'SELECT id FROM batch_enrollments WHERE user_id = ? ORDER BY start_date DESC, created_at DESC LIMIT 1',
          [id]
        );
        if (enrollments.length > 0) {
          await pool.query(
            'UPDATE batch_enrollments SET kejuruan_id = ?, kejuruan_name = ? WHERE id = ?',
            [
              kejuruanId !== undefined ? kejuruanId : existing[0].kejuruan_id,
              kejuruanName !== undefined ? kejuruanName : existing[0].kejuruan_name,
              enrollments[0].id,
            ]
          );
        } else {
          await enrollInCurrentBatch(
            pool,
            String(id),
            kejuruanId !== undefined ? kejuruanId : existing[0].kejuruan_id,
            kejuruanName !== undefined ? kejuruanName : existing[0].kejuruan_name,
            existing[0].joined_date || new Date().toISOString().split('T')[0]
          );
        }
      }

      await scheduleAbsenRecalc();

      return res.json({
        success: true,
        message: 'Data pengguna berhasil diperbarui di TiDB.',
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error.message });
    }
  }
);

// 8b. Per-peserta attendance switch. Batch selesai otomatis menutup presensi,
// admin atau mentor binaan dapat membukanya kembali untuk orang tertentu.
app.patch(
  '/api/users/:id/attendance-access',
  authenticateToken,
  authorizeRoles('admin', 'mentor'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const enabled = req.body?.enabled === true || req.body?.enabled === 1 || req.body?.enabled === '1';
      const pool = getPool();
      const [userRows] = await pool.query<any[]>(
        'SELECT id, role, name, kejuruan_id FROM users WHERE id = ? LIMIT 1',
        [id]
      );
      const target = userRows[0];
      if (!target) {
        return res.status(404).json({ success: false, message: 'Pengguna tidak ditemukan.' });
      }
      if (target.role !== 'trainee') {
        return res.status(400).json({ success: false, message: 'Saklar presensi hanya berlaku untuk peserta magang.' });
      }
      const [enrollmentRows] = await pool.query<any[]>(
        `SELECT be.id, be.kejuruan_id FROM batch_enrollments be
         WHERE be.user_id = ?
         ORDER BY be.start_date DESC, be.created_at DESC, be.id DESC LIMIT 1`,
        [id]
      );
      const enrollment = enrollmentRows[0];
      if (!enrollment) {
        return res.status(404).json({ success: false, message: 'Peserta belum terdaftar pada batch mana pun.' });
      }
      if (req.user?.role === 'mentor') {
        const targetProgram = String(enrollment.kejuruan_id || target.kejuruan_id || '');
        if (String(req.user.kejuruanId || '') !== targetProgram) {
          return res.status(403).json({ success: false, message: 'Mentor hanya dapat mengatur presensi peserta binaannya.' });
        }
      }
      await pool.query('UPDATE batch_enrollments SET attendance_enabled = ? WHERE id = ?', [enabled ? 1 : 0, enrollment.id]);
      return res.json({
        success: true,
        enabled,
        message: enabled
          ? `Presensi ${target.name} berhasil diaktifkan kembali.`
          : `Presensi ${target.name} berhasil dinonaktifkan.`,
      });
    } catch (error: any) {
      console.error('PATCH /api/users/:id/attendance-access error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengubah saklar presensi peserta.' });
    }
  }
);

// 9. Delete User (Admin only, cannot delete Admin)
app.delete(
  '/api/users/:id',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { id } = req.params;
      const pool = getPool();

      const [existing] = await pool.query<any[]>('SELECT id, role, name FROM users WHERE id = ? LIMIT 1', [id]);
      if (!existing || existing.length === 0) {
        return res.status(404).json({ success: false, message: 'Pengguna tidak ditemukan.' });
      }

      if (existing[0].role === 'admin') {
        return res.status(403).json({
          success: false,
          message: 'Akun Administrator utama tidak boleh dihapus dari sistem.',
        });
      }

      await pool.query('DELETE FROM users WHERE id = ?', [id]);
      await scheduleAbsenRecalc();

      return res.json({
        success: true,
        message: `Pengguna ${existing[0].name} (${existing[0].role}) berhasil dihapus dari database TiDB.`,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error.message });
    }
  }
);

// 10. Clear All Users by Role (Admin only: bulk delete trainees, mentors, or both)
app.delete(
  '/api/users/clear/:role',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { role } = req.params;
      const validRoles = ['trainee', 'mentor', 'all'];

      if (!validRoles.includes(role)) {
        return res.status(400).json({
          success: false,
          message: 'Parameter role tidak valid. Pilih "trainee", "mentor", atau "all".',
        });
      }

      const pool = getPool();
      let query = '';
      let roleLabel = '';

      if (role === 'trainee') {
        query = "DELETE FROM users WHERE role = 'trainee'";
        roleLabel = 'Peserta Magang';
      } else if (role === 'mentor') {
        query = "DELETE FROM users WHERE role = 'mentor'";
        roleLabel = 'Instruktur Mentor';
      } else {
        // 'all' deletes both trainees and mentors, but ALWAYS preserves admin
        query = "DELETE FROM users WHERE role IN ('trainee', 'mentor')";
        roleLabel = 'Peserta Magang dan Instruktur Mentor';
      }

      const [result]: any = await pool.query(query);
      const affected = result?.affectedRows || 0;
      await scheduleAbsenRecalc();

      return res.json({
        success: true,
        count: affected,
        message: `Berhasil menghapus ${affected} akun ${roleLabel} dari database TiDB. Akun Administrator tetap aman.`,
      });
    } catch (error: any) {
      console.error('[Clear Users Error]', error);
      return res.status(500).json({
        success: false,
        message: 'Gagal menghapus data dari database TiDB.',
        error: error.message,
      });
    }
  }
);

app.post(
  '/api/users/batch-delete-trainees',
  authenticateToken,
  authorizeRoles('admin'),
  async (req: AuthenticatedRequest, res: Response) => {
    const requestedIds = req.body?.ids;
    if (
      !Array.isArray(requestedIds) ||
      requestedIds.length === 0 ||
      requestedIds.length > 500 ||
      !requestedIds.every(id => typeof id === 'string' && id.trim().length > 0 && id.trim().length <= 64)
    ) {
      return res.status(400).json({ success: false, message: 'Pilih 1 sampai 500 ID peserta yang valid.' });
    }

    try {
      const ids = [...new Set((requestedIds as string[]).map(id => id.trim()))];
      const placeholders = ids.map(() => '?').join(',');
      const [result]: any = await getPool().query(
        `DELETE FROM users WHERE role = 'trainee' AND id IN (${placeholders})`,
        ids
      );
      const count = Number(result?.affectedRows || 0);
      await scheduleAbsenRecalc();
      return res.json({
        success: true,
        count,
        message: `Berhasil menghapus ${count} akun peserta terpilih dari TiDB. Akun admin dan mentor tetap aman.`,
      });
    } catch (error: any) {
      console.error('[Batch Delete Trainees Error]', error);
      return res.status(500).json({ success: false, message: 'Gagal menghapus peserta terpilih dari TiDB.' });
    }
  }
);

app.delete(
  '/api/attendance/reset',
  authenticateToken,
  authorizeRoles('admin'),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const [result]: any = await getPool().query('DELETE FROM attendance_records');
      const count = Number(result?.affectedRows || 0);
      return res.json({
        success: true,
        count,
        message: `Reset presensi berhasil. ${count} catatan presensi dihapus dari TiDB.`,
      });
    } catch (error: any) {
      console.error('[Reset Attendance Error]', error);
      return res.status(500).json({ success: false, count: 0, message: 'Gagal mereset data presensi di TiDB.' });
    }
  }
);

const mapMission = (row: any) => ({
  id: row.id,
  title: row.title,
  description: row.description,
  kejuruanId: row.kejuruan_id,
  kejuruanName: row.kejuruan_name,
  mentorId: row.mentor_id,
  mentorName: row.mentor_name,
  points: Number(row.points),
  difficulty: row.difficulty,
  dueDate: row.due_date,
  createdAt: row.created_at,
  status: row.status,
  category: row.category || undefined,
  submissionGuide: row.submission_guide || undefined,
  autoCertificate: Number(row.auto_certificate) === 1,
  certificateReleaseDate: row.certificate_release_date
    ? (row.certificate_release_date instanceof Date
      ? row.certificate_release_date.toISOString().slice(0, 10)
      : String(row.certificate_release_date).slice(0, 10))
    : undefined,
  certificateTitle: row.certificate_title || undefined,
});

const missionDateTimeText = (value: any) => value instanceof Date
  ? value.toISOString()
  : value ? String(value).replace(' ', 'T') : undefined;

const mentorCanManageProgram = (req: AuthenticatedRequest, kejuruanId: string) => {
  if (req.user?.role !== 'mentor') return req.user?.role === 'admin';
  return String(req.user.kejuruanId || '') === String(kejuruanId);
};

app.get('/api/missions', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const pool = getPool();
    let query = 'SELECT * FROM missions ORDER BY created_at DESC';
    let params: string[] = [];
    if (req.user?.role === 'mentor') {
      query = 'SELECT * FROM missions WHERE mentor_id = ? ORDER BY created_at DESC';
      params = [req.user.id];
    } else if (req.user?.role === 'trainee') {
      query = 'SELECT * FROM missions WHERE kejuruan_id = ? ORDER BY created_at DESC';
      params = [req.user.kejuruanId || ''];
    }
    const [rows] = await pool.query<any[]>(query, params);
    res.json({ success: true, missions: rows.map(mapMission) });
  } catch (err: any) {
    console.error('GET /api/missions error:', err);
    res.status(500).json({ success: false, message: 'Gagal memuat misi kejuruan.' });
  }
});

app.post('/api/missions', authenticateToken, authorizeRoles('mentor'), async (req: AuthenticatedRequest, res) => {
  try {
    const mission = req.body;
    if (!mission?.id || !mission?.title?.trim() || !mission?.description?.trim() || !mission?.kejuruanId || !mission?.kejuruanName) {
      return res.status(400).json({ success: false, message: 'Data misi belum lengkap.' });
    }
    if (!mentorCanManageProgram(req, mission.kejuruanId)) {
      return res.status(403).json({ success: false, message: 'Mentor hanya dapat membuat misi untuk kejuruan yang ditugaskan.' });
    }

    const pool = getPool();
    await pool.query(
      `INSERT INTO missions (id, title, description, kejuruan_id, kejuruan_name, mentor_id, mentor_name, points, difficulty, due_date, created_at, status, category, submission_guide, auto_certificate, certificate_release_date, certificate_title)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [mission.id, mission.title.trim(), mission.description.trim(), mission.kejuruanId, mission.kejuruanName,
        req.user?.id, req.user?.name, Number(mission.points) || 100, mission.difficulty || 'Sedang',
        mission.dueDate || '', mission.createdAt || new Date().toISOString().slice(0, 10),
        mission.status || 'active', mission.category || null, mission.submissionGuide || null,
        mission.autoCertificate ? 1 : 0,
        mission.certificateReleaseDate || null,
        mission.certificateTitle || null]
    );
    res.status(201).json({ success: true, mission: { ...mission, mentorId: req.user?.id, mentorName: req.user?.name } });
  } catch (err: any) {
    console.error('POST /api/missions error:', err);
    res.status(500).json({ success: false, message: 'Gagal menyimpan misi ke database.' });
  }
});

app.post('/api/missions/:id/submissions', authenticateToken, authorizeRoles('trainee'), async (req: AuthenticatedRequest, res) => {
  const connection = await getPool().getConnection();
  try {
    const notes = String(req.body?.notes || '').trim();
    const submissionLink = String(req.body?.submissionLink || '').trim();
    if (!notes) {
      return res.status(400).json({ success: false, message: 'Catatan hasil pengerjaan wajib diisi.' });
    }

    await connection.beginTransaction();
    const [missionRows] = await connection.query<any[]>(
      'SELECT * FROM missions WHERE id = ? LIMIT 1 FOR UPDATE',
      [req.params.id]
    );
    const mission = missionRows[0];
    if (!mission) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Misi tidak ditemukan.' });
    }
    const { date, time } = getJakartaDateTime();
    if (mission.status !== 'active' || String(mission.due_date).slice(0, 10) < date) {
      await connection.query('UPDATE missions SET status = "archived" WHERE id = ?', [mission.id]);
      await connection.commit();
      return res.status(409).json({ success: false, message: 'Batas waktu misi sudah terlewat atau misi telah ditutup.' });
    }
    if (String(mission.kejuruan_id) !== String(req.user?.kejuruanId || '')) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Misi ini tidak ditujukan untuk kejuruan Anda.' });
    }

    // Periksa apakah misi sudah dikerjakan oleh peserta magang mana pun
    const [anyExistingRows] = await connection.query<any[]>(
      `SELECT * FROM mission_submissions
       WHERE mission_id = ?
       LIMIT 1 FOR UPDATE`,
      [mission.id]
    );
    if (anyExistingRows.length > 0) {
      await connection.query('UPDATE missions SET status = "archived" WHERE id = ?', [mission.id]);
      await connection.commit();
      return res.status(409).json({ success: false, message: 'Misi ini sudah dikerjakan oleh peserta magang lain dan telah ditutup.' });
    }

    const submissionId = `sub-${randomUUID()}`;
    const submittedAt = `${date} ${time}`;
    const awardedPoints = Number(mission.points) || 0;

    // Masukkan pengumpulan dengan status 'approved' dan poin langsung otomatis diberikan
    await connection.query(
      `INSERT INTO mission_submissions
       (id, mission_id, mission_title, trainee_id, trainee_name, trainee_nim, trainee_avatar,
        kejuruan_id, kejuruan_name, submission_link, notes, points, submitted_at, status, reviewed_by, reviewed_at, feedback)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 'Sistem', NOW(), 'Poin otomatis diberikan setelah misi dikerjakan.')`,
      [submissionId, mission.id, mission.title, req.user?.id, req.user?.name, req.user?.nim,
        req.user?.avatar || null, mission.kejuruan_id, mission.kejuruan_name,
        submissionLink || null, notes, awardedPoints, submittedAt]
    );
    if (awardedPoints > 0) {
      await connection.query(
        `INSERT IGNORE INTO point_ledger (id, trainee_id, entry_type, reference_id, points_delta)
         SELECT CONCAT('seed-ms-', LEFT(SHA2(CONCAT(?, ':', ?), 256), 32)),
                ?, 'mission_award', ?, ?`,
        [req.user!.id, submissionId, req.user!.id, submissionId, awardedPoints]
      );
    }

    // Misi otomatis ditutup (archived) agar peserta lain tidak dapat mengerjakan
    await connection.query(
      `UPDATE missions SET status = 'archived' WHERE id = ?`,
      [mission.id]
    );

    const [savedRows] = await connection.query<any[]>(
      'SELECT * FROM mission_submissions WHERE id = ? LIMIT 1',
      [submissionId]
    );
    const saved = savedRows[0];
    if (!saved) throw new Error('Pengumpulan tersimpan tetapi gagal dibaca ulang.');
    await connection.commit();
    // Sertifikat apresiasi misi (bila dicentang pada form misi). Rilis mengikuti
    // tanggal yang dijadwalkan; peserta baru dapat mengunduh setelah tanggal itu.
    await issueMissionCertificate(getPool(), submissionId);
    return res.status(201).json({
      success: true,
      message: `Tugas misi berhasil dikirim! Selamat, ${awardedPoints} poin otomatis diberikan ke akun Anda.`,
      submission: {
        id: saved.id,
        missionId: saved.mission_id,
        missionTitle: saved.mission_title,
        traineeId: saved.trainee_id,
        traineeName: saved.trainee_name,
        traineeNim: saved.trainee_nim,
        traineeAvatar: saved.trainee_avatar || '',
        kejuruanId: saved.kejuruan_id || '',
        kejuruanName: saved.kejuruan_name || '',
        submissionLink: saved.submission_link || undefined,
        notes: saved.notes || '',
        points: Number(saved.points),
        submittedAt: missionDateTimeText(saved.submitted_at),
        status: saved.status,
        reviewedBy: saved.reviewed_by || 'Sistem',
        reviewedAt: missionDateTimeText(saved.reviewed_at),
        feedback: saved.feedback || 'Poin otomatis diberikan.',
      },
    });
  } catch (error: any) {
    await connection.rollback();
    console.error('[Mission Submission Error]', error);
    return res.status(500).json({ success: false, message: 'Pengumpulan misi gagal disimpan ke TiDB.' });
  } finally {
    connection.release();
  }
});

app.put('/api/missions/:id', authenticateToken, authorizeRoles('mentor'), async (req: AuthenticatedRequest, res) => {
  try {
    const pool = getPool();
    const today = getJakartaDateTime().date;
    const [rows] = await pool.query<any[]>('SELECT * FROM missions WHERE id = ? LIMIT 1', [req.params.id]);
    const existing = rows[0];
    if (!existing) return res.status(404).json({ success: false, message: 'Misi tidak ditemukan.' });
    if (req.user?.role === 'mentor' && existing.mentor_id !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Anda tidak dapat mengubah misi ini.' });
    }

    const updates = req.body || {};
    const targetKejuruanId = updates.kejuruanId || existing.kejuruan_id;
    if (!mentorCanManageProgram(req, targetKejuruanId)) {
      return res.status(403).json({ success: false, message: 'Mentor hanya dapat membuat misi untuk kejuruan yang ditugaskan.' });
    }
    const targetDueDate = updates.dueDate ?? existing.due_date;
    const targetStatus = existing.status === 'active' && String(targetDueDate).slice(0, 10) < today
      ? 'archived'
      : existing.status;
    await pool.query(
      `UPDATE missions SET title = ?, description = ?, kejuruan_id = ?, kejuruan_name = ?, points = ?, difficulty = ?, due_date = ?, status = ?, category = ?, submission_guide = ?,
        auto_certificate = ?, certificate_release_date = ?, certificate_title = ? WHERE id = ?`,
      [updates.title ?? existing.title, updates.description ?? existing.description, targetKejuruanId,
        updates.kejuruanName ?? existing.kejuruan_name, Number(existing.points),
        updates.difficulty ?? existing.difficulty, updates.dueDate ?? existing.due_date,
        targetStatus, updates.category ?? existing.category,
        updates.submissionGuide ?? existing.submission_guide,
        updates.autoCertificate !== undefined ? (updates.autoCertificate ? 1 : 0) : Number(existing.auto_certificate) === 1 ? 1 : 0,
        updates.certificateReleaseDate !== undefined ? (updates.certificateReleaseDate || null) : (existing.certificate_release_date || null),
        updates.certificateTitle !== undefined ? (updates.certificateTitle || null) : (existing.certificate_title || null),
        req.params.id]
    );
    res.json({ success: true, message: 'Misi berhasil diperbarui.' });
  } catch (err: any) {
    console.error('PUT /api/missions/:id error:', err);
    res.status(500).json({ success: false, message: 'Gagal memperbarui misi.' });
  }
});

app.delete('/api/missions/:id', authenticateToken, authorizeRoles('mentor'), async (req: AuthenticatedRequest, res) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query<any[]>('SELECT * FROM missions WHERE id = ? LIMIT 1', [req.params.id]);
    const mission = rows[0];
    // DELETE is idempotent; a retry after a successful delete stays successful.
    if (!mission) return res.json({ success: true, message: 'Misi sudah dihapus.' });
    if (mission.mentor_id !== req.user?.id) {
      return res.status(403).json({ success: false, message: 'Anda tidak dapat menghapus misi ini.' });
    }
    await pool.query('DELETE FROM missions WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Misi berhasil dihapus.' });
  } catch (err: any) {
    console.error('DELETE /api/missions/:id error:', err);
    res.status(500).json({ success: false, message: 'Gagal menghapus misi.' });
  }
});

app.patch('/api/missions/submissions/:id/review', authenticateToken, authorizeRoles('mentor', 'admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const { status, feedback } = req.body || {};
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status review tidak valid.' });
    }

    const connection = await getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.query<any[]>(
        `SELECT s.id, s.trainee_id, s.status, s.points, m.kejuruan_id, m.points AS mission_points
         FROM mission_submissions s
         JOIN missions m ON m.id = s.mission_id
         WHERE s.id = ? LIMIT 1 FOR UPDATE`,
        [req.params.id]
      );
      const submission = rows[0];
      if (!submission) {
        await connection.rollback();
        return res.status(404).json({ success: false, message: 'Pengumpulan tugas tidak ditemukan.' });
      }
      if (req.user?.role === 'mentor' && String(submission.kejuruan_id || '') !== String(req.user.kejuruanId || '')) {
        await connection.rollback();
        return res.status(403).json({ success: false, message: 'Review hanya dapat dilakukan untuk tugas pada kejuruan Anda.' });
      }
      await connection.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [submission.trainee_id]);
      const awardedPoints = status === 'approved' ? Number(submission.mission_points) : 0;
      let pointDelta = 0;
      if (status !== submission.status) {
        const [ledgerRows] = await connection.query<any[]>(
          'SELECT COALESCE(SUM(points_delta), 0) AS points FROM point_ledger WHERE reference_id = ?',
          [submission.id]
        );
        const previouslyCredited = Number(ledgerRows[0]?.points || 0);
        pointDelta = status === 'approved' ? awardedPoints - previouslyCredited : -previouslyCredited;
      }

      await connection.query(
        `UPDATE mission_submissions
         SET status = ?, points = ?, reviewed_by = ?, reviewed_at = NOW(), feedback = ?
         WHERE id = ?`,
        [status, awardedPoints, String(req.user?.name || 'Mentor').slice(0, 64), String(feedback || '').trim(), req.params.id]
      );
      if (pointDelta !== 0) {
        await connection.query(
          `INSERT INTO point_ledger (id, trainee_id, entry_type, reference_id, points_delta)
           VALUES (?, ?, ?, ?, ?)`,
          [
            randomUUID(),
            String(submission.trainee_id),
            pointDelta > 0 ? 'mission_award' : 'mission_reversal',
            String(submission.id),
            pointDelta,
          ]
        );
      }
      const [savedRows] = await connection.query<any[]>(
        'SELECT * FROM mission_submissions WHERE id = ? LIMIT 1',
        [req.params.id]
      );
      const saved = savedRows[0];
      if (!saved) throw new Error('Review tersimpan tetapi hasilnya gagal dibaca ulang.');
      await connection.commit();
      const missionNotes = String(feedback || '').trim();
      // Best-effort: simpan notifikasi in-app supaya hasil review terlihat di aplikasi juga.
      let missionReviewNotificationSaved = false;
      try {
        const savedInbox = await createInboxNotification(getPool(), {
          id: `mission-${saved.id}`,
          userId: String(saved.trainee_id || ''),
          title: status === 'approved' ? 'Tugas misi disetujui' : 'Tugas misi ditolak',
          body: status === 'approved'
            ? `Tugas "${saved.mission_title}" disetujui oleh ${req.user?.name || 'mentor'}${awardedPoints > 0 ? ` (+${awardedPoints} poin)` : ''}.`
            : `Tugas "${saved.mission_title}" ditolak.${missionNotes ? ` Catatan: ${missionNotes}` : ''}`,
          tone: status === 'approved' ? 'success' : 'warning',
          tab: 'misi',
          payload: { submissionId: String(saved.id), status },
        });
        missionReviewNotificationSaved = Boolean(savedInbox);
      } catch (notifyError) {
        console.warn('[Mission] Gagal menyimpan notifikasi review misi:', notifyError);
      }
      if (missionReviewNotificationSaved) {
        await sendPushToUser(String(saved.trainee_id || ''), {
          title: status === 'approved' ? 'Tugas misi disetujui' : 'Tugas misi ditolak',
          body: status === 'approved'
            ? `Tugas "${saved.mission_title}" disetujui oleh ${req.user?.name || 'mentor'}${awardedPoints > 0 ? ` (+${awardedPoints} poin)` : ''}.`
            : `Tugas "${saved.mission_title}" ditolak.${missionNotes ? ` Catatan: ${missionNotes}` : ''}`,
          url: '/?tab=misi',
          tag: `mission-${saved.id}`,
        });
      }
      if (status === 'approved') {
        await issueMissionCertificate(getPool(), String(saved.id), { id: req.user?.id, name: req.user?.name });
      }
      return res.json({
        success: true,
        message: 'Review tugas berhasil disimpan ke TiDB.',
        submission: {
          id: saved.id,
          missionId: saved.mission_id,
          missionTitle: saved.mission_title,
          traineeId: saved.trainee_id,
          traineeName: saved.trainee_name,
          traineeNim: saved.trainee_nim,
          traineeAvatar: saved.trainee_avatar || '',
          kejuruanId: saved.kejuruan_id || '',
          kejuruanName: saved.kejuruan_name || '',
          submissionLink: saved.submission_link || undefined,
          notes: saved.notes || '',
          points: Number(saved.points),
          submittedAt: missionDateTimeText(saved.submitted_at),
          status: saved.status,
          reviewedBy: saved.reviewed_by || undefined,
          reviewedAt: missionDateTimeText(saved.reviewed_at),
          feedback: saved.feedback || undefined,
        },
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error: any) {
    console.error('[Mission Review Error]', error);
    return res.status(500).json({ success: false, message: 'Review tugas gagal disimpan ke TiDB.' });
  }
});

app.patch('/api/missions/submissions/:id/cancel-approval', authenticateToken, authorizeRoles('admin'), async (req: AuthenticatedRequest, res) => {
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if (!reason) {
    return res.status(400).json({ success: false, message: 'Alasan pembatalan persetujuan wajib diisi.' });
  }
  let connection: PoolConnection | undefined;
  try {
    connection = await getPool().getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query<any[]>(
      `SELECT s.id, s.trainee_id, s.status, s.mission_title, s.points
         FROM mission_submissions s WHERE s.id = ? LIMIT 1 FOR UPDATE`,
      [req.params.id]
    );
    const submission = rows[0];
    if (!submission) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Pengumpulan tugas tidak ditemukan.' });
    }
    if (!['approved', 'rejected'].includes(String(submission.status))) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Hanya tugas yang sudah disetujui/ditolak yang dapat dibatalkan persetujuannya.' });
    }

    const [ledgerRows] = await connection.query<any[]>(
      'SELECT COALESCE(SUM(points_delta), 0) AS points FROM point_ledger WHERE reference_id = ?',
      [submission.id]
    );
    const credited = Number(ledgerRows[0]?.points || 0);
    const note = `[Persetujuan dibatalkan admin] ${reason}`;
    await connection.query(
      `UPDATE mission_submissions
          SET status = 'pending', points = 0, reviewed_by = NULL, reviewed_at = NULL,
              feedback = ?, cancelled_at = NOW(), cancel_reason = ?
        WHERE id = ?`,
      [note, reason, submission.id]
    );
    if (credited !== 0) {
      await connection.query(
        `INSERT INTO point_ledger (id, trainee_id, entry_type, reference_id, points_delta)
         VALUES (?, ?, 'mission_reversal', ?, ?)`,
        [randomUUID(), String(submission.trainee_id), String(submission.id), -credited]
      );
    }
    await connection.query(
      `UPDATE internship_certificates
          SET status = 'revoked', cancelled_at = NOW(), cancel_reason = ?
        WHERE submission_id = ? AND status <> 'revoked'`,
      [reason, submission.id]
    );
    await connection.commit();

    const title = 'Persetujuan tugas dibatalkan';
    const body = `Tugas "${String(submission.mission_title || 'Misi')}" dikembalikan ke status menunggu oleh ${req.user?.name || 'admin'}. Alasan: ${reason}`;
    await sendPushToUser(String(submission.trainee_id), {
      title, body, url: '/?tab=misi', tag: `mission-${submission.id}-cancel-approval`,
    }).catch((pushError) => console.warn('[Mission] Push cancel-approval gagal:', pushError));
    await createInboxNotification(getPool(), {
      userId: String(submission.trainee_id), title, body, tone: 'warning', tab: 'misi',
      payload: { submissionId: String(submission.id), reason },
    });
    return res.json({ success: true, message: 'Persetujuan tugas berhasil dibatalkan.', submissionId: String(submission.id) });
  } catch (error: any) {
    if (connection) await connection.rollback();
    console.error('[Mission Cancel Approval Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal membatalkan persetujuan tugas.', error: error.message });
  } finally {
    connection?.release();
  }
});

// Lampiran surat izin/sakit disimpan langsung di database sistem (LONGBLOB)
// dan disajikan kembali melalui API internal. Tidak lagi bergantung pada
// tautan Google Drive atau penyimpanan eksternal.
const LEAVE_ATTACHMENT_MAX_BYTES = 2.5 * 1024 * 1024;
const LEAVE_ATTACHMENT_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};
const LEAVE_ATTACHMENT_URL_PREFIX = '/api/leaves/attachments/';

app.post('/api/leaves/attachments', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const { fileName, mimeType, dataBase64 } = req.body || {};
    const mime = String(mimeType || '').trim().toLowerCase();
    const extension = LEAVE_ATTACHMENT_MIME_EXT[mime];
    if (!extension) {
      return res.status(400).json({ success: false, message: 'Format surat harus JPG, PNG, WEBP, atau PDF.' });
    }
    if (typeof dataBase64 !== 'string' || !dataBase64.trim()) {
      return res.status(400).json({ success: false, message: 'Isi berkas surat tidak ditemukan.' });
    }
    const base64Body = dataBase64.includes(',') ? dataBase64.slice(dataBase64.indexOf(',') + 1) : dataBase64;
    const fileBuffer = Buffer.from(base64Body, 'base64');
    if (!fileBuffer.length) {
      return res.status(400).json({ success: false, message: 'Berkas surat kosong atau tidak valid.' });
    }
    if (fileBuffer.length > LEAVE_ATTACHMENT_MAX_BYTES) {
      return res.status(413).json({ success: false, message: 'Ukuran surat maksimal 2,5 MB.' });
    }
    // Kompresi ulang gambar di server bila klien mengirim gambar besar.
    const optimized = await compressImageBuffer(fileBuffer, mime, {
      maxDimension: 1600,
      quality: 0.8,
      maxBytes: 500 * 1024,
    });
    const storedBuffer = optimized.buffer;
    const storedMime = optimized.mimeType;
    const storedExtension = optimized.extension || extension;

    const id = randomUUID();
    const fallbackName = `surat.${storedExtension}`;
    const safeName = String(fileName || fallbackName)
      .replace(/[^\w.\-() ]+/g, '_')
      .trim()
      .slice(0, 200) || fallbackName;

    await getPool().query(
      `INSERT INTO leave_attachments (id, uploaded_by, file_name, mime_type, file_size, file_data)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, req.user!.id, safeName, storedMime, storedBuffer.length, storedBuffer]
    );

    return res.json({
      success: true,
      url: `${LEAVE_ATTACHMENT_URL_PREFIX}${id}`,
      name: safeName,
      size: storedBuffer.length,
      message: 'Surat berhasil diunggah ke sistem.',
    });
  } catch (error: any) {
    console.error('[Leave Attachment Upload Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal menyimpan surat ke sistem.', error: error.message });
  }
});

app.get('/api/leaves/attachments/:id', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const [rows] = await getPool().query<any[]>(
      'SELECT uploaded_by, file_name, mime_type, file_data FROM leave_attachments WHERE id = ?',
      [req.params.id]
    );
    const row = rows[0];
    if (!row) {
      return res.status(404).json({ success: false, message: 'Surat tidak ditemukan.' });
    }
    if (req.user?.role === 'trainee' && row.uploaded_by !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Anda tidak memiliki akses ke surat ini.' });
    }
    const fileBuffer = Buffer.isBuffer(row.file_data) ? row.file_data : Buffer.from(row.file_data || '');
    res.setHeader('Content-Type', String(row.mime_type || 'application/octet-stream'));
    res.setHeader('Content-Length', String(fileBuffer.length));
    // Content-Disposition pada respons inline membuat Chromium membuang isi
    // berkas (fetch menjadi 204 kosong), jadi hanya dikirim saat minta unduh.
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(String(row.file_name || 'surat'))}`);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.send(fileBuffer);
  } catch (error: any) {
    console.error('[Leave Attachment Fetch Error]', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat surat dari sistem.' });
  }
});

// Leave requests: the attachment is a share URL stored as text in TiDB.

// Normalisasi tanggal dari DB (mysql2 mengembalikan DATE/DATETIME sebagai objek
// Date) menjadi string "YYYY-MM-DD" / "YYYY-MM-DD HH:mm:ss" sebelum dikirim JSON.
const leaveDateText = (value: any) => value instanceof Date ? value.toISOString().slice(0, 10) : value ? String(value).slice(0, 10) : '';
const leaveDateTimeText = (value: any) => value instanceof Date ? value.toISOString().replace('T', ' ').slice(0, 19) : value ? String(value).replace('T', ' ').slice(0, 19) : undefined;

const mapLeaveLog = (row: any) => ({
  id: row.id,
  leaveRequestId: row.leave_request_id,
  actorId: row.actor_id || undefined,
  actorName: row.actor_name || undefined,
  actorRole: row.actor_role || undefined,
  action: row.action,
  fromStatus: row.from_status || undefined,
  toStatus: row.to_status || undefined,
  details: row.details && typeof row.details === 'string' ? (() => { try { return JSON.parse(row.details); } catch { return row.details; } })() : (row.details || undefined),
  createdAt: leaveDateTimeText(row.created_at),
});

const mapLeaveRequest = (row: any) => ({
  id: row.id,
  userId: row.user_id,
  userName: row.user_name,
  userNim: row.user_nim,
  kejuruanId: row.kejuruan_id,
  kejuruanName: row.kejuruan_name,
  type: row.request_type,
  startDate: leaveDateText(row.start_date),
  endDate: leaveDateText(row.end_date),
  daysCount: Number(row.days_count),
  reason: row.reason,
  attachmentName: row.attachment_name || undefined,
  attachmentUrl: row.attachment_url,
  attachmentPublicId: row.attachment_public_id || undefined,
  halfDay: Boolean(Number(row.half_day || 0)),
  halfDaySession: row.half_day_session || undefined,
  status: row.status,
  submittedAt: leaveDateTimeText(row.submitted_at),
  reviewedBy: row.reviewed_by || undefined,
  reviewedAt: leaveDateTimeText(row.reviewed_at),
  reviewNotes: row.review_notes || undefined,
});

const mapLeaveConflictRequest = (row: any) => ({
  id: String(row.id),
  type: row.request_type as 'izin' | 'sakit',
  startDate: leaveDateText(row.start_date),
  endDate: leaveDateText(row.end_date),
  daysCount: Number(row.days_count),
  reason: String(row.reason || ''),
  status: row.status as 'pending' | 'approved' | 'rejected' | 'cancelled',
  submittedAt: leaveDateTimeText(row.submitted_at),
});

const insertLeaveLog = async (
  pool: any,
  log: { leaveRequestId: string; actorId?: string; actorName?: string; actorRole?: string; action: string; fromStatus?: string; toStatus?: string; details?: any }
) => {
  const id = `llog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = new Date().toISOString();
  await pool.query(
    `INSERT INTO leave_request_logs (id, leave_request_id, actor_id, actor_name, actor_role, action, from_status, to_status, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, log.leaveRequestId, log.actorId || null, log.actorName || null, log.actorRole || null, log.action, log.fromStatus || null, log.toStatus || null, log.details ? JSON.stringify(log.details) : null, createdAt]
  );
  return { id, createdAt };
};

const dayTimestamp = (value: string): number => Date.parse(`${String(value || '').slice(0, 10)}T00:00:00Z`);
const isWorkdayTimestamp = (timestamp: number): boolean => {
  const day = new Date(timestamp).getUTCDay();
  return day !== 0 && day !== 6;
};
const countLeaveWorkdays = (startDate: string, endDate: string, halfDay: boolean): number => {
  if (halfDay) {
    const date = dayTimestamp(startDate);
    return Number.isFinite(date) && isWorkdayTimestamp(date) ? 0.5 : 0;
  }
  const start = dayTimestamp(startDate);
  const end = dayTimestamp(endDate);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  let total = 0;
  for (let cursor = start, guard = 0; cursor <= end && guard < 400; cursor += 86_400_000, guard += 1) {
    if (isWorkdayTimestamp(cursor)) total += 1;
  }
  return total;
};
const countLeaveWorkdaysInMonth = (
  startDate: string,
  endDate: string,
  halfDay: boolean,
  year: number,
  month: number
): number => {
  const monthStart = Date.UTC(year, month - 1, 1);
  const monthEnd = Date.UTC(year, month, 0);
  if (halfDay) {
    const date = dayTimestamp(startDate);
    return Number.isFinite(date) && date >= monthStart && date <= monthEnd && isWorkdayTimestamp(date) ? 0.5 : 0;
  }
  const start = Math.max(dayTimestamp(startDate), monthStart);
  const end = Math.min(dayTimestamp(endDate), monthEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  let total = 0;
  for (let cursor = start, guard = 0; cursor <= end && guard < 400; cursor += 86_400_000, guard += 1) {
    if (isWorkdayTimestamp(cursor)) total += 1;
  }
  return total;
};

const normalizeLeaveReason = (value: string): string =>
  String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

const formatLeaveRangeLabel = (startDate: string, endDate: string): string => {
  const start = String(startDate || '').slice(0, 10);
  const end = String(endDate || '').slice(0, 10);
  return end && end !== start ? `${start} s/d ${end}` : start;
};

type LeaveConflictCode =
  | 'ACTIVE_PENDING_EXISTS'
  | 'ACTIVE_PENDING_OVERLAP'
  | 'APPROVED_OVERLAP'
  | 'DUPLICATE_PENDING_CONTENT';

const pickLeaveConflict = (
  rows: any[],
  params: { startDate: string; endDate: string; reason: string; type: 'izin' | 'sakit'; blockAnyPending?: boolean }
): { code: LeaveConflictCode; message: string; existing: any } | null => {
  const start = String(params.startDate).slice(0, 10);
  const end = String(params.endDate).slice(0, 10);
  const normalizedReason = normalizeLeaveReason(params.reason);

  const active = [...rows].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
    return String(b.submitted_at || '').localeCompare(String(a.submitted_at || ''));
  });

  for (const existing of active) {
    const existingStart = leaveDateText(existing.start_date);
    const existingEnd = leaveDateText(existing.end_date);
    const overlap = !(existingEnd < start || existingStart > end);
    const jenisLabel = existing.request_type === 'sakit' ? 'sakit' : 'izin';
    const rangeLabel = formatLeaveRangeLabel(existingStart, existingEnd);
    if (overlap) {
      if (existing.status === 'pending') {
        return {
          code: 'ACTIVE_PENDING_OVERLAP',
          existing,
          message: `Anda sudah memiliki pengajuan ${jenisLabel} berstatus menunggu verifikasi pada ${rangeLabel}. Ubah pengajuan yang sudah ada daripada membuat pengajuan baru.`,
        };
      }
      return {
        code: 'APPROVED_OVERLAP',
        existing,
        message: `Anda sudah memiliki pengajuan ${jenisLabel} yang telah disetujui pada ${rangeLabel}. Hubungi mentor/admin jika perlu perubahan.`,
      };
    }
  }

  for (const existing of active) {
    if (existing.status !== 'pending') continue;
    const jenisLabel = existing.request_type === 'sakit' ? 'sakit' : 'izin';
    const rangeLabel = formatLeaveRangeLabel(leaveDateText(existing.start_date), leaveDateText(existing.end_date));
    if (normalizedReason && existing.request_type === params.type && normalizeLeaveReason(existing.reason) === normalizedReason) {
      return {
        code: 'DUPLICATE_PENDING_CONTENT',
        existing,
        message: `Anda sudah memiliki pengajuan ${jenisLabel} dengan alasan serupa yang masih menunggu verifikasi (${rangeLabel}). Silakan ubah pengajuan tersebut daripada membuat pengajuan ganda.`,
      };
    }
  }

  if (params.blockAnyPending) {
    const pending = active.find(row => row.status === 'pending');
    if (pending) {
      const jenisLabel = pending.request_type === 'sakit' ? 'sakit' : 'izin';
      const rangeLabel = formatLeaveRangeLabel(leaveDateText(pending.start_date), leaveDateText(pending.end_date));
      return {
        code: 'ACTIVE_PENDING_EXISTS',
        existing: pending,
        message: `Anda masih memiliki pengajuan ${jenisLabel} berstatus menunggu verifikasi (${rangeLabel}). Selesaikan, ubah, atau batalkan pengajuan tersebut sebelum membuat pengajuan baru.`,
      };
    }
  }

  return null;
};

app.get('/api/leaves', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const pool = getPool();
    let query = 'SELECT * FROM leave_requests ORDER BY created_at DESC';
    let params: string[] = [];
    if (req.user?.role === 'trainee') {
      query = 'SELECT * FROM leave_requests WHERE user_id = ? ORDER BY created_at DESC';
      params = [req.user.id];
    } else if (req.user?.role === 'mentor') {
      query = 'SELECT * FROM leave_requests WHERE kejuruan_id = ? ORDER BY created_at DESC';
      params = [req.user.kejuruanId || ''];
    }
    const [rows] = await pool.query<any[]>(query, params);
    const requests = rows.map(mapLeaveRequest);
    if (requests.length > 0) {
      const ids = requests.map((r: any) => r.id);
      const placeholders = ids.map(() => '?').join(',');
      try {
        const [logRows] = await pool.query<any[]>(
          `SELECT * FROM leave_request_logs WHERE leave_request_id IN (${placeholders}) ORDER BY created_at ASC`,
          ids
        );
        const logsByRequest = new Map<string, any[]>();
        logRows.forEach((row: any) => {
          const key = String(row.leave_request_id);
          const list = logsByRequest.get(key) || [];
          list.push(mapLeaveLog(row));
          logsByRequest.set(key, list);
        });
        requests.forEach((r: any) => { r.logs = logsByRequest.get(r.id) || []; });
      } catch {
        requests.forEach((r: any) => { r.logs = []; });
      }
    }
    return res.json({ success: true, requests });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal memuat pengajuan izin dari TiDB.', error: error.message });
  }
});

app.post('/api/leaves', authenticateToken, authorizeRoles('trainee'), async (req: AuthenticatedRequest, res) => {
  let connection: PoolConnection | null = null;
  let transactionOpen = false;
  try {
    const {
      type, startDate, endDate, reason, attachmentUrl, attachmentName, attachmentPublicId,
      halfDay, halfDaySession,
    } = req.body || {};
    if (!['izin', 'sakit'].includes(type) || !/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(endDate || '') || !String(reason || '').trim()) {
      return res.status(400).json({ success: false, message: 'Kategori, rentang tanggal, dan alasan wajib diisi.' });
    }
    const rawAttachmentUrl = String(attachmentUrl || '').trim();
    const internalAttachmentMatch = rawAttachmentUrl.match(/^\/api\/leaves\/attachments\/([A-Za-z0-9-]+)$/);
    let attachmentHref = '';
    if (internalAttachmentMatch) {
      attachmentHref = rawAttachmentUrl;
    } else {
      try {
        const attachment = new URL(rawAttachmentUrl);
        if (!['http:', 'https:'].includes(attachment.protocol) || attachment.href.length > 2048) throw new Error('Invalid URL');
        attachmentHref = attachment.href;
      } catch {
        return res.status(400).json({ success: false, message: 'Unggah surat izin/sakit terlebih dahulu (JPG, PNG, WEBP, atau PDF, maksimal 2,5 MB).' });
      }
    }
    const start = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) {
      return res.status(400).json({ success: false, message: 'Rentang tanggal pengajuan tidak valid.' });
    }

    const isHalfDay = halfDay === true || halfDay === 'true' || Number(halfDay) === 1;
    const session = isHalfDay ? String(halfDaySession || '') : '';
    if (isHalfDay && !['pagi', 'siang'].includes(session)) {
      return res.status(400).json({ success: false, message: 'Pilih sesi izin setengah hari: pagi atau siang.' });
    }
    if (isHalfDay && startDate !== endDate) {
      return res.status(400).json({ success: false, message: 'Izin setengah hari hanya berlaku untuk satu tanggal.' });
    }
    const daysCount = countLeaveWorkdays(startDate, endDate, isHalfDay);
    if (daysCount <= 0) {
      return res.status(400).json({ success: false, message: 'Rentang tanggal yang dipilih tidak memiliki hari kerja (Senin-Jumat).' });
    }

    const user = req.user!;
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionOpen = true;
    // Kunci baris pengguna: serialisasi pembuatan pengajuan agar dua request
    // bersamaan tidak dapat membuat dua tiket aktif (anti-double).
    await connection.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [user.id]);
    const [activeRows] = await connection.query<any[]>(
      `SELECT id, request_type, start_date, end_date, status, reason, days_count, submitted_at
       FROM leave_requests
       WHERE user_id = ? AND status IN ('pending','approved')
       ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, submitted_at DESC
       FOR UPDATE`,
      [user.id]
    );
    const conflict = pickLeaveConflict(activeRows, {
      startDate,
      endDate,
      reason: String(reason).trim(),
      type,
      blockAnyPending: true,
    });
    if (conflict) {
      return res.status(409).json({
        success: false,
        code: conflict.code,
        message: conflict.message,
        existingRequest: mapLeaveConflictRequest(conflict.existing),
      });
    }
    if (internalAttachmentMatch) {
      const [attachmentRows] = await connection.query<any[]>(
        'SELECT id FROM leave_attachments WHERE id = ? LIMIT 1',
        [internalAttachmentMatch[1]]
      );
      if (!attachmentRows.length) {
        return res.status(400).json({ success: false, message: 'Surat tidak ditemukan di sistem. Silakan unggah ulang.' });
      }
    }
    const [settingRows] = await connection.query<any[]>(
      'SELECT max_leave_days_per_month FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
    );
    const rawMax = Number(settingRows[0]?.max_leave_days_per_month ?? 3);
    const maxLeaveDaysPerMonth = Number.isFinite(rawMax) ? Math.min(31, Math.max(0, Math.floor(rawMax))) : 3;
    const [year, month] = startDate.split('-').map(Number);
    const monthStartDate = `${startDate.slice(0, 7)}-01`;
    const monthEndDate = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const requestedDaysInMonth = countLeaveWorkdaysInMonth(startDate, endDate, isHalfDay, year, month);
    let usedDays = 0;
    let warning: string | undefined;
    if (maxLeaveDaysPerMonth > 0) {
      const [existingRows] = await connection.query<any[]>(
        `SELECT start_date, end_date, half_day FROM leave_requests
         WHERE user_id = ? AND status IN ('approved','pending')
           AND end_date >= ? AND start_date <= ?`,
        [user.id, monthStartDate, monthEndDate]
      );
      usedDays = Math.round(existingRows.reduce((total: number, row: any) => total + countLeaveWorkdaysInMonth(
        String(row.start_date).slice(0, 10),
        String(row.end_date).slice(0, 10),
        Boolean(Number(row.half_day || 0)),
        year,
        month
      ), 0) * 10) / 10;
      const projected = Math.round((usedDays + requestedDaysInMonth) * 10) / 10;
      if (projected > maxLeaveDaysPerMonth) {
        warning = `Pengajuan ini membuat total izin ${projected} hari, melebihi batas ${maxLeaveDaysPerMonth} hari/bulan.`;
        // Sakit tetap dapat diajukan karena alasan medis; izin biasa dibatasi.
        if (type === 'izin') {
          return res.status(400).json({
            success: false,
            message: `Batas izin bulan ini ${maxLeaveDaysPerMonth} hari. Anda sudah memakai ${usedDays} hari, sehingga pengajuan ${requestedDaysInMonth} hari melebihi kuota. Ajukan sesuai sisa ${Math.max(0, maxLeaveDaysPerMonth - usedDays)} hari atau hubungi mentor.`,
            leaveUsage: { maxDays: maxLeaveDaysPerMonth, usedDays, requestedDays: requestedDaysInMonth },
          });
        }
      } else if (projected >= maxLeaveDaysPerMonth - 1) {
        warning = `Perhatian: total izin bulan ini ${projected} dari ${maxLeaveDaysPerMonth} hari. Sisa kuota ${Math.max(0, maxLeaveDaysPerMonth - projected)} hari.`;
      }
    }

    const id = `leave-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const submittedAt = new Date().toISOString();
    const safeAttachmentName = String(attachmentName || '').trim().slice(0, 255) || null;
    const safePublicId = String(attachmentPublicId || '').trim().slice(0, 255) || null;
    await connection.query(
      `INSERT INTO leave_requests (
        id, user_id, user_name, user_nim, kejuruan_id, kejuruan_name,
        request_type, start_date, end_date, days_count, reason, attachment_name, attachment_url,
        attachment_public_id, half_day, half_day_session, status, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [id, user.id, user.name, user.nim, user.kejuruanId || '', user.kejuruanName || 'Umum', type, startDate, endDate, daysCount, String(reason).trim(), safeAttachmentName, attachmentHref, safePublicId, isHalfDay ? 1 : 0, isHalfDay ? session : null, submittedAt]
    );
    const request = mapLeaveRequest({
      id, user_id: user.id, user_name: user.name, user_nim: user.nim,
      kejuruan_id: user.kejuruanId || '', kejuruan_name: user.kejuruanName || 'Umum',
      request_type: type, start_date: startDate, end_date: endDate, days_count: daysCount,
      reason: String(reason).trim(), attachment_name: safeAttachmentName, attachment_url: attachmentHref,
      attachment_public_id: safePublicId, half_day: isHalfDay ? 1 : 0, half_day_session: isHalfDay ? session : null,
      status: 'pending', submitted_at: submittedAt
    });
    await insertLeaveLog(connection, {
      leaveRequestId: id,
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'created',
      toStatus: 'pending',
      details: { type, startDate, endDate, daysCount, halfDay: isHalfDay, halfDaySession: isHalfDay ? session : null },
    });
    await connection.commit();
    transactionOpen = false;
    return res.status(201).json({
      success: true,
      message: warning
        ? `Pengajuan izin tersimpan di TiDB. ${warning}`
        : 'Pengajuan izin tersimpan di TiDB.',
      warning,
      leaveUsage: { maxDays: maxLeaveDaysPerMonth, usedDays, requestedDays: requestedDaysInMonth },
      request
    });
  } catch (error: any) {
    if (connection && transactionOpen) {
      try { await connection.rollback(); transactionOpen = false; } catch { /* ignore */ }
    }
    return res.status(500).json({ success: false, message: 'Gagal menyimpan pengajuan izin ke TiDB.', error: error.message });
  } finally {
    if (connection) {
      if (transactionOpen) {
        try { await connection.rollback(); } catch { /* ignore */ }
      }
      connection.release();
    }
  }
});

app.patch('/api/leaves/:id/review', authenticateToken, authorizeRoles('mentor', 'admin'), async (req: AuthenticatedRequest, res) => {
  let connection: PoolConnection | null = null;
  let transactionOpen = false;
  try {
    const { status, reviewNotes } = req.body || {};
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status verifikasi tidak valid.' });
    }
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionOpen = true;
    const isMentor = req.user?.role === 'mentor';
    const [rows] = await connection.query<any[]>(
      isMentor
        ? 'SELECT * FROM leave_requests WHERE id = ? AND kejuruan_id = ? LIMIT 1 FOR UPDATE'
        : 'SELECT * FROM leave_requests WHERE id = ? LIMIT 1 FOR UPDATE',
      isMentor ? [req.params.id, req.user?.kejuruanId || ''] : [req.params.id]
    );
    if (!rows.length) {
      return res.status(404).json({
        success: false,
        message: isMentor ? 'Pengajuan izin tidak ditemukan untuk kejuruan Anda.' : 'Pengajuan izin tidak ditemukan.'
      });
    }
    if (rows[0].status !== 'pending') return res.status(409).json({ success: false, message: 'Pengajuan ini sudah diproses.' });
    const reviewedAt = new Date().toISOString();
    const notes = String(reviewNotes || (status === 'approved' ? 'Pengajuan disetujui' : 'Pengajuan ditolak')).slice(0, 2000);
    await connection.query(
      'UPDATE leave_requests SET status = ?, reviewed_by = ?, reviewed_at = ?, review_notes = ? WHERE id = ?',
      [status, req.user?.name || 'Mentor', reviewedAt, notes, req.params.id]
    );
    await insertLeaveLog(connection, {
      leaveRequestId: String(req.params.id),
      actorId: req.user?.id,
      actorName: req.user?.name || 'Mentor',
      actorRole: req.user?.role,
      action: status === 'approved' ? 'approved' : 'rejected',
      fromStatus: String(rows[0].status),
      toStatus: status,
      details: { reviewNotes: notes },
    });
    await connection.commit();
    transactionOpen = false;
    const leaveRow = rows[0] as any;
    const leaveTypeLabel = String(leaveRow.request_type || 'izin');
    const periodStart = String(leaveRow.start_date || '').slice(0, 10);
    const periodEnd = String(leaveRow.end_date || '').slice(0, 10);
    const period = periodStart === periodEnd ? periodStart : `${periodStart} s.d. ${periodEnd}`;
    const customNotes = notes && notes !== 'Pengajuan disetujui' && notes !== 'Pengajuan ditolak' ? notes : '';
    // Best-effort: simpan notifikasi in-app supaya hasil review terlihat di aplikasi juga.
    let leaveReviewNotificationSaved = false;
    try {
      const savedInbox = await createInboxNotification(getPool(), {
        id: `leave-${req.params.id}`,
        userId: String(leaveRow.user_id || ''),
        title: status === 'approved' ? 'Pengajuan izin disetujui' : 'Pengajuan izin ditolak',
        body: status === 'approved'
          ? `Pengajuan ${leaveTypeLabel} ${period} disetujui oleh ${req.user?.name || 'mentor'}.`
          : `Pengajuan ${leaveTypeLabel} ${period} ditolak.${customNotes ? ` Catatan: ${customNotes}` : ''}`,
        tone: status === 'approved' ? 'success' : 'warning',
        tab: 'izin',
        payload: { leaveRequestId: String(req.params.id), status },
      });
      leaveReviewNotificationSaved = Boolean(savedInbox);
    } catch (notifyError) {
      console.warn('[Leave] Gagal menyimpan notifikasi review izin:', notifyError);
    }
    if (leaveReviewNotificationSaved) {
      await sendPushToUser(String(leaveRow.user_id || ''), {
        title: status === 'approved' ? 'Pengajuan izin disetujui' : 'Pengajuan izin ditolak',
        body: status === 'approved'
          ? `Pengajuan ${leaveTypeLabel} ${period} disetujui oleh ${req.user?.name || 'mentor'}.`
          : `Pengajuan ${leaveTypeLabel} ${period} ditolak.${customNotes ? ` Catatan: ${customNotes}` : ''}`,
        url: '/?tab=izin',
        tag: `leave-${req.params.id}`,
      });
    }
    return res.json({
      success: true,
      message: status === 'approved' ? 'Permohonan disetujui.' : 'Permohonan ditolak.',
      request: mapLeaveRequest({ ...rows[0], status, reviewed_by: req.user?.name || 'Mentor', reviewed_at: reviewedAt, review_notes: notes })
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal memproses pengajuan izin di TiDB.', error: error.message });
  } finally {
    if (connection) {
      if (transactionOpen) {
        try { await connection.rollback(); } catch { /* ignore */ }
      }
      connection.release();
    }
  }
});

app.patch('/api/leaves/:id/cancel', authenticateToken, authorizeRoles('trainee'), async (req: AuthenticatedRequest, res) => {
  let connection: PoolConnection | null = null;
  let transactionOpen = false;
  try {
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionOpen = true;
    const [rows] = await connection.query<any[]>('SELECT * FROM leave_requests WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE', [req.params.id, req.user?.id]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'Pengajuan izin tidak ditemukan.' });
    const row = rows[0];
    if (row.status !== 'pending') {
      return res.status(409).json({ success: false, message: 'Hanya pengajuan berstatus menunggu verifikasi yang dapat dibatalkan.' });
    }
    const cancelledAt = new Date().toISOString();
    const note = String(req.body?.reason || 'Dibatalkan oleh peserta').trim().slice(0, 500) || 'Dibatalkan oleh peserta';
    await connection.query(
      'UPDATE leave_requests SET status = ?, review_notes = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?',
      ['cancelled', note, cancelledAt, req.user?.name || 'Peserta', req.params.id]
    );
    await insertLeaveLog(connection, {
      leaveRequestId: String(req.params.id),
      actorId: req.user?.id,
      actorName: req.user?.name,
      actorRole: req.user?.role,
      action: 'cancelled',
      fromStatus: 'pending',
      toStatus: 'cancelled',
      details: {
        reason: note,
        before: {
          type: row.request_type,
          startDate: leaveDateText(row.start_date),
          endDate: leaveDateText(row.end_date),
          daysCount: Number(row.days_count),
          reason: row.reason,
          attachmentName: row.attachment_name || null,
          halfDay: Boolean(Number(row.half_day || 0)),
          halfDaySession: row.half_day_session || null,
        },
      },
    });
    await connection.commit();
    transactionOpen = false;
    return res.json({
      success: true,
      message: 'Pengajuan izin berhasil dibatalkan.',
      request: mapLeaveRequest({ ...row, status: 'cancelled', review_notes: note, reviewed_at: cancelledAt, reviewed_by: req.user?.name || 'Peserta' }),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal membatalkan pengajuan izin.', error: error.message });
  } finally {
    if (connection) {
      if (transactionOpen) {
        try { await connection.rollback(); } catch { /* ignore */ }
      }
      connection.release();
    }
  }
});

app.patch('/api/leaves/:id/cancel-approval', authenticateToken, authorizeRoles('admin'), async (req: AuthenticatedRequest, res) => {
  let connection: PoolConnection | null = null;
  let transactionOpen = false;
  try {
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionOpen = true;
    const [rows] = await connection.query<any[]>('SELECT * FROM leave_requests WHERE id = ? LIMIT 1 FOR UPDATE', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'Pengajuan izin tidak ditemukan.' });
    const row = rows[0];
    if (!['approved', 'rejected'].includes(String(row.status))) {
      return res.status(409).json({ success: false, message: 'Hanya pengajuan yang sudah disetujui/ditolak yang dapat dibatalkan persetujuannya.' });
    }
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (!reason) return res.status(400).json({ success: false, message: 'Alasan pembatalan persetujuan wajib diisi.' });
    const cancelledAt = new Date().toISOString();
    const note = `[Persetujuan dibatalkan admin] ${reason}`;
    await connection.query(
      'UPDATE leave_requests SET status = ?, reviewed_by = ?, reviewed_at = ?, review_notes = ? WHERE id = ?',
      ['cancelled', req.user?.name || 'Admin', cancelledAt, note, req.params.id]
    );
    await insertLeaveLog(connection, {
      leaveRequestId: String(req.params.id),
      actorId: req.user?.id,
      actorName: req.user?.name || 'Admin',
      actorRole: req.user?.role,
      action: 'approval_cancelled',
      fromStatus: String(row.status),
      toStatus: 'cancelled',
      details: { reason, cancelledAt },
    });
    await connection.commit();
    transactionOpen = false;
    const leaveTypeLabel = String(row.request_type || 'izin');
    const periodStart = String(row.start_date || '').slice(0, 10);
    const periodEnd = String(row.end_date || '').slice(0, 10);
    const period = periodStart === periodEnd ? periodStart : `${periodStart} s.d. ${periodEnd}`;
    // Best-effort: simpan notifikasi in-app supaya aksi terlihat di aplikasi juga.
    let leaveCancelNotificationSaved = false;
    try {
      const savedInbox = await createInboxNotification(getPool(), {
        id: `leave-${req.params.id}-cancel-approval`,
        userId: String(row.user_id || ''),
        title: 'Persetujuan izin dibatalkan',
        body: `Persetujuan ${leaveTypeLabel} ${period} dibatalkan oleh ${req.user?.name || 'Admin'}. Alasan: ${reason}`,
        tone: 'warning',
        tab: 'izin',
        payload: { leaveRequestId: String(req.params.id), reason },
      });
      leaveCancelNotificationSaved = Boolean(savedInbox);
    } catch (notifyError) {
      console.warn('[Leave] Gagal menyimpan notifikasi cancel-approval izin:', notifyError);
    }
    if (leaveCancelNotificationSaved) {
      await sendPushToUser(String(row.user_id || ''), {
        title: 'Persetujuan izin dibatalkan',
        body: `Persetujuan ${leaveTypeLabel} ${period} dibatalkan oleh ${req.user?.name || 'Admin'}. Alasan: ${reason}`,
        url: '/?tab=izin',
        tag: `leave-${req.params.id}-cancel-approval`,
      });
    }
    return res.json({
      success: true,
      message: 'Persetujuan pengajuan izin berhasil dibatalkan.',
      request: mapLeaveRequest({ ...row, status: 'cancelled', review_notes: note, reviewed_at: cancelledAt, reviewed_by: req.user?.name || 'Admin' }),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal membatalkan persetujuan izin.', error: error.message });
  } finally {
    if (connection) {
      if (transactionOpen) {
        try { await connection.rollback(); } catch { /* ignore */ }
      }
      connection.release();
    }
  }
});

app.put('/api/leaves/:id', authenticateToken, authorizeRoles('trainee'), async (req: AuthenticatedRequest, res) => {
  let connection: PoolConnection | null = null;
  let transactionOpen = false;
  try {
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionOpen = true;
    // Kunci baris pengguna agar perubahan pengajuan tidak balapan dengan
    // pembuatan/peninjauan pengajuan lain untuk peserta yang sama.
    await connection.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user?.id]);
    const [rows] = await connection.query<any[]>('SELECT * FROM leave_requests WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE', [req.params.id, req.user?.id]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'Pengajuan izin tidak ditemukan.' });
    const existing = rows[0];
    if (existing.status !== 'pending') {
      return res.status(409).json({ success: false, message: 'Hanya pengajuan berstatus menunggu verifikasi yang dapat diubah.' });
    }

    const {
      type, startDate, endDate, reason, attachmentUrl, attachmentName, attachmentPublicId,
      halfDay, halfDaySession,
    } = req.body || {};
    if (!['izin', 'sakit'].includes(type) || !/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(endDate || '') || !String(reason || '').trim()) {
      return res.status(400).json({ success: false, message: 'Kategori, rentang tanggal, dan alasan wajib diisi.' });
    }
    const rawAttachmentUrl = String(attachmentUrl || '').trim();
    const internalAttachmentMatch = rawAttachmentUrl.match(/^\/api\/leaves\/attachments\/([A-Za-z0-9-]+)$/);
    let attachmentHref = '';
    if (internalAttachmentMatch) {
      attachmentHref = rawAttachmentUrl;
      const [attachmentRows] = await connection.query<any[]>('SELECT id FROM leave_attachments WHERE id = ? LIMIT 1', [internalAttachmentMatch[1]]);
      if (!attachmentRows.length) return res.status(400).json({ success: false, message: 'Surat tidak ditemukan di sistem. Silakan unggah ulang.' });
    } else {
      try {
        const attachment = new URL(rawAttachmentUrl);
        if (!['http:', 'https:'].includes(attachment.protocol) || attachment.href.length > 2048) throw new Error('Invalid URL');
        attachmentHref = attachment.href;
      } catch {
        return res.status(400).json({ success: false, message: 'Unggah surat izin/sakit terlebih dahulu (JPG, PNG, WEBP, atau PDF, maksimal 2,5 MB).' });
      }
    }

    const isHalfDay = halfDay === true || halfDay === 'true' || Number(halfDay) === 1;
    const session = isHalfDay ? String(halfDaySession || '') : '';
    if (isHalfDay && !['pagi', 'siang'].includes(session)) {
      return res.status(400).json({ success: false, message: 'Pilih sesi izin setengah hari: pagi atau siang.' });
    }
    if (isHalfDay && startDate !== endDate) {
      return res.status(400).json({ success: false, message: 'Izin setengah hari hanya berlaku untuk satu tanggal.' });
    }
    const daysCount = countLeaveWorkdays(startDate, endDate, isHalfDay);
    if (daysCount <= 0) {
      return res.status(400).json({ success: false, message: 'Rentang tanggal yang dipilih tidak memiliki hari kerja (Senin-Jumat).' });
    }

    const [activeRows] = await connection.query<any[]>(
      `SELECT id, request_type, start_date, end_date, status, reason, days_count, submitted_at
       FROM leave_requests
       WHERE user_id = ? AND id <> ? AND status IN ('pending','approved')
       ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, submitted_at DESC
       FOR UPDATE`,
      [req.user?.id, req.params.id]
    );
    const conflict = pickLeaveConflict(activeRows, {
      startDate,
      endDate,
      reason: String(reason).trim(),
      type,
      blockAnyPending: true,
    });
    if (conflict) {
      return res.status(409).json({
        success: false,
        code: conflict.code,
        message: conflict.message,
        existingRequest: mapLeaveConflictRequest(conflict.existing),
      });
    }

    const [settingRows] = await connection.query<any[]>(
      'SELECT max_leave_days_per_month FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
    );
    const rawMax = Number(settingRows[0]?.max_leave_days_per_month ?? 3);
    const maxLeaveDaysPerMonth = Number.isFinite(rawMax) ? Math.min(31, Math.max(0, Math.floor(rawMax))) : 3;
    const [year, month] = startDate.split('-').map(Number);
    const monthStartDate = `${startDate.slice(0, 7)}-01`;
    const monthEndDate = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const requestedDaysInMonth = countLeaveWorkdaysInMonth(startDate, endDate, isHalfDay, year, month);
    if (maxLeaveDaysPerMonth > 0) {
      const [existingRows] = await connection.query<any[]>(
        `SELECT start_date, end_date, half_day FROM leave_requests
         WHERE user_id = ? AND id <> ? AND status IN ('approved','pending')
           AND end_date >= ? AND start_date <= ?`,
        [req.user?.id, req.params.id, monthStartDate, monthEndDate]
      );
      const usedDays = Math.round(existingRows.reduce((total: number, row: any) => total + countLeaveWorkdaysInMonth(
        String(row.start_date).slice(0, 10),
        String(row.end_date).slice(0, 10),
        Boolean(Number(row.half_day || 0)),
        year,
        month
      ), 0) * 10) / 10;
      const projected = Math.round((usedDays + requestedDaysInMonth) * 10) / 10;
      if (projected > maxLeaveDaysPerMonth && type === 'izin') {
        return res.status(400).json({
          success: false,
          message: `Batas izin bulan ini ${maxLeaveDaysPerMonth} hari. Anda sudah memakai ${usedDays} hari, sehingga perubahan ini (${requestedDaysInMonth} hari) melebihi kuota. Sisa ${Math.max(0, maxLeaveDaysPerMonth - usedDays)} hari atau hubungi mentor.`,
          leaveUsage: { maxDays: maxLeaveDaysPerMonth, usedDays, requestedDays: requestedDaysInMonth },
        });
      }
    }

    const safeAttachmentName = String(attachmentName || '').trim().slice(0, 255) || null;
    const safePublicId = String(attachmentPublicId || '').trim().slice(0, 255) || null;
    await connection.query(
      `UPDATE leave_requests
       SET request_type = ?, start_date = ?, end_date = ?, days_count = ?, reason = ?, attachment_name = ?, attachment_url = ?, attachment_public_id = ?, half_day = ?, half_day_session = ?
       WHERE id = ? AND user_id = ? AND status = 'pending'`,
      [type, startDate, endDate, daysCount, String(reason).trim(), safeAttachmentName, attachmentHref, safePublicId, isHalfDay ? 1 : 0, isHalfDay ? session : null, req.params.id, req.user?.id]
    );
    await insertLeaveLog(connection, {
      leaveRequestId: String(req.params.id),
      actorId: req.user?.id,
      actorName: req.user?.name,
      actorRole: req.user?.role,
      action: 'updated',
      fromStatus: 'pending',
      toStatus: 'pending',
      details: {
        before: {
          type: existing.request_type,
          startDate: leaveDateText(existing.start_date),
          endDate: leaveDateText(existing.end_date),
          daysCount: Number(existing.days_count),
          reason: existing.reason,
          attachmentName: existing.attachment_name || null,
          halfDay: Boolean(Number(existing.half_day || 0)),
          halfDaySession: existing.half_day_session || null,
        },
        after: {
          type,
          startDate,
          endDate,
          daysCount,
          reason: String(reason).trim(),
          attachmentName: safeAttachmentName,
          halfDay: isHalfDay,
          halfDaySession: isHalfDay ? session : null,
        },
      },
    });
    const [updatedRows] = await connection.query<any[]>('SELECT * FROM leave_requests WHERE id = ? LIMIT 1', [req.params.id]);
    await connection.commit();
    transactionOpen = false;
    return res.json({ success: true, message: 'Pengajuan izin berhasil diperbarui.', request: mapLeaveRequest(updatedRows[0] || existing) });
  } catch (error: any) {
    if (connection && transactionOpen) {
      try { await connection.rollback(); transactionOpen = false; } catch { /* ignore */ }
    }
    return res.status(500).json({ success: false, message: 'Gagal memperbarui pengajuan izin.', error: error.message });
  } finally {
    if (connection) {
      if (transactionOpen) {
        try { await connection.rollback(); } catch { /* ignore */ }
      }
      connection.release();
    }
  }
});

app.get('/api/leaves/:id/logs', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query<any[]>(
      req.user?.role === 'trainee'
        ? 'SELECT * FROM leave_requests WHERE id = ? AND user_id = ? LIMIT 1'
        : req.user?.role === 'mentor'
          ? 'SELECT * FROM leave_requests WHERE id = ? AND kejuruan_id = ? LIMIT 1'
          : 'SELECT * FROM leave_requests WHERE id = ? LIMIT 1',
      req.user?.role === 'trainee' ? [req.params.id, req.user.id] : req.user?.role === 'mentor' ? [req.params.id, req.user.kejuruanId || ''] : [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Pengajuan izin tidak ditemukan.' });
    const [logRows] = await pool.query<any[]>(
      'SELECT * FROM leave_request_logs WHERE leave_request_id = ? ORDER BY created_at ASC',
      [req.params.id]
    );
    return res.json({ success: true, logs: logRows.map(mapLeaveLog) });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Gagal memuat riwayat perubahan pengajuan.', error: error.message });
  }
});

// Start server
async function startServer() {
  const server = app.listen(PORT, () => {
    console.log(`[Server] Auth & API running on port ${PORT}`);
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[Server Error] Port ${PORT} sedang dipakai proses lain. Hentikan server lama yang memakai port ini, lalu jalankan npm run server lagi.`);
    } else {
      console.error('[Server Error] Gagal membuka HTTP server:', err);
    }
    process.exit(1);
  });

  try {
    const dbConfig = describeDatabaseConfig();
    if (!dbConfig.ok) {
      console.warn(`[Server Warning] Konfigurasi TiDB belum diatur di .env (${dbConfig.missing.join(', ')}). Server tetap berjalan.`);
    } else {
      await initDatabase();
      console.log(`[Server] TiDB connected and 3 Roles seeded: Admin, Mentor, Trainee`);
      await scheduleAbsenRecalc();
      // Pulihkan sertifikat misi yang gagal dibuat sebelum perbaikan query TiDB.
      void backfillMissingMissionCertificates(getPool());
      startCheckoutReminderScheduler();
      startAttendanceAutoCheckoutScheduler();
      startAutoAlphaScheduler();
      startBatchCompletionScheduler();
      startMissionCompletionScheduler();
      startScheduleNotificationScheduler();
    }
  } catch (err) {
    console.error('[Server Warning] Gagal menghubungkan ke TiDB saat startup:', err);
    console.warn(`[Server] Server tetap berjalan pada port ${PORT}.`);
  }
}

export default app;

if (!isVercelRuntime) {
  void startServer();
}
