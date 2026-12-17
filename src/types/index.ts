export type Role = 'admin' | 'mentor' | 'trainee';

export type AttendanceStatus = 'hadir' | 'terlambat' | 'izin' | 'sakit' | 'alpha';

export type VerificationStatus = 'pending' | 'verified' | 'rejected';

export type SpecialDayType = 'libur' | 'cuti-bersama' | 'tanpa-kegiatan';

export interface WorkCalendarDay {
  date: string; // YYYY-MM-DD
  type: SpecialDayType;
  name: string;
}

export interface Kejuruan {
  id: string;
  name: string;
  code: string;
  category: string;
  color: string;
  description: string;
  mentorId?: string;
  mentorName?: string;
  subPrograms?: string[];
}

export interface User {
  id: string;
  nim: string; // Nomor Induk Siswa / NIP Mentor / Admin
  name: string;
  role: Role;
  avatar: string;
  phone: string;
  email?: string;
  signatureUrl?: string;
  kejuruanId?: string;
  kejuruanName?: string;
  status: 'active' | 'inactive';
  joinedDate: string;
  attendanceStartDate?: string | null;
  batchId?: string | null;
  batchName?: string | null;
  batchStatus?: string | null;
  batchEndDate?: string | null;
  enrollmentStatus?: 'active' | 'graduated' | 'withdrawn' | null;
  attendanceEnabled?: boolean | null;
  noAbsen?: string | null; // Nomor urut absen otomatis (001, 002, ...)
  loginCode?: string; // 8-digit random code (e.g. 84920194)
  password?: string;  // Login password
}

export type BatchStatus = 'planned' | 'aktif' | 'selesai' | 'keluar';

export interface BatchEnrollment {
  id: string;
  userId: string;
  userName: string;
  userNim: string;
  batchId: string;
  kejuruanId?: string | null;
  kejuruanName?: string | null;
  status: 'active' | 'graduated' | 'withdrawn';
  attendanceEnabled?: boolean;
  startDate: string;
  endDate?: string | null;
}

export interface Batch {
  id: string;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  status: BatchStatus;
  enrollmentCount: number;
  activeCount: number;
  graduatedCount: number;
  enrollments: BatchEnrollment[];
}

export interface TraineeHallOfFameEntry {
  id: string;
  nim: string;
  name: string;
  avatar: string;
  kejuruanId?: string;
  kejuruanName?: string;
  totalPoints: number;
  latePenaltyPoints?: number;
  absentPenaltyPoints?: number;
  absentDays?: number;
  completedMissionsCount: number;
}

export interface MentorHallOfFamePointHistory {
  id: string;
  kind: 'mission_approved' | 'mission_reversed';
  title: string;
  detail: string;
  points: number;
  date: string;
}

export interface MentorHallOfFameEntry {
  id: string;
  nim: string;
  name: string;
  avatar?: string;
  kejuruanName?: string;
  totalPoints: number;
  missionPoints: number;
  missionScore: number;
  attendanceRate: number;
  attendanceScore: number;
  presentDays: number;
  totalWorkDays: number;
  completedMissionsCount: number;
  pointHistory: MentorHallOfFamePointHistory[];
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  userName: string;
  userNim: string;
  userRole?: Role;
  kejuruanId: string;
  kejuruanName: string;
  date: string; // YYYY-MM-DD
  checkInTime?: string; // HH:mm:ss
  checkOutTime?: string; // HH:mm:ss
  status: AttendanceStatus;
  verificationStatus: VerificationStatus;
  verificationMethod?: 'gps_auto' | 'admin' | 'mentor' | 'system';
  verifiedBy?: string;
  verifiedAt?: string;
  location?: string;
  workMode?: 'WFO' | 'WFH' | 'WFA';
  coordinates?: { lat: number; lng: number };
  checkInCoordinates?: { lat: number; lng: number };
  checkOutCoordinates?: { lat: number; lng: number };
  notes?: string;
  photoUrl?: string;
  rejectionReason?: string;
  // Audit trail koreksi admin (alasan perubahan status pada tanggal tertentu).
  correctionReason?: string;
  // Snapshot keterlambatan check-in untuk penalti setelah checkout dan verifikasi.
  lateMinutes?: number;
  latePenaltyPoints?: number;
  // Check-out sebelum pukul 15.00 memerlukan konfirmasi dan alasan pulang awal.
  earlyLeave?: boolean;
  earlyLeaveReason?: string;
}

