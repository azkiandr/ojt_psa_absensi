import { randomUUID } from 'node:crypto';
import { Router, Response } from 'express';
import { authenticateToken, AuthenticatedRequest } from './auth.js';
import { getPool } from './db.js';
import { todayWib } from './latePenalty.js';
import { getCompletedBatchLock } from './attendanceLock.js';
import { sendPushToUser } from './push.js';
import { createInboxNotification } from './notifications.js';

export const attendanceRevisionRouter = Router();

const VALID_STATUSES = ['hadir', 'terlambat', 'izin', 'sakit', 'alpha'];
const REVIEW_ROLES = ['admin', 'mentor'];

const dateOnly = (value: any) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const mapRequest = (row: any) => ({
  id: String(row.id),
  attendanceRecordId: String(row.attendance_record_id),
  userId: String(row.user_id),
  userName: row.user_name ? String(row.user_name) : undefined,
  userNim: row.user_nim ? String(row.user_nim) : undefined,
  kejuruanId: row.kejuruan_id ? String(row.kejuruan_id) : undefined,
  kejuruanName: row.kejuruan_name ? String(row.kejuruan_name) : undefined,
  attendanceDate: dateOnly(row.attendance_date),
  currentStatus: String(row.current_status),
  requestedStatus: String(row.requested_status),
  reason: String(row.reason || ''),
  status: String(row.status),
  reviewedBy: row.reviewed_by ? String(row.reviewed_by) : undefined,
  reviewedByName: row.reviewed_by_name ? String(row.reviewed_by_name) : undefined,
  reviewedAt: row.reviewed_at
    ? (row.reviewed_at instanceof Date ? row.reviewed_at.toISOString() : String(row.reviewed_at).replace(' ', 'T'))
    : undefined,
  reviewNotes: row.review_notes || undefined,
  createdAt: row.created_at
    ? (row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at).replace(' ', 'T'))
    : undefined,
});

attendanceRevisionRouter.get('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const clauses: string[] = [];
    const params: any[] = [];
    if (user.role === 'trainee') {
      clauses.push('r.user_id = ?');
      params.push(user.id);
    } else if (user.role === 'mentor') {
      clauses.push('u.kejuruan_id = ?');
      params.push(user.kejuruanId || '');
    }
    const status = String(req.query.status || '').trim();
    if (status && ['pending', 'approved', 'rejected', 'cancelled'].includes(status)) {
      clauses.push('r.status = ?');
      params.push(status);
    }
    const batchId = String(req.query.batchId || '').trim();
    if (batchId) {
      clauses.push(
        'r.user_id IN (SELECT be.user_id FROM batch_enrollments be WHERE be.batch_id = ?)'
      );
      params.push(batchId);
    }
    const [rows] = await getPool().query<any[]>(
      `SELECT r.*, u.name AS user_name, u.nim AS user_nim,
              u.kejuruan_id AS kejuruan_id,
              u.kejuruan_name AS kejuruan_name
       FROM attendance_revision_requests r
       LEFT JOIN users u ON u.id = r.user_id
       ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
       ORDER BY r.created_at DESC LIMIT 300`,
      params
    );
    type MappedRevisionRequest = ReturnType<typeof mapRequest> & {
      requiresAdminReview?: boolean;
      completedBatchName?: string;
    };
    const requests: MappedRevisionRequest[] = [];
    for (const row of rows) {
      const request: MappedRevisionRequest = mapRequest(row);
      if (user.role === 'mentor') {
        const lock = await getCompletedBatchLock(getPool(), request.userId, request.attendanceDate);
        if (lock) {
          request.requiresAdminReview = true;
          request.completedBatchName = lock.batchName;
        }
      }
      requests.push(request);
    }
    return res.json({ success: true, requests });
  } catch (error) {
    console.error('[Attendance Revision] Gagal memuat pengajuan:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat pengajuan revisi presensi.' });
  }
});

