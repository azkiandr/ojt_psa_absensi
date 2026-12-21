import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { computeLatePenalty, normalizeLatePointPenaltyPerMinute } from './latePenalty.js';

dotenv.config();

export function describeDatabaseConfig(): { ok: boolean; missing: string[] } {
  const splitConfigKeys = [
    'TIDB_HOST',
    'TIDB_PORT',
    'TIDB_USER',
    'TIDB_PASSWORD',
    'TIDB_DATABASE',
  ] as const;
  const hasSplitConfig = splitConfigKeys.some(key => process.env[key]);

  if (hasSplitConfig) {
    const missing = ['TIDB_HOST', 'TIDB_USER', 'TIDB_PASSWORD']
      .filter(key => !process.env[key]);
    return { ok: missing.length === 0, missing };
  }

  if (process.env.DATABASE_URL) {
    return { ok: true, missing: [] };
  }

  return { ok: false, missing: ['TIDB_HOST', 'TIDB_USER', 'TIDB_PASSWORD'] };
}

export async function pingDatabase(): Promise<{ ok: boolean; error?: string }> {
  try {
    const pool = getPool();
    await pool.query('SELECT 1 as connected');
    return { ok: true };
  } catch (error: any) {
    return { ok: false, error: error?.message || String(error) };
  }
}

function getDbConfig() {
  const splitConfigKeys = [
    'TIDB_HOST',
    'TIDB_PORT',
    'TIDB_USER',
    'TIDB_PASSWORD',
    'TIDB_DATABASE',
  ] as const;
  const hasSplitConfig = splitConfigKeys.some(key => process.env[key] !== undefined);

  let host: string;
  let port: number;
  let user: string;
  let password: string;
  let database: string;

  if (hasSplitConfig) {
    const missing = ['TIDB_HOST', 'TIDB_USER', 'TIDB_PASSWORD']
      .filter(key => !process.env[key]);
    if (missing.length) {
      throw new Error(`Konfigurasi TiDB belum lengkap. Variabel wajib: ${missing.join(', ')}.`);
    }

    host = process.env.TIDB_HOST!;
    port = Number(process.env.TIDB_PORT || 4000);
    user = process.env.TIDB_USER!;
    password = process.env.TIDB_PASSWORD!;
    database = process.env.TIDB_DATABASE || 'absensi_db';
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('TIDB_PORT harus berupa nomor port yang valid.');
    }
  } else {
    // Keep DATABASE_URL support for existing deployments. Reserved characters
    // in URL credentials (such as @) must be percent-encoded, e.g. %40.
    const url = new URL(process.env.DATABASE_URL || 'mysql://localhost:3306/test');
    const dbName = url.pathname.replace(/^\//, '');
    host = url.hostname;
    port = parseInt(url.port || '4000', 10);
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
    database = dbName && dbName !== 'sys' ? dbName : 'absensi_db';
  }

  return {
    host,
    port,
    user,
    password,
    database,
    ssl: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
    waitForConnections: true,
    connectionLimit: process.env.VERCEL === '1' ? 1 : 10,
    queueLimit: 0,
    connectTimeout: 12000,
    // Preserve SQL DATE values as YYYY-MM-DD strings. Converting DATE to a JS
    // Date applies the server timezone and can shift attendance to the prior day.
    dateStrings: ['DATE'] as ('DATE' | 'DATETIME' | 'TIMESTAMP')[],
  };
}

let pool: mysql.Pool;

export function getPool(): mysql.Pool {
  if (!pool) {
    pool = mysql.createPool(getDbConfig());
  }
  return pool;
}

export interface DbUser {
  id: string;
  nim: string;
  name: string;
  email: string;
  role: 'admin' | 'mentor' | 'trainee';
  avatar: string;
  phone: string;
  kejuruan_id?: string;
  kejuruan_name?: string;
  status: 'active' | 'inactive';
  joined_date: string;
  login_code: string;
  signature_url?: string | null;
  no_absen?: string | null;
  password_hash: string;
}