export interface AbsenceReport {
  id: string;
  userId: string;
  userName: string;
  userNim: string;
  kejuruanId: string;
  kejuruanName: string;
  date: string;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNotes?: string;
}

export type HalfDaySession = 'pagi' | 'siang';

export interface LeaveRequestLog {
  id: string;
  leaveRequestId: string;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
  action: string;
  fromStatus?: string;
  toStatus?: string;
  details?: any;
  createdAt: string;
}

export interface LeaveRequest {
  id: string;
  userId: string;
  userName: string;
  userNim: string;
  kejuruanId: string;
  kejuruanName: string;
  type: 'izin' | 'sakit';
  startDate: string;
  endDate: string;
  daysCount: number;
  reason: string;
  attachmentName?: string;
  attachmentUrl?: string;
  // ID publik Cloudinary agar lampiran dapat dikelola kembali.
  attachmentPublicId?: string;
  // Izin setengah hari: peserta tetap boleh presensi pada sesi yang tidak diizinkan.
  halfDay?: boolean;
  halfDaySession?: HalfDaySession;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  submittedAt: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNotes?: string;
  logs?: LeaveRequestLog[];
}

export interface AttendanceSettings {
  startTime: string; // "08:00"
  lateLimitTime: string; // "08:15"
  // Poin yang dipotong dari peserta per menit keterlambatan check-in. Default 1.
  latePointPenaltyPerMinute: number;
  // Poin yang dipotong dari peserta per hari kerja yang tidak absen. Default 1.
  absentPointPenaltyPerDay: number;
  endTime: string; // "17:00"
  allowCheckoutStart: string; // "16:00"
  // Batas maksimal hari izin/sakit per bulan untuk peringatan otomatis.
  maxLeaveDaysPerMonth: number;
  workDays: number[]; // 1 = Senin, 5 = Jumat
  // Mode kerja yang diizinkan untuk presensi.
  enabledWorkModes?: Array<'WFO' | 'WFH' | 'WFA'>;
  // URL gambar tanda tangan & cap digital untuk laporan rekap (Excel).
  signatureUrl?: string;
  stampUrl?: string;
  // Tanggal khusus: libur, cuti bersama, atau tanpa kegiatan. Presensi/Alpha dilewati.
  specialDays?: WorkCalendarDay[];
  officeLocation: {
    lat: number;
    lng: number;
    name: string;
    radiusMeters: number;
  };
}

export type MissionDifficulty = 'Mudah' | 'Sedang' | 'Tantangan';

export interface Mission {
  id: string;
  title: string;
  description: string;
  kejuruanId: string;
  kejuruanName: string;
  mentorId: string;
  mentorName: string;
  points: number; // e.g., 50, 100, 150, 200
  difficulty: MissionDifficulty;
  dueDate: string; // YYYY-MM-DD
  createdAt: string;
  status: 'active' | 'archived';
  category?: string;
  submissionGuide?: string;
  autoCertificate?: boolean;
  certificateReleaseDate?: string;
  certificateTitle?: string;
}

export type SubmissionStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** Notifikasi umum yang disimpan di server (inbox + push). */
export interface InboxNotification {
  id: string;
  title: string;
  body: string;
  tone: 'info' | 'warning' | 'danger' | 'success';
  tab: string;
  payload?: unknown;
  read: boolean;
  readAt?: string;
  createdAt: string;
}

export type DailyReportStatus = 'pending' | 'approved' | 'rejected';

export interface DailyReport {
  id: string;
  traineeId: string;
  traineeName: string;
  traineeNim: string;
  traineeAvatar: string;
  kejuruanId: string;
  kejuruanName: string;
  date: string;            // YYYY-MM-DD — harus satu per hari per user
  description: string;     // catatan kegiatan hari itu
  photoUrl?: string;       // base64 data URL foto laporan
  photoName?: string;      // nama file asli
  submissionLink?: string; // tautan kumpul tugas (GitHub, Drive, dll)
  status: DailyReportStatus;
  submittedAt: string;     // ISO string
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNotes?: string;    // komentar mentor / admin
}