attendanceRevisionRouter.post('/', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    if (user.role !== 'trainee') {
      return res.status(403).json({ success: false, message: 'Pengajuan revisi presensi hanya dapat dibuat oleh peserta.' });
    }
    const date = String(req.body?.attendanceDate || req.body?.date || '').trim();
    const requestedStatus = String(req.body?.requestedStatus || '').trim();
    const reason = String(req.body?.reason || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !VALID_STATUSES.includes(requestedStatus)) {
      return res.status(400).json({ success: false, message: 'Tanggal atau status presensi yang diminta tidak valid.' });
    }
    if (reason.length < 5) {
      return res.status(400).json({ success: false, message: 'Jelaskan alasan revisi minimal 5 karakter.' });
    }
    if (date > todayWib()) {
      return res.status(400).json({ success: false, message: 'Revisi hanya untuk tanggal yang sudah berjalan.' });
    }

    const pool = getPool();
    const [recordRows] = await pool.query<any[]>(
      'SELECT * FROM attendance_records WHERE user_id = ? AND attendance_date = ? LIMIT 1',
      [user.id, date]
    );
    const record = recordRows[0];
    if (!record) {
      return res.status(404).json({
        success: false,
        message: 'Belum ada catatan presensi pada tanggal tersebut. Hubungi mentor atau admin untuk mencatat presensi terlebih dahulu.',
      });
    }
    if (String(record.status) === requestedStatus) {
      return res.status(400).json({ success: false, message: 'Status presensi sudah sesuai dengan yang diminta.' });
    }
    const [existing] = await pool.query<any[]>(
      `SELECT id FROM attendance_revision_requests
       WHERE user_id = ? AND attendance_date = ? AND status = 'pending' LIMIT 1`,
      [user.id, date]
    );
    if (existing.length) {
      return res.status(409).json({
        success: false,
        message: 'Masih ada pengajuan revisi yang menunggu review pada tanggal tersebut.',
      });
    }

    const id = `rev-${randomUUID()}`;
    await pool.query(
      `INSERT INTO attendance_revision_requests
        (id, attendance_record_id, user_id, attendance_date, current_status, requested_status, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, String(record.id), user.id, date, String(record.status), requestedStatus, reason.slice(0, 1000)]
    );
    const [rows] = await pool.query<any[]>(
      `SELECT r.*, u.name AS user_name, u.nim AS user_nim,
              u.kejuruan_id AS kejuruan_id,
              u.kejuruan_name AS kejuruan_name
       FROM attendance_revision_requests r
       LEFT JOIN users u ON u.id = r.user_id
       WHERE r.id = ? LIMIT 1`,
      [id]
    );

    // Best-effort: beri tahu admin dan mentor binaan bahwa ada pengajuan revisi baru.
    try {
      const kejuruanId = String(record.kejuruan_id || user.kejuruanId || '');
      const [recipients] = await pool.query<any[]>(
        `SELECT id FROM users
          WHERE status = 'active'
            AND (
              role = 'admin'
              OR (role = 'mentor' AND (? = '' OR kejuruan_id = ?))
            )`,
        [kejuruanId, kejuruanId]
      );
      const traineeName = String(user.name || 'Peserta');
      const title = 'Pengajuan revisi presensi';
      const body = `${traineeName} mengajukan revisi presensi ${date} (${String(record.status)} → ${requestedStatus}).`;
      for (const recipient of recipients) {
        const recipientId = String(recipient.id || '');
        if (!recipientId || recipientId === String(user.id)) continue;
        const notificationId = `rev-notify-${id}-${recipientId}`.slice(0, 64);
        const saved = await createInboxNotification(pool, {
          id: notificationId,
          userId: recipientId,
          title,
          body,
          tone: 'info',
          tab: 'revisi-absen',
          payload: { requestId: id, revisionId: id },
        });
        if (!saved) continue;
        await sendPushToUser(recipientId, {
          title,
          body,
          url: '/?tab=revisi-absen',
          tag: `revision-${id}`,
        }).catch(error => console.warn('[Attendance Revision] Push notifikasi pengajuan gagal:', error));
      }
    } catch (notifyError) {
      console.warn('[Attendance Revision] Gagal mengirim notifikasi pengajuan:', notifyError);
    }

    return res.status(201).json({
      success: true,
      message: 'Pengajuan revisi presensi berhasil dikirim ke mentor/admin.',
      request: mapRequest(rows[0]),
    });
  } catch (error) {
    console.error('[Attendance Revision] Gagal membuat pengajuan:', error);
    return res.status(500).json({ success: false, message: 'Gagal mengirim pengajuan revisi presensi.' });
  }
});

attendanceRevisionRouter.patch('/:id/review', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (!REVIEW_ROLES.includes(user.role)) {
    return res.status(403).json({ success: false, message: 'Hanya admin atau mentor yang dapat mereview pengajuan ini.' });
  }
  const action = String(req.body?.status || '').trim();
  const notes = String(req.body?.notes || '').trim();
  if (!['approved', 'rejected'].includes(action)) {
    return res.status(400).json({ success: false, message: 'Keputusan review harus disetujui atau ditolak.' });
  }

  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<any[]>(
      `SELECT r.*, u.name AS user_name, u.nim AS user_nim, u.role AS user_role,
              COALESCE(u.kejuruan_id, ar.kejuruan_id) AS user_kejuruan_id,
              COALESCE(u.kejuruan_name, ar.kejuruan_name) AS user_kejuruan_name,
              ar.status AS record_status, ar.check_in_time, ar.check_out_time
       FROM attendance_revision_requests r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN attendance_records ar ON ar.id = r.attendance_record_id
       WHERE r.id = ? LIMIT 1 FOR UPDATE`,
      [req.params.id]
    );
    const request = rows[0];
    if (!request) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Pengajuan revisi tidak ditemukan.' });
    }
    if (String(request.status) !== 'pending') {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Pengajuan ini sudah direview sebelumnya.' });
    }
    if (user.role === 'mentor' && String(request.user_kejuruan_id || '') !== String(user.kejuruanId || '')) {
      await connection.rollback();
      return res.status(403).json({ success: false, message: 'Mentor hanya dapat mereview pengajuan peserta binaannya.' });
    }
    if (user.role === 'mentor') {
      const lock = await getCompletedBatchLock(connection, String(request.user_id), dateOnly(request.attendance_date));
      if (lock) {
        await connection.rollback();
        return res.status(403).json({ success: false, message: lock.reason });
      }
    }

    await connection.query(
      `UPDATE attendance_revision_requests
       SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = NOW(), review_notes = ?
       WHERE id = ?`,
      [action, user.id, user.name, notes || null, request.id]
    );

    if (action === 'approved') {
      const requestedStatus = String(request.requested_status);
      const beforeJson = {
        status: request.record_status || request.current_status,
        checkInTime: request.check_in_time || null,
        checkOutTime: request.check_out_time || null,
      };
      const correctionReason = `Revisi presensi disetujui: ${request.reason}`.slice(0, 500);
      await connection.query(
        `UPDATE attendance_records
         SET status = ?, correction_reason = ?, verification_status = 'verified',
             verification_method = ?, verified_by = ?, verified_at = NOW()
         WHERE id = ?`,
        [
          requestedStatus,
          correctionReason,
          user.role === 'admin' ? 'admin' : 'mentor',
          `${user.name} (${user.role === 'admin' ? 'Admin' : 'Mentor'})`,
          request.attendance_record_id,
        ]
      );
      try {
        await connection.query(
          `INSERT INTO attendance_audit_logs
            (id, attendance_record_id, user_id, attendance_date, actor_id, actor_name, actor_role,
             action, before_json, after_json, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'correction', ?, ?, ?, ?)`,
          [
            `alog-${randomUUID()}`,
            String(request.attendance_record_id),
            String(request.user_id),
            dateOnly(request.attendance_date),
            user.id,
            user.name,
            user.role,
            JSON.stringify(beforeJson),
            JSON.stringify({
              status: requestedStatus,
              checkInTime: request.check_in_time || null,
              checkOutTime: request.check_out_time || null,
              correctionReason,
              reviewedBy: user.name,
            }),
            correctionReason,
            new Date().toISOString(),
          ]
        );
      } catch (auditError) {
        console.warn('[Attendance Revision] Gagal mencatat audit log:', auditError);
      }
    }

    await connection.commit();

    // Best-effort: beri tahu peserta hasil review revisinya.
    try {
      const targetUserId = String(request.user_id || '');
      if (targetUserId) {
        const tanggal = dateOnly(request.attendance_date);
        const customNotes = notes && notes !== 'Pengajuan disetujui' && notes !== 'Pengajuan ditolak' ? notes : '';
        const title = action === 'approved' ? 'Revisi presensi disetujui' : 'Revisi presensi ditolak';
        const body = action === 'approved'
          ? `Pengajuan revisi presensi ${tanggal} disetujui oleh ${user.name || 'admin/mentor'}.`
          : `Pengajuan revisi presensi ${tanggal} ditolak.${customNotes ? ` Catatan: ${customNotes}` : ''}`;
        const notificationId = `rev-notify-${request.id}`.slice(0, 64);
        const saved = await createInboxNotification(getPool(), {
          id: notificationId,
          userId: targetUserId,
          title,
          body,
          tone: action === 'approved' ? 'success' : 'warning',
          tab: 'revisi-absen',
          payload: { requestId: String(request.id), action, notes: customNotes },
        });
        if (saved) {
          await sendPushToUser(targetUserId, {
            title,
            body,
            url: '/?tab=revisi-absen',
            tag: `revision-${request.id}`,
          }).catch(error => console.warn('[Attendance Revision] Push notifikasi hasil review gagal:', error));
        }
      }
    } catch (notifyError) {
      console.warn('[Attendance Revision] Gagal mengirim notifikasi hasil review:', notifyError);
    }

    return res.json({
      success: true,
      message: action === 'approved'
        ? 'Pengajuan disetujui dan presensi peserta sudah diperbarui.'
        : 'Pengajuan revisi ditolak.',
    });
  } catch (error) {
    await connection.rollback();
    console.error('[Attendance Revision] Gagal mereview pengajuan:', error);
    return res.status(500).json({ success: false, message: 'Gagal menyimpan hasil review revisi presensi.' });
  } finally {
    connection.release();
  }
});

/** Admin membatalkan persetujuan/penolakan revisi → kembali ke status pending. */
attendanceRevisionRouter.patch('/:id/cancel-approval', authenticateToken, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  if (user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Hanya admin yang dapat membatalkan persetujuan revisi.' });
  }
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if (!reason) {
    return res.status(400).json({ success: false, message: 'Alasan pembatalan persetujuan wajib diisi.' });
  }

  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<any[]>(
      `SELECT r.*, ar.status AS record_status
         FROM attendance_revision_requests r
         LEFT JOIN attendance_records ar ON ar.id = r.attendance_record_id
        WHERE r.id = ? LIMIT 1 FOR UPDATE`,
      [req.params.id]
    );
    const request = rows[0];
    if (!request) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: 'Pengajuan revisi tidak ditemukan.' });
    }
    if (!['approved', 'rejected'].includes(String(request.status))) {
      await connection.rollback();
      return res.status(409).json({ success: false, message: 'Hanya revisi yang sudah disetujui/ditolak yang dapat dibatalkan persetujuannya.' });
    }

    await connection.query(
      `UPDATE attendance_revision_requests
          SET status = 'pending', reviewed_by = NULL, reviewed_by_name = NULL, reviewed_at = NULL,
              review_notes = ?, cancelled_at = NOW(), cancel_reason = ?
        WHERE id = ?`,
      [`[Persetujuan dibatalkan admin] ${reason}`, reason, request.id]
    );

    if (String(request.status) === 'approved') {
      // Kembalikan presensi ke status sebelum revisi disetujui.
      await connection.query(
        `UPDATE attendance_records
            SET status = ?, verification_status = 'pending', verification_method = NULL,
                verified_by = NULL, verified_at = NULL,
                correction_reason = ?
          WHERE id = ?`,
        [String(request.current_status || request.record_status || 'alpha'), `[Revisi dibatalkan] ${reason}`, request.attendance_record_id]
      );
      try {
        await connection.query(
          `INSERT INTO attendance_audit_logs
            (id, attendance_record_id, user_id, attendance_date, actor_id, actor_name, actor_role,
             action, before_json, after_json, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'cancel_approval', ?, ?, ?, ?)`,
          [
            `alog-${randomUUID()}`,
            String(request.attendance_record_id),
            String(request.user_id),
            dateOnly(request.attendance_date),
            user.id,
            user.name,
            user.role,
            JSON.stringify({ status: request.requested_status, verification_status: 'verified' }),
            JSON.stringify({ status: request.current_status, verification_status: 'pending' }),
            reason,
            new Date().toISOString(),
          ]
        );
      } catch (auditError) {
        console.warn('[Attendance Revision] Gagal mencatat audit pembatalan:', auditError);
      }
    }

    await connection.commit();

    const title = 'Persetujuan revisi presensi dibatalkan';
    const body = `Revisi presensi ${dateOnly(request.attendance_date)} dikembalikan ke menunggu oleh ${user.name || 'admin'}. Alasan: ${reason}`;
    await sendPushToUser(String(request.user_id), {
      title, body, url: '/?tab=revisi-presensi', tag: `revision-${request.id}-cancel-approval`,
    }).catch((pushError) => console.warn('[Attendance Revision] Push cancel-approval gagal:', pushError));
    await createInboxNotification(getPool(), {
      userId: String(request.user_id), title, body, tone: 'warning', tab: 'revisi-presensi',
      payload: { revisionId: String(request.id), reason },
    });

    return res.json({ success: true, message: 'Persetujuan revisi berhasil dibatalkan.' });
  } catch (error) {
    await connection.rollback();
    console.error('[Attendance Revision] Gagal membatalkan persetujuan:', error);
    return res.status(500).json({ success: false, message: 'Gagal membatalkan persetujuan revisi.' });
  } finally {
    connection.release();
  }
});