export async function ensureDatabaseExists() {
  const dbConfig = getDbConfig();
  if (!/^[a-zA-Z0-9_]+$/.test(dbConfig.database)) {
    throw new Error('Nama database hanya boleh berisi huruf, angka, dan garis bawah.');
  }
  const { database, ...serverConfig } = dbConfig;
  const serverConnection = await mysql.createConnection(serverConfig);
  try {
    await serverConnection.query(
      `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await serverConnection.end();
  }
}

/**
 * Samakan penalti keterlambatan pada record lama dengan tarif terbaru admin,
 * supaya riwayat keterlambatan sebelum fitur ini ada ikut terpotong di Hall of Fame.
 */
async function backfillLatePenalties(p: mysql.Pool) {
  try {
    const [settingRows] = await p.query<any[]>(
      'SELECT late_limit_time, late_point_penalty_per_minute FROM attendance_settings ORDER BY updated_at DESC LIMIT 1'
    );
    const setting = settingRows[0];
    const penaltySettings = {
      lateLimitTime: setting?.late_limit_time ? String(setting.late_limit_time) : '09:00',
      latePointPenaltyPerMinute: normalizeLatePointPenaltyPerMinute(setting?.late_point_penalty_per_minute),
    };
    const [rows] = await p.query<any[]>(
      `SELECT a.id, COALESCE(u.role, a.user_role) AS role, a.check_in_time, a.late_minutes, a.late_penalty_points
         FROM attendance_records a
         LEFT JOIN users u ON u.id = a.user_id
        WHERE a.status = 'terlambat' AND a.check_in_time IS NOT NULL`
    );
    let updated = 0;
    for (const row of rows) {
      const penalty = computeLatePenalty(penaltySettings, {
        role: row.role,
        status: 'terlambat',
        checkInTime: row.check_in_time,
      });
      if (penalty.lateMinutes === Number(row.late_minutes || 0) &&
          penalty.latePenaltyPoints === Number(row.late_penalty_points || 0)) {
        continue;
      }
      await p.query(
        'UPDATE attendance_records SET late_minutes = ?, late_penalty_points = ? WHERE id = ?',
        [penalty.lateMinutes, penalty.latePenaltyPoints, row.id]
      );
      updated += 1;
    }
    if (updated) {
      console.log(`[TiDB] Penalti keterlambatan riwayat lama diperbarui pada ${updated} record presensi.`);
    }
  } catch (error: any) {
    console.warn('[TiDB] Backfill penalti keterlambatan dilewati:', error?.message || error);
  }
}

export async function initDatabase() {
  const dbConfig = describeDatabaseConfig();
  if (!dbConfig.ok) {
    console.warn(`[TiDB Warning] Konfigurasi TiDB belum diatur di .env (missing: ${dbConfig.missing.join(', ')}). Inisialisasi database dilewati.`);
    return;
  }
  const { database } = getDbConfig();
  const p = getPool();
  console.log(`[TiDB] Memeriksa tabel aplikasi pada database ${database}...`);

  const tableMigrations = [
    `
    CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(64) PRIMARY KEY,
      nim CHAR(8) NOT NULL UNIQUE,
      name VARCHAR(128) NOT NULL,
      email VARCHAR(128) NOT NULL UNIQUE,
      role ENUM('admin', 'mentor', 'trainee') NOT NULL,
      avatar TEXT,
      phone VARCHAR(32),
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      status ENUM('active', 'inactive') DEFAULT 'active',
      joined_date VARCHAR(32),
      login_code CHAR(8) NOT NULL UNIQUE,
      signature_url TEXT NULL,
      no_absen VARCHAR(16),
      password_hash VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS batches (
      id VARCHAR(64) PRIMARY KEY,
      code VARCHAR(64) NOT NULL UNIQUE,
      name VARCHAR(128) NOT NULL,
      start_date DATE,
      end_date DATE,
      status ENUM('planned','aktif','selesai','keluar') NOT NULL DEFAULT 'planned',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_batches_status_dates (status, start_date, end_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS batch_enrollments (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      batch_id VARCHAR(64) NOT NULL,
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      status ENUM('active','graduated','withdrawn') NOT NULL DEFAULT 'active',
      start_date DATE NOT NULL,
      end_date DATE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_batch_enrollment_user_batch (user_id, batch_id),
      INDEX idx_batch_enrollments_user_dates (user_id, start_date, created_at),
      INDEX idx_batch_enrollments_batch_status (batch_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS kejuruan (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      code VARCHAR(64) NOT NULL,
      category VARCHAR(128) NOT NULL,
      color VARCHAR(16) NOT NULL,
      description TEXT,
      mentor_id VARCHAR(64),
      mentor_name VARCHAR(128),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_kejuruan_code (code),
      INDEX idx_kejuruan_mentor (mentor_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS attendance_records (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      user_name VARCHAR(128) NOT NULL,
      user_nim VARCHAR(64) NOT NULL,
      user_role ENUM('admin','mentor','trainee') NOT NULL DEFAULT 'trainee',
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      attendance_date DATE NOT NULL,
      check_in_time TIME,
      check_out_time TIME,
      work_mode ENUM('WFO','WFH','WFA') NULL,
      status ENUM('hadir','terlambat','izin','sakit','alpha') NOT NULL,
      verification_status ENUM('pending','verified','rejected') NOT NULL DEFAULT 'pending',
      verification_method VARCHAR(20) NULL,
      verified_by VARCHAR(64),
      verified_at DATETIME,
      location TEXT,
      latitude DECIMAL(10,7),
      longitude DECIMAL(10,7),
      notes TEXT,
      photo_url LONGTEXT,
      rejection_reason TEXT,
      correction_reason TEXT NULL,
      late_minutes INT NOT NULL DEFAULT 0,
      late_penalty_points INT NOT NULL DEFAULT 0,
      early_leave TINYINT(1) NOT NULL DEFAULT 0,
      early_leave_reason TEXT NULL,
      checkout_reminder_sent_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_attendance_user_date (user_id, attendance_date),
      INDEX idx_attendance_date_status (attendance_date, verification_status),
      INDEX idx_attendance_kejuruan_date (kejuruan_id, attendance_date),
      INDEX idx_attendance_late_penalty_user (late_penalty_points, user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS leave_requests (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      user_name VARCHAR(128) NOT NULL,
      user_nim VARCHAR(64) NOT NULL,
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      request_type ENUM('izin','sakit') NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      days_count DECIMAL(4,1) NOT NULL DEFAULT 1,
      reason TEXT NOT NULL,
      attachment_name VARCHAR(255),
      attachment_url LONGTEXT,
      attachment_public_id VARCHAR(255),
      half_day TINYINT(1) NOT NULL DEFAULT 0,
      half_day_session ENUM('pagi','siang') NULL,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      submitted_at DATETIME NOT NULL,
      reviewed_by VARCHAR(64),
      reviewed_at DATETIME,
      review_notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_leave_user (user_id),
      INDEX idx_leave_status_dates (status, start_date, end_date),
      INDEX idx_leave_kejuruan_status (kejuruan_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS leave_attachments (
      id VARCHAR(64) PRIMARY KEY,
      uploaded_by VARCHAR(64) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(100) NOT NULL,
      file_size INT NOT NULL,
      file_data LONGBLOB NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_leave_attachments_user (uploaded_by)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS leave_request_logs (
      id VARCHAR(64) PRIMARY KEY,
      leave_request_id VARCHAR(64) NOT NULL,
      actor_id VARCHAR(64),
      actor_name VARCHAR(128),
      actor_role VARCHAR(32),
      action VARCHAR(64) NOT NULL,
      from_status VARCHAR(32),
      to_status VARCHAR(32),
      details JSON NULL,
      created_at DATETIME NOT NULL,
      INDEX idx_leave_logs_request (leave_request_id, created_at),
      INDEX idx_leave_logs_actor (actor_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS attendance_audit_logs (
      id VARCHAR(64) PRIMARY KEY,
      attendance_record_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      attendance_date DATE NOT NULL,
      actor_id VARCHAR(64),
      actor_name VARCHAR(128),
      actor_role VARCHAR(32),
      action VARCHAR(64) NOT NULL,
      before_json JSON NULL,
      after_json JSON NULL,
      reason TEXT NULL,
      created_at DATETIME NOT NULL,
      INDEX idx_att_audit_record (attendance_record_id, created_at),
      INDEX idx_att_audit_user_date (user_id, attendance_date, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS attendance_settings (
      id VARCHAR(64) PRIMARY KEY,
      start_time TIME NOT NULL,
      late_limit_time TIME NOT NULL,
      end_time TIME NOT NULL,
      allow_checkout_start TIME NOT NULL,
      work_days JSON NOT NULL,
      office_location JSON NOT NULL,
      late_point_penalty_per_minute INT NOT NULL DEFAULT 1,
      absent_point_penalty_per_day INT NOT NULL DEFAULT 1,
      max_leave_days_per_month INT NOT NULL DEFAULT 3,
      signature_url LONGTEXT,
      stamp_url LONGTEXT,
      special_days JSON NULL,
      enabled_work_modes JSON NULL,
      updated_by VARCHAR(64),
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS missions (
      id VARCHAR(64) PRIMARY KEY,
      title VARCHAR(200) NOT NULL,
      description TEXT NOT NULL,
      kejuruan_id VARCHAR(64) NOT NULL,
      kejuruan_name VARCHAR(255) NOT NULL,
      mentor_id VARCHAR(64) NOT NULL,
      mentor_name VARCHAR(128) NOT NULL,
      points INT NOT NULL DEFAULT 0,
      difficulty ENUM('Mudah','Sedang','Tantangan') NOT NULL,
      due_date DATE NOT NULL,
      created_at DATETIME NOT NULL,
      status ENUM('active','archived') NOT NULL DEFAULT 'active',
      category VARCHAR(128),
      submission_guide TEXT,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_missions_kejuruan_status (kejuruan_id, status),
      INDEX idx_missions_due_date (due_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS mission_submissions (
      id VARCHAR(64) PRIMARY KEY,
      mission_id VARCHAR(64) NOT NULL,
      mission_title VARCHAR(200) NOT NULL,
      trainee_id VARCHAR(64) NOT NULL,
      trainee_name VARCHAR(128) NOT NULL,
      trainee_nim VARCHAR(64) NOT NULL,
      trainee_avatar LONGTEXT,
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      submission_link TEXT,
      notes TEXT,
      points INT NOT NULL DEFAULT 0,
      submitted_at DATETIME NOT NULL,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      reviewed_by VARCHAR(64),
      reviewed_at DATETIME,
      feedback TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_submissions_mission (mission_id, status),
      INDEX idx_submissions_trainee (trainee_id, submitted_at),
      INDEX idx_submissions_kejuruan (kejuruan_id, status),
      INDEX idx_submissions_status_trainee_points (status, trainee_id, points)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS daily_reports (
      id VARCHAR(64) PRIMARY KEY,
      trainee_id VARCHAR(64) NOT NULL,
      trainee_name VARCHAR(128) NOT NULL,
      trainee_nim VARCHAR(64) NOT NULL,
      trainee_avatar LONGTEXT,
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      report_date DATE NOT NULL,
      description TEXT NOT NULL,
      photo_url LONGTEXT,
      photo_name VARCHAR(255),
      submission_link TEXT,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      submitted_at DATETIME NOT NULL,
      reviewed_by VARCHAR(64),
      reviewed_at DATETIME,
      review_notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_daily_report_trainee_date (trainee_id, report_date),
      INDEX idx_daily_reports_status_date (status, report_date),
      INDEX idx_daily_reports_kejuruan (kejuruan_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS mentor_daily_reports (
      id VARCHAR(64) PRIMARY KEY,
      mentor_id VARCHAR(64) NOT NULL,
      mentor_name VARCHAR(128) NOT NULL,
      mentor_nim VARCHAR(64) NOT NULL,
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      report_date DATE NOT NULL,
      activities TEXT NOT NULL,
      achievements TEXT,
      obstacles TEXT,
      next_plan TEXT,
      submitted_at DATETIME NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_mentor_daily_report_date (mentor_id, report_date),
      INDEX idx_mentor_daily_reports_date (report_date, submitted_at),
      INDEX idx_mentor_daily_reports_mentor (mentor_id, report_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS activity_schedules (
      id VARCHAR(64) PRIMARY KEY,
      title VARCHAR(200) NOT NULL,
      description TEXT,
      schedule_date DATE NOT NULL,
      start_time TIME NOT NULL,
      end_time TIME,
      location VARCHAR(255),
      category ENUM('pelatihan','kegiatan','evaluasi','libur','lainnya') NOT NULL DEFAULT 'kegiatan',
      audience ENUM('peserta','mentor','semua') NOT NULL DEFAULT 'peserta',
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      created_by VARCHAR(64) NOT NULL,
      created_by_name VARCHAR(128) NOT NULL,
      created_at DATETIME NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_activity_schedules_date_time (schedule_date, start_time),
      INDEX idx_activity_schedules_kejuruan (kejuruan_id, schedule_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS reward_items (
      id VARCHAR(64) PRIMARY KEY,
      title VARCHAR(150) NOT NULL,
      description TEXT,
      points_cost INT NOT NULL,
      stock INT NOT NULL DEFAULT 0,
      image_url TEXT,
      image_public_id VARCHAR(255),
      category VARCHAR(64) NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_reward_items_active_created (is_active, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS reward_redemptions (
      id VARCHAR(64) PRIMARY KEY,
      reward_id VARCHAR(64) NOT NULL,
      reward_title VARCHAR(150) NOT NULL,
      trainee_id VARCHAR(64) NOT NULL,
      trainee_name VARCHAR(128) NOT NULL,
      points_spent INT NOT NULL,
      status ENUM('pending','ready','completed','cancelled') NOT NULL DEFAULT 'pending',
      pickup_code VARCHAR(16) NOT NULL,
      redeemed_at DATETIME NOT NULL,
      completed_at DATETIME NULL,
      updated_by VARCHAR(64) NULL,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_reward_redemptions_trainee_date (trainee_id, redeemed_at),
      INDEX idx_reward_redemptions_status_date (status, redeemed_at),
      INDEX idx_reward_redemptions_reward (reward_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS internship_certificates (
      id VARCHAR(64) PRIMARY KEY,
      trainee_id VARCHAR(64) NOT NULL,
      trainee_name VARCHAR(128) NOT NULL,
      trainee_nim CHAR(8) NOT NULL,
      title VARCHAR(150) NOT NULL,
      description TEXT,
      certificate_number VARCHAR(100) NULL,
      portfolio_url VARCHAR(2048) NULL,
      issued_date DATE NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(100) NOT NULL,
      file_size INT NOT NULL,
      file_data LONGBLOB NOT NULL,
      issued_by VARCHAR(64) NOT NULL,
      issued_by_name VARCHAR(128) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_internship_certificates_trainee (trainee_id, issued_date),
      INDEX idx_internship_certificates_date (issued_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS batch_ranking_settings (
      id INT PRIMARY KEY,
      criteria JSON NULL,
      updated_by VARCHAR(64) NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    INSERT IGNORE INTO batch_ranking_settings (id, criteria) VALUES (1, NULL);
    `,
    `
    CREATE TABLE IF NOT EXISTS point_ledger (
      id VARCHAR(64) PRIMARY KEY,
      trainee_id VARCHAR(64) NOT NULL,
      entry_type ENUM('mission_award','mission_reversal') NOT NULL,
      reference_id VARCHAR(64) NOT NULL,
      points_delta INT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_point_ledger_trainee_created (trainee_id, created_at),
      INDEX idx_point_ledger_reference (reference_id, entry_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      endpoint VARCHAR(512) NOT NULL,
      p256dh VARCHAR(255) NOT NULL,
      auth VARCHAR(255) NOT NULL,
      user_agent VARCHAR(255),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_push_endpoint (endpoint),
      INDEX idx_push_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS attendance_revision_requests (
      id VARCHAR(64) PRIMARY KEY,
      attendance_record_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      attendance_date DATE NOT NULL,
      current_status VARCHAR(16) NOT NULL,
      requested_status VARCHAR(16) NOT NULL,
      reason TEXT NOT NULL,
      status ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
      reviewed_by VARCHAR(64),
      reviewed_by_name VARCHAR(128),
      reviewed_at DATETIME,
      review_notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_att_revision_user (user_id, created_at),
      INDEX idx_att_revision_status (status, created_at),
      INDEX idx_att_revision_record (attendance_record_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS trainee_report_cards (
      id VARCHAR(64) PRIMARY KEY,
      trainee_id VARCHAR(64) NOT NULL,
      trainee_name VARCHAR(128) NOT NULL,
      trainee_nim VARCHAR(32),
      batch_id VARCHAR(64),
      batch_name VARCHAR(128),
      kejuruan_id VARCHAR(64),
      kejuruan_name VARCHAR(255),
      period_start DATE,
      period_end DATE,
      total_work_days INT NOT NULL DEFAULT 0,
      present_days INT NOT NULL DEFAULT 0,
      late_days INT NOT NULL DEFAULT 0,
      leave_days INT NOT NULL DEFAULT 0,
      sick_days INT NOT NULL DEFAULT 0,
      alpha_days INT NOT NULL DEFAULT 0,
      attendance_rate DECIMAL(5,2) NOT NULL DEFAULT 0,
      mission_points INT NOT NULL DEFAULT 0,
      late_penalty_points INT NOT NULL DEFAULT 0,
      absent_penalty_points INT NOT NULL DEFAULT 0,
      final_points INT NOT NULL DEFAULT 0,
      batch_rank INT,
      batch_size INT,
      grade VARCHAR(8),
      summary TEXT,
      payload JSON NULL,
      published TINYINT(1) NOT NULL DEFAULT 1,
      generated_by VARCHAR(64),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_report_card_trainee_batch (trainee_id, batch_id),
      INDEX idx_report_card_batch (batch_id, batch_rank),
      INDEX idx_report_card_trainee (trainee_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS app_notifications (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      title VARCHAR(200) NOT NULL,
      body TEXT NOT NULL,
      tone VARCHAR(16) NOT NULL DEFAULT 'info',
      tab VARCHAR(64) NOT NULL DEFAULT 'dashboard',
      payload JSON NULL,
      read_at DATETIME NULL,
      created_at DATETIME NOT NULL,
      INDEX idx_app_notifications_user (user_id, created_at),
      INDEX idx_app_notifications_unread (user_id, read_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS certificate_settings (
      id VARCHAR(64) PRIMARY KEY,
      org_name VARCHAR(120) NOT NULL,
      address VARCHAR(300) NOT NULL DEFAULT '',
      email VARCHAR(120) NOT NULL DEFAULT '',
      phone VARCHAR(60) NOT NULL DEFAULT '',
      note TEXT NULL,
      logo_main_url VARCHAR(2000) NULL,
      partner_logos JSON NULL,
      signature_url VARCHAR(2000) NULL,
      signer_name VARCHAR(120) NOT NULL DEFAULT '',
      signer_role VARCHAR(120) NOT NULL DEFAULT '',
      texts JSON NULL,
      layout JSON NULL,
      custom_elements JSON NULL,
      updated_by VARCHAR(64) NULL,
      updated_at DATETIME NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
    `
    CREATE TABLE IF NOT EXISTS certificate_template_presets (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      settings JSON NOT NULL,
      created_by VARCHAR(64) NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      INDEX idx_certificate_template_presets_updated (updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `,
  ];

  for (const migration of tableMigrations) {
    await p.query(migration);
  }

  await p.query(
    `INSERT IGNORE INTO point_ledger (id, trainee_id, entry_type, reference_id, points_delta)
     SELECT CONCAT('seed-ms-', LEFT(SHA2(CONCAT(trainee_id, ':', id), 256), 32)),
            trainee_id, 'mission_award', id, points
     FROM mission_submissions
     WHERE status = 'approved' AND points > 0`
  );

  const [batchEnrollmentProgramColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'batch_enrollments'
       AND COLUMN_NAME IN ('kejuruan_id', 'kejuruan_name')`,
    [database]
  );
  const existingBatchEnrollmentProgramColumns = new Set(
    batchEnrollmentProgramColumns.map((row: any) => String(row.COLUMN_NAME))
  );
  if (!existingBatchEnrollmentProgramColumns.has('kejuruan_id')) {
    await p.query('ALTER TABLE batch_enrollments ADD COLUMN kejuruan_id VARCHAR(64) NULL AFTER batch_id');
  }
  if (!existingBatchEnrollmentProgramColumns.has('kejuruan_name')) {
    await p.query('ALTER TABLE batch_enrollments ADD COLUMN kejuruan_name VARCHAR(255) NULL AFTER kejuruan_id');
  }
  await p.query(
    `UPDATE batch_enrollments be
     JOIN users u ON u.id = be.user_id
     SET be.kejuruan_id = u.kejuruan_id, be.kejuruan_name = u.kejuruan_name
     WHERE be.kejuruan_id IS NULL OR be.kejuruan_name IS NULL`
  );

  const [userAbsenColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'no_absen'`,
    [database]
  );
  if (userAbsenColumns.length === 0) {
    await p.query('ALTER TABLE users ADD COLUMN no_absen VARCHAR(16) NULL AFTER login_code');
  }
  const [userAbsenIndexes] = await p.query<any[]>(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND INDEX_NAME = 'idx_users_role_no_absen'`,
    [database]
  );
  if (userAbsenIndexes.length === 0) {
    await p.query('ALTER TABLE users ADD INDEX idx_users_role_no_absen (role, no_absen)');
  }

  const [leaveAttachmentColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'leave_requests'
       AND COLUMN_NAME IN ('attachment_name','attachment_public_id','half_day','half_day_session','days_count')`,
    [database]
  );
  const leaveColumns = new Map<string, string>(
    leaveAttachmentColumns.map((row: any) => [String(row.COLUMN_NAME), String(row.DATA_TYPE || '').toLowerCase()])
  );
  if (!leaveColumns.has('attachment_name')) {
    await p.query('ALTER TABLE leave_requests ADD COLUMN attachment_name VARCHAR(255) NULL AFTER reason');
  }
  if (!leaveColumns.has('attachment_public_id')) {
    await p.query('ALTER TABLE leave_requests ADD COLUMN attachment_public_id VARCHAR(255) NULL AFTER attachment_url');
  }
  if (!leaveColumns.has('half_day')) {
    await p.query('ALTER TABLE leave_requests ADD COLUMN half_day TINYINT(1) NOT NULL DEFAULT 0 AFTER attachment_public_id');
  }
  if (!leaveColumns.has('half_day_session')) {
    await p.query("ALTER TABLE leave_requests ADD COLUMN half_day_session ENUM('pagi','siang') NULL AFTER half_day");
  }
  // Izin setengah hari memakai 0,5 hari, jadi kolom lama yang masih INT perlu
  // diubah agar nilai desimal tidak terpotong menjadi 0.
  if (leaveColumns.has('days_count') && leaveColumns.get('days_count') !== 'decimal') {
    await p.query('ALTER TABLE leave_requests MODIFY COLUMN days_count DECIMAL(4,1) NOT NULL DEFAULT 1');
  }
  const [leaveStatusColumns] = await p.query<any[]>(
    `SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'leave_requests' AND COLUMN_NAME = 'status'`,
    [database]
  );
  const leaveStatusType = String(leaveStatusColumns[0]?.COLUMN_TYPE || '').toLowerCase();
  if (leaveStatusType && !leaveStatusType.includes("'cancelled'")) {
    await p.query("ALTER TABLE leave_requests MODIFY COLUMN status ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending'");
  }

  const [attendanceWorkModeColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_records' AND COLUMN_NAME = 'work_mode'`,
    [database]
  );
  if (attendanceWorkModeColumns.length === 0) {
    await p.query("ALTER TABLE attendance_records ADD COLUMN work_mode ENUM('WFO','WFH','WFA') NULL AFTER check_out_time");
  } else {
    await p.query("ALTER TABLE attendance_records MODIFY COLUMN work_mode ENUM('WFO','WFH','WFA') NULL");
  }

  // Tanda tangan digital per akun (mentor/admin). Dipakai saat menandatangani PDF.
  const [userSignatureColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'signature_url'`,
    [database]
  );
  if (userSignatureColumns.length === 0) {
    await p.query('ALTER TABLE users ADD COLUMN signature_url TEXT NULL AFTER login_code');
  }

  // Penalti keterlambatan check-in: menit telat dan poin yang dipotong per record.
  const [latePenaltyColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_records' AND COLUMN_NAME IN ('late_minutes','late_penalty_points')`,
    [database]
  );
  const existingLatePenaltyColumns = new Set(latePenaltyColumns.map((row: any) => String(row.COLUMN_NAME)));
  if (!existingLatePenaltyColumns.has('late_minutes')) {
    await p.query('ALTER TABLE attendance_records ADD COLUMN late_minutes INT NOT NULL DEFAULT 0 AFTER rejection_reason');
  }
  if (!existingLatePenaltyColumns.has('late_penalty_points')) {
    await p.query('ALTER TABLE attendance_records ADD COLUMN late_penalty_points INT NOT NULL DEFAULT 0 AFTER late_minutes');
  }

  const [earlyLeaveColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_records' AND COLUMN_NAME IN ('early_leave','early_leave_reason')`,
    [database]
  );
  const existingEarlyLeaveColumns = new Set(earlyLeaveColumns.map((row: any) => String(row.COLUMN_NAME)));
  if (!existingEarlyLeaveColumns.has('early_leave')) {
    await p.query('ALTER TABLE attendance_records ADD COLUMN early_leave TINYINT(1) NOT NULL DEFAULT 0 AFTER late_penalty_points');
  }
  if (!existingEarlyLeaveColumns.has('early_leave_reason')) {
    await p.query('ALTER TABLE attendance_records ADD COLUMN early_leave_reason TEXT NULL AFTER early_leave');
  }

  const [checkoutReminderColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_records' AND COLUMN_NAME = 'checkout_reminder_sent_at'`,
    [database]
  );
  if (checkoutReminderColumns.length === 0) {
    await p.query('ALTER TABLE attendance_records ADD COLUMN checkout_reminder_sent_at DATETIME NULL AFTER early_leave_reason');
  }

  const [verificationMethodColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_records' AND COLUMN_NAME = 'verification_method'`,
    [database]
  );
  if (verificationMethodColumns.length === 0) {
    await p.query('ALTER TABLE attendance_records ADD COLUMN verification_method VARCHAR(20) NULL AFTER verification_status');
  }
  await p.query(
    `UPDATE attendance_records
        SET verification_method = CASE
          WHEN verified_by LIKE 'Sistem (WFO otomatis)%' OR verified_by LIKE 'Sistem (GPS otomatis)%' THEN 'gps_auto'
          WHEN verified_by = 'Sistem' THEN 'system'
          WHEN verified_by LIKE '%(Admin)%' OR verified_by = 'Administrator' THEN 'admin'
          WHEN verified_by LIKE '%(Mentor)%' THEN 'mentor'
          WHEN verification_status = 'verified' AND verified_by IS NOT NULL AND verified_by <> '' THEN 'mentor'
          ELSE verification_method
        END
      WHERE verification_method IS NULL AND verification_status IN ('verified', 'rejected')`
  );

  const [correctionReasonColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_records' AND COLUMN_NAME = 'correction_reason'`,
    [database]
  );
  if (correctionReasonColumns.length === 0) {
    await p.query('ALTER TABLE attendance_records ADD COLUMN correction_reason TEXT NULL AFTER rejection_reason');
  }
  await p.query(
    `UPDATE attendance_records
        SET correction_reason = TRIM(SUBSTRING(notes, LENGTH('Koreksi presensi: ') + 1))
      WHERE correction_reason IS NULL
        AND notes LIKE 'Koreksi presensi: %'`
  );

  const [certificatePortfolioColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'internship_certificates' AND COLUMN_NAME = 'portfolio_url'`,
    [database]
  );
  if (certificatePortfolioColumns.length === 0) {
    await p.query('ALTER TABLE internship_certificates ADD COLUMN portfolio_url VARCHAR(2048) NULL AFTER certificate_number');
  }

  // Tanggal mulai kewajiban presensi per pengguna. Alpha tidak dihitung sebelum
  // tanggal ini (fallback ke joined_date untuk data lama).
  const [attendanceStartColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'attendance_start_date'`,
    [database]
  );
  if (attendanceStartColumns.length === 0) {
    await p.query('ALTER TABLE users ADD COLUMN attendance_start_date DATE NULL AFTER joined_date');
  }

  // Saklar presensi per peserta. Batch yang sudah selesai otomatis dimatikan,
  // lalu admin/mentor dapat mengaktifkannya kembali untuk orang tertentu.
  const [attendanceEnabledColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'batch_enrollments' AND COLUMN_NAME = 'attendance_enabled'`,
    [database]
  );
  if (attendanceEnabledColumns.length === 0) {
    await p.query('ALTER TABLE batch_enrollments ADD COLUMN attendance_enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER status');
    await p.query(
      `UPDATE batch_enrollments be
       JOIN batches b ON b.id = be.batch_id
       SET be.attendance_enabled = 0
       WHERE be.status IN ('graduated','withdrawn') OR b.status IN ('selesai','keluar')`
    );
  }

  // Sertifikat otomatis untuk misi: aktif/nonaktif dan tanggal rilis unduhan.
  const [missionCertificateColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'missions'
       AND COLUMN_NAME IN ('auto_certificate','certificate_release_date','certificate_title')`,
    [database]
  );
  const existingMissionCertificateColumns = new Set(
    missionCertificateColumns.map((row: any) => String(row.COLUMN_NAME))
  );
  if (!existingMissionCertificateColumns.has('auto_certificate')) {
    await p.query('ALTER TABLE missions ADD COLUMN auto_certificate TINYINT(1) NOT NULL DEFAULT 0 AFTER submission_guide');
  }
  if (!existingMissionCertificateColumns.has('certificate_release_date')) {
    await p.query('ALTER TABLE missions ADD COLUMN certificate_release_date DATE NULL AFTER auto_certificate');
  }
  if (!existingMissionCertificateColumns.has('certificate_title')) {
    await p.query('ALTER TABLE missions ADD COLUMN certificate_title VARCHAR(150) NULL AFTER certificate_release_date');
  }

  // Metadata sertifikat: asal sertifikat, kaitan misi/batch, dan jadwal rilis.
  const [certificateMetaColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'internship_certificates'
       AND COLUMN_NAME IN ('source','mission_id','submission_id','batch_id','available_from','release_notified_at')`,
    [database]
  );
  const existingCertificateMetaColumns = new Set(
    certificateMetaColumns.map((row: any) => String(row.COLUMN_NAME))
  );
  if (!existingCertificateMetaColumns.has('source')) {
    await p.query("ALTER TABLE internship_certificates ADD COLUMN source VARCHAR(24) NOT NULL DEFAULT 'manual' AFTER certificate_number");
  }
  if (!existingCertificateMetaColumns.has('mission_id')) {
    await p.query('ALTER TABLE internship_certificates ADD COLUMN mission_id VARCHAR(64) NULL AFTER source');
  }
  if (!existingCertificateMetaColumns.has('submission_id')) {
    await p.query('ALTER TABLE internship_certificates ADD COLUMN submission_id VARCHAR(64) NULL AFTER mission_id');
  }
  if (!existingCertificateMetaColumns.has('batch_id')) {
    await p.query('ALTER TABLE internship_certificates ADD COLUMN batch_id VARCHAR(64) NULL AFTER submission_id');
  }
  if (!existingCertificateMetaColumns.has('available_from')) {
    await p.query('ALTER TABLE internship_certificates ADD COLUMN available_from DATE NULL AFTER issued_date');
  }
  // Penanda notifikasi web push saat tanggal rilis sertifikat tiba.
  if (!existingCertificateMetaColumns.has('release_notified_at')) {
    await p.query('ALTER TABLE internship_certificates ADD COLUMN release_notified_at DATETIME NULL AFTER available_from');
  }
  const [certificateMetaIndexes] = await p.query<any[]>(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'internship_certificates'
       AND INDEX_NAME = 'idx_certificates_batch_source'`,
    [database]
  );
  if (certificateMetaIndexes.length === 0) {
    await p.query('ALTER TABLE internship_certificates ADD INDEX idx_certificates_batch_source (batch_id, source)');
  }

  // Status sertifikat: memungkinkan pencabutan/pembatalan penerbitan.
  const [certificateStatusColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'internship_certificates'
       AND COLUMN_NAME IN ('status','cancelled_at','cancel_reason')`,
    [database]
  );
  const existingCertificateStatusColumns = new Set(
    certificateStatusColumns.map((row: any) => String(row.COLUMN_NAME))
  );
  if (!existingCertificateStatusColumns.has('status')) {
    await p.query("ALTER TABLE internship_certificates ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'issued' AFTER source");
  }
  if (!existingCertificateStatusColumns.has('cancelled_at')) {
    await p.query('ALTER TABLE internship_certificates ADD COLUMN cancelled_at DATETIME NULL AFTER status');
  }
  if (!existingCertificateStatusColumns.has('cancel_reason')) {
    await p.query('ALTER TABLE internship_certificates ADD COLUMN cancel_reason TEXT NULL AFTER cancelled_at');
  }

  // Teks elemen sertifikat yang dapat diubah admin (bisa memakai token dinamis).
  const [certificateTextColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'certificate_settings' AND COLUMN_NAME = 'texts'`,
    [database]
  );
  if (certificateTextColumns.length === 0) {
    await p.query('ALTER TABLE certificate_settings ADD COLUMN texts JSON NULL AFTER signer_role');
  }

  // Elemen tambahan editor sertifikat (mode Canva) disimpan sebagai JSON agar
  // posisi/ukuran/lapisan elemen buatan admin ikut dimuat ulang di server.
  const [certificateCustomElementColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'certificate_settings' AND COLUMN_NAME = 'custom_elements'`,
    [database]
  );
  if (certificateCustomElementColumns.length === 0) {
    await p.query('ALTER TABLE certificate_settings ADD COLUMN custom_elements JSON NULL AFTER layout');
  }

  // Batal persetujuan diseragamkan untuk misi, revisi, reward, dan sertifikat.
  for (const tableName of ['mission_submissions', 'attendance_revision_requests', 'reward_redemptions']) {
    const [cancelColumns] = await p.query<any[]>(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         AND COLUMN_NAME IN ('cancelled_at','cancel_reason')`,
      [database, tableName]
    );
    const existing = new Set(cancelColumns.map((row: any) => String(row.COLUMN_NAME)));
    if (!existing.has('cancelled_at')) {
      await p.query(`ALTER TABLE ${tableName} ADD COLUMN cancelled_at DATETIME NULL`);
    }
    if (!existing.has('cancel_reason')) {
      await p.query(`ALTER TABLE ${tableName} ADD COLUMN cancel_reason TEXT NULL`);
    }
  }

  const [missionStatusColumns] = await p.query<any[]>(
    `SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'mission_submissions' AND COLUMN_NAME = 'status'`,
    [database]
  );
  const missionStatusType = String(missionStatusColumns[0]?.COLUMN_TYPE || '').toLowerCase();
  if (missionStatusType && !missionStatusType.includes("'cancelled'")) {
    await p.query("ALTER TABLE mission_submissions MODIFY COLUMN status ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending'");
  }

  // Tarif pengurangan poin per menit keterlambatan (diatur admin, default 1).
  const [latePenaltyRateColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_settings' AND COLUMN_NAME = 'late_point_penalty_per_minute'`,
    [database]
  );
  if (latePenaltyRateColumns.length === 0) {
    await p.query('ALTER TABLE attendance_settings ADD COLUMN late_point_penalty_per_minute INT NOT NULL DEFAULT 1 AFTER office_location');
  }

  const [latePenaltyIndex] = await p.query<any[]>(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_records' AND INDEX_NAME = 'idx_attendance_late_penalty_user'`,
    [database]
  );
  if (latePenaltyIndex.length === 0) {
    await p.query('ALTER TABLE attendance_records ADD INDEX idx_attendance_late_penalty_user (late_penalty_points, user_id)');
  }

  const [submissionPointsIndex] = await p.query<any[]>(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'mission_submissions' AND INDEX_NAME = 'idx_submissions_status_trainee_points'`,
    [database]
  );
  if (submissionPointsIndex.length === 0) {
    await p.query('ALTER TABLE mission_submissions ADD INDEX idx_submissions_status_trainee_points (status, trainee_id, points)');
  }

  // Tarif pengurangan poin per hari tidak absen (diatur admin, default 1).
  const [absentPenaltyRateColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_settings' AND COLUMN_NAME = 'absent_point_penalty_per_day'`,
    [database]
  );
  if (absentPenaltyRateColumns.length === 0) {
    await p.query('ALTER TABLE attendance_settings ADD COLUMN absent_point_penalty_per_day INT NOT NULL DEFAULT 1 AFTER late_point_penalty_per_minute');
  }

  // Batas maksimal izin/sakit per bulan untuk peringatan otomatis peserta.
  const [maxLeaveColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_settings' AND COLUMN_NAME = 'max_leave_days_per_month'`,
    [database]
  );
  if (maxLeaveColumns.length === 0) {
    await p.query('ALTER TABLE attendance_settings ADD COLUMN max_leave_days_per_month INT NOT NULL DEFAULT 3 AFTER absent_point_penalty_per_day');
  }

  // Gambar tanda tangan & cap digital untuk laporan rekap.
  const [documentImageColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_settings' AND COLUMN_NAME IN ('signature_url','stamp_url')`,
    [database]
  );
  const existingDocumentImageColumns = new Set(documentImageColumns.map((row: any) => String(row.COLUMN_NAME)));
  if (!existingDocumentImageColumns.has('signature_url')) {
    await p.query('ALTER TABLE attendance_settings ADD COLUMN signature_url LONGTEXT NULL AFTER absent_point_penalty_per_day');
  }
  if (!existingDocumentImageColumns.has('stamp_url')) {
    await p.query('ALTER TABLE attendance_settings ADD COLUMN stamp_url LONGTEXT NULL AFTER signature_url');
  }

  const [settingSpecialDayColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_settings' AND COLUMN_NAME = 'special_days'`,
    [database]
  );
  if (settingSpecialDayColumns.length === 0) {
    await p.query('ALTER TABLE attendance_settings ADD COLUMN special_days JSON NULL AFTER stamp_url');
  }
  const [settingWorkModeColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_settings' AND COLUMN_NAME = 'enabled_work_modes'`,
    [database]
  );
  if (settingWorkModeColumns.length === 0) {
    await p.query("ALTER TABLE attendance_settings ADD COLUMN enabled_work_modes JSON NULL AFTER special_days");
  }

  // Label audiens jadwal: peserta, mentor, atau semua pengguna.
  const [scheduleAudienceColumns] = await p.query<any[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'activity_schedules' AND COLUMN_NAME = 'audience'`,
    [database]
  );
  if (scheduleAudienceColumns.length === 0) {
    await p.query("ALTER TABLE activity_schedules ADD COLUMN audience ENUM('peserta','mentor','semua') NOT NULL DEFAULT 'peserta' AFTER category");
  }

  // Riwayat keterlambatan lama harus ikut terpotong saat fitur ini diaktifkan,
  // bukan hanya check-in baru setelah deploy.
  await backfillLatePenalties(p);

  const [attendanceDayUniqueIndex] = await p.query<any[]>(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'attendance_records' AND INDEX_NAME = 'uq_attendance_user_date'`,
    [database]
  );
  if (attendanceDayUniqueIndex.length === 0) {
    const [duplicateAttendanceGroups] = await p.query<any[]>(
      `SELECT COUNT(*) AS total FROM (
         SELECT user_id, attendance_date FROM attendance_records
         GROUP BY user_id, attendance_date HAVING COUNT(*) > 1
       ) duplicate_days`
    );
    if (Number(duplicateAttendanceGroups[0]?.total || 0) === 0) {
      await p.query('ALTER TABLE attendance_records ADD UNIQUE KEY uq_attendance_user_date (user_id, attendance_date)');
    } else {
      console.warn(`[TiDB] Unique index presensi per user/hari belum dibuat: ditemukan ${duplicateAttendanceGroups[0].total} grup duplikat lama.`);
    }
  }

  // Kode jurusan lama dinormalkan ke kode 3 huruf. Kode buatan admin tidak
  // boleh ditimpa ulang saat server restart.
  await p.query(`UPDATE kejuruan SET code = CASE
    WHEN LOWER(code) = 'imp-1nl422t' OR UPPER(code) = 'SB-04' THEN 'SBC'
    WHEN LOWER(code) = 'imp-1t5ojqc' OR UPPER(code) = 'ST-04' THEN 'SIP'
    WHEN LOWER(code) = 'imp-hyd7hm' OR UPPER(code) = 'WEB-04' THEN 'WEB'
    WHEN UPPER(code) = 'SC-04' THEN 'SCR'
    ELSE code END
    WHERE LOWER(code) IN ('imp-1nl422t','imp-1t5ojqc','imp-hyd7hm')
       OR UPPER(code) IN ('SB-04','ST-04','WEB-04','SC-04')`);

  const [smartCreativeRows] = await p.query<any[]>(`SELECT id, name, code FROM kejuruan
    WHERE (LOWER(TRIM(category)) = 'smart creative'
       OR LOWER(name) LIKE '%generative ai%'
       OR LOWER(name) LIKE '%konten visual untuk sosial media%'
       OR LOWER(name) LIKE '%optimalisasi pemasaran melalui media sosial%')
      -- Kejuruan baru buatan admin (WEB, OPM, KVS, SBC, AIG) tidak digabung/ditimpa.
      AND UPPER(code) NOT IN ('WEB','OPM','KVS','SBC','AIG')
    ORDER BY CASE WHEN LOWER(name) LIKE '%generative ai%' THEN 0 ELSE 1 END, created_at ASC`);
  if (smartCreativeRows.length) {
    const smartCreativeId = String(smartCreativeRows[0].id);
    const relatedTables = ['users', 'attendance_records', 'leave_requests', 'missions', 'mission_submissions', 'daily_reports'];
    for (const oldProgram of smartCreativeRows) {
      for (const table of relatedTables) {
        await p.query(
          `UPDATE ${table} SET kejuruan_id = ?
           WHERE kejuruan_id = ? OR LOWER(TRIM(kejuruan_name)) = LOWER(TRIM(?))`,
          [smartCreativeId, oldProgram.id, oldProgram.name]
        );
      }
      if (String(oldProgram.id) !== smartCreativeId) {
        await p.query('DELETE FROM kejuruan WHERE id = ?', [oldProgram.id]);
      }
    }
    await p.query(
      `UPDATE kejuruan SET name = 'Smart Creative', code = 'SCR', category = 'Smart Creative',
       description = 'Program gabungan Generative AI, konten visual, dan pemasaran media sosial.',
       mentor_name = 'Mas Dzikri' WHERE id = ?`,
      [smartCreativeId]
    );
  }

  await p.query(`DELETE FROM kejuruan WHERE UPPER(code) IN ('CS-05','DA-03','DM-04','UX-02','WD-01')`);

  // Sisa kode lama format 5 karakter dipaksa ke padanan 3 huruf.
  await p.query(`UPDATE kejuruan SET code = CASE
    WHEN UPPER(code) = 'SB-04' THEN 'SBC'
    WHEN UPPER(code) = 'ST-04' THEN 'SIP'
    WHEN UPPER(code) = 'WEB-04' THEN 'WEB'
    WHEN UPPER(code) = 'SC-04' THEN 'SCR'
    ELSE code END
    WHERE UPPER(code) IN ('SB-04','ST-04','WEB-04','SC-04')`);

  // Seed default reward items jika katalog masih kosong
  const [rewardCount] = await p.query<any[]>('SELECT COUNT(*) AS total FROM reward_items');
  if (Number(rewardCount[0]?.total || 0) === 0) {
    const { randomUUID } = await import('node:crypto');
    const seedItems = [
      {
        id: randomUUID(),
        title: 'Gantungan Kunci PSA',
        description: 'Gantungan kunci eksklusif berlogo PSA, cocok sebagai koleksi kenangan OJT.',
        points_cost: 50,
        stock: 20,
        category: 'Merchandise',
        image_url: '',
        image_public_id: '',
      },
      {
        id: randomUUID(),
        title: 'Notebook Eksklusif',
        description: 'Buku catatan premium berlogo PSA, cocok untuk aktivitas harian selama OJT.',
        points_cost: 100,
        stock: 10,
        category: 'Alat Tulis',
        image_url: '',
        image_public_id: '',
      },
      {
        id: randomUUID(),
        title: 'Tumbler PSA',
        description: 'Tumbler anti-tumpah berlogo PSA dengan kapasitas 500ml.',
        points_cost: 250,
        stock: 5,
        category: 'Merchandise',
        image_url: '',
        image_public_id: '',
      },
      {
        id: randomUUID(),
        title: 'Kaos OJT Vokasi',
        description: 'Kaos resmi peserta OJT Vokasi PSA. Tersedia size S, M, L, XL.',
        points_cost: 500,
        stock: 3,
        category: 'Pakaian',
        image_url: '',
        image_public_id: '',
      },
      {
        id: randomUUID(),
        title: 'Voucher Pulsa 20K',
        description: 'Voucher pulsa senilai Rp20.000 untuk semua operator.',
        points_cost: 150,
        stock: 15,
        category: 'Voucher',
        image_url: '',
        image_public_id: '',
      },
    ];
    for (const item of seedItems) {
      await p.query(
        `INSERT INTO reward_items (id, title, description, points_cost, stock, category, image_url, image_public_id, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())`,
        [item.id, item.title, item.description, item.points_cost, item.stock, item.category, item.image_url, item.image_public_id]
      );
    }
    console.log(`[TiDB] ${seedItems.length} hadiah default ditambahkan ke katalog reward.`);
  }

  console.log(`[TiDB] Skema aplikasi siap: ${tableMigrations.length} tabel.`);
}