export interface MentorDailyReport {
  id: string;
  mentorId: string;
  mentorName: string;
  mentorNim: string;
  kejuruanId?: string;
  kejuruanName?: string;
  date: string;
  activities: string;
  achievements: string;
  obstacles: string;
  nextPlan: string;
  submittedAt: string;
}

export type ScheduleCategory = 'pelatihan' | 'kegiatan' | 'evaluasi' | 'libur' | 'lainnya';

export type ScheduleAudience = 'peserta' | 'mentor' | 'semua';

export interface ActivitySchedule {
  id: string;
  title: string;
  description?: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime?: string; // HH:mm
  location?: string;
  category: ScheduleCategory;
  // Ditujukan untuk peserta, mentor, atau semua pengguna.
  audience: ScheduleAudience;
  // Kosong berarti agenda berlaku untuk semua peserta.
  kejuruanId?: string;
  kejuruanName?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt?: string;
}

export interface RewardItem {
  id: string;
  title: string;
  description: string;
  pointsCost: number;
  stock: number;
  imageUrl: string;
  imagePublicId?: string;
  category: string;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type RewardRedemptionStatus = 'pending' | 'ready' | 'completed' | 'cancelled';

export interface RewardRedemption {
  id: string;
  rewardId: string;
  rewardTitle: string;
  traineeId: string;
  traineeName: string;
  pointsSpent: number;
  status: RewardRedemptionStatus;
  pickupCode: string;
  redeemedAt?: string;
  completedAt?: string;
  updatedBy?: string;
  updatedAt?: string;
  notes: string;
}

export interface RewardPointBalance {
  earnedPoints: number;
  latePenaltyPoints: number;
  absentPenaltyPoints: number;
  absentDays: number;
  pointsSpent: number;
  netBalance: number;
  availablePoints: number;
}

export interface InternshipCertificate {
  id: string;
  traineeId: string;
  traineeName: string;
  traineeNim: string;
  title: string;
  description: string;
  certificateNumber: string;
  portfolioUrl: string;
  source?: 'manual' | 'mission' | 'batch_award' | 'batch_completion';
  status?: 'issued' | 'revoked';
  cancelledAt?: string;
  missionId?: string;
  submissionId?: string;
  batchId?: string;
  availableFrom?: string;
  isAvailable?: boolean;
  issuedDate: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileUrl: string;
  issuedBy: string;
  issuedByName: string;
  createdAt?: string;
}

export type AttendanceRevisionStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface AttendanceRevisionRequest {
  id: string;
  attendanceRecordId: string;
  userId: string;
  userName?: string;
  userNim?: string;
  kejuruanId?: string;
  kejuruanName?: string;
  attendanceDate: string;
  currentStatus: AttendanceStatus;
  requestedStatus: AttendanceStatus;
  reason: string;
  status: AttendanceRevisionStatus;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNotes?: string;
  createdAt?: string;
  requiresAdminReview?: boolean;
  completedBatchName?: string;
}

export interface TraineeReportCard {
  id: string;
  traineeId: string;
  traineeName: string;
  traineeNim: string;
  batchId?: string;
  batchName?: string;
  kejuruanId?: string;
  kejuruanName?: string;
  periodStart?: string;
  periodEnd?: string;
  totalWorkDays: number;
  presentDays: number;
  lateDays: number;
  leaveDays: number;
  sickDays: number;
  alphaDays: number;
  attendanceRate: number;
  missionPoints: number;
  latePenaltyPoints: number;
  absentPenaltyPoints: number;
  finalPoints: number;
  batchRank?: number | null;
  batchSize?: number | null;
  grade?: string;
  summary: string;
  payload?: any;
  published: boolean;
  createdAt?: string;
}

export interface MissionSubmission {
  id: string;
  missionId: string;
  missionTitle: string;
  traineeId: string;
  traineeName: string;
  traineeNim: string;
  traineeAvatar: string;
  kejuruanId: string;
  kejuruanName: string;
  submissionLink?: string;
  notes: string;
  points: number;
  submittedAt: string;
  status: SubmissionStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  feedback?: string;
}
