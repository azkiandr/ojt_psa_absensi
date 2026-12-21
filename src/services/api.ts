import {
  User, Kejuruan, AttendanceRecord, LeaveRequest, AttendanceSettings,
  Mission, MissionSubmission, DailyReport, MentorDailyReport, ActivitySchedule,
  TraineeHallOfFameEntry, MentorHallOfFameEntry, RewardItem, RewardRedemption, RewardPointBalance,
  InternshipCertificate, Batch, AttendanceRevisionRequest, TraineeReportCard, InboxNotification
} from '../types';
import type { CertificateSettings, CertificateTemplatePreset } from '../utils/certificateLayout';
import { compressImageFile } from '../utils/imageCompression';

function resolveApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(raw);
  if (
    isLoopback &&
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    return '';
  }
  return raw;
}

const API_BASE_URL = resolveApiBaseUrl();

/** Ubah path lampiran internal (mis. `/api/leaves/attachments/...`) menjadi URL siap pakai. */
export function resolveAssetUrl(url?: string | null): string {
  if (!url) return '';
  if (/^(https?:|blob:|data:)/i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

export interface LoginResponse {
  success: boolean;
  message: string;
  token?: string;
  user?: User;
}

export interface MeResponse {
  success: boolean;
  user?: User;
  tokenPayload?: any;
  message?: string;
}

export interface HealthResponse {
  status: string;
  database: string;
  jwt: string;
  timestamp: string;
  error?: string;
}

export interface ServerTimeResponse {
  success: boolean;
  date: string;
  time: string;
  epochMs: number;
  iso: string;
  timezone: string;
}

export interface AppDataSnapshot {
  kejuruanList: Kejuruan[];
  attendanceRecords: AttendanceRecord[];
  leaveRequests: LeaveRequest[];
  settings: AttendanceSettings | null;
  missions: Mission[];
  missionSubmissions: MissionSubmission[];
  dailyReports: DailyReport[];
  schedules: ActivitySchedule[];
}

export type RankingCriterion =
  | 'attendance'
  | 'mission_points'
  | 'completed_missions'
  | 'late_penalty'
  | 'absent_penalty'
  | 'hall_of_fame';

export interface RankingSettings {
  criteria: RankingCriterion[];
  updatedBy?: string;
  updatedAt?: string;
}

export const api = {
  getToken(): string | null {
    try {
      return window.sessionStorage.getItem('hadirku_session_token');
    } catch {
      return null;
    }
  },

  setToken(token: string | null): void {
    try {
      if (token) window.sessionStorage.setItem('hadirku_session_token', token);
      else window.sessionStorage.removeItem('hadirku_session_token');
    } catch {
      // The HttpOnly cookie remains the primary session mechanism.
    }
  },

  // Helper for authenticated fetch
  async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const token = this.getToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...((options.headers as Record<string, string>) || {}),
    };

    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      headers,
      credentials: 'include',
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const isLocal = typeof window !== 'undefined' && (() => {
        const apiUrl = API_BASE_URL
          ? new URL(API_BASE_URL, window.location.origin)
          : window.location;
        return apiUrl.hostname === 'localhost' || apiUrl.hostname === '127.0.0.1';
      })();
      if (isLocal) {
        throw new Error(
          response.status === 404
            ? `Endpoint API ${endpoint} tidak ditemukan (404). Restart backend lokal dengan "npm run server".`
            : `Backend lokal tidak merespons JSON (HTTP ${response.status}) untuk ${endpoint}.`
        );
      }
      throw new Error(
        response.status === 404
          ? `Endpoint API ${endpoint} tidak ditemukan (404) pada server tujuan. Pastikan backend sudah memuat endpoint terbaru dan deploy ulang jika diperlukan.`
          : `Server tujuan tidak merespons JSON (HTTP ${response.status}) untuk ${endpoint}.`
      );
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const errorMsg = data?.error
        ? `${data?.message || `HTTP ${response.status}: Terjadi kesalahan server`} (${data.error})`
        : data?.message || `HTTP ${response.status}: Terjadi kesalahan server`;
      const error = new Error(errorMsg) as Error & { status?: number; data?: any; existingRequest?: any; code?: string };
      error.status = response.status;
      error.data = data;
      if (data?.existingRequest) error.existingRequest = data.existingRequest;
      if (data?.code) error.code = data.code;
      throw error;
    }

    return data as T;
  },

  // Check health and TiDB connection
  async checkHealth(): Promise<HealthResponse> {
    return this.request<HealthResponse>('/api/health');
  },

  // Login with 8-digit code or NIM + password
  async login(credentials: {
    code?: string;
    identifier?: string;
    password?: string;
  }): Promise<LoginResponse> {
    const res = await this.request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
    if (res.token) this.setToken(res.token);
    return res;
  },

  async logoutSession(): Promise<void> {
    try {
      await this.request('/api/auth/logout', { method: 'POST' });
    } finally {
      this.setToken(null);
    }
  },

  // Get current authenticated user profile via JWT
  async getMe(): Promise<MeResponse> {
    return this.request<MeResponse>('/api/auth/me');
  },

  async getAppData(): Promise<{ success: boolean } & AppDataSnapshot> {
    return this.request<{ success: boolean } & AppDataSnapshot>('/api/app-data');
  },

  async getAttendanceRecords(): Promise<{ success: boolean; attendanceRecords: AttendanceRecord[] }> {
    return this.request<{ success: boolean; attendanceRecords: AttendanceRecord[] }>('/api/app-data/attendance');
  },

  async getTraineeHallOfFame(): Promise<{ success: boolean; trainees: TraineeHallOfFameEntry[] }> {
    return this.request<{ success: boolean; trainees: TraineeHallOfFameEntry[] }>('/api/app-data/hall-of-fame/trainees');
  },

  async getMentorHallOfFame(): Promise<{ success: boolean; mentors: MentorHallOfFameEntry[] }> {
    return this.request<{ success: boolean; mentors: MentorHallOfFameEntry[] }>('/api/app-data/hall-of-fame/mentors');
  },

  async resetTraineeHallOfFamePoints(): Promise<{ success: boolean; count: number; message: string }> {
    return this.request<{ success: boolean; count: number; message: string }>('/api/app-data/hall-of-fame/reset-trainee-points', {
      method: 'POST',
    });
  },

  async resetMentorMissionData(): Promise<{ success: boolean; missions: number; submissions: number; message: string }> {
    return this.request<{ success: boolean; missions: number; submissions: number; message: string }>('/api/app-data/missions/reset', {
      method: 'POST',
    });
  },

  async saveAppData(data: AppDataSnapshot): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/api/app-data', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async reviewDailyReport(id: string, status: 'approved' | 'rejected', reviewNotes: string): Promise<{ success: boolean; message: string; report: DailyReport }> {
    return this.request(`/api/app-data/daily-reports/${encodeURIComponent(id)}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ status, reviewNotes }),
    });
  },

  async submitDailyReport(report: DailyReport): Promise<{ success: boolean; message: string; report: DailyReport }> {
    return this.request('/api/app-data/daily-reports', {
      method: 'POST',
      body: JSON.stringify(report),
    });
  },

  async getMentorDailyReports(): Promise<{ success: boolean; reports: MentorDailyReport[] }> {
    return this.request('/api/app-data/mentor-daily-reports');
  },

  async submitMentorDailyReport(report: Pick<MentorDailyReport, 'date' | 'activities' | 'achievements' | 'obstacles' | 'nextPlan'>): Promise<{ success: boolean; message: string; report: MentorDailyReport }> {
    return this.request('/api/app-data/mentor-daily-reports', {
      method: 'POST',
      body: JSON.stringify(report),
    });
  },

  async updateMentorDailyReport(id: string, report: Pick<MentorDailyReport, 'date' | 'activities' | 'achievements' | 'obstacles' | 'nextPlan'>): Promise<{ success: boolean; message: string; report: MentorDailyReport }> {
    return this.request(`/api/app-data/mentor-daily-reports/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(report),
    });
  },

  async deleteMentorDailyReport(id: string): Promise<{ success: boolean; message: string }> {
    return this.request(`/api/app-data/mentor-daily-reports/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async createSchedule(schedule: Omit<ActivitySchedule, 'id' | 'createdBy' | 'createdByName' | 'createdAt' | 'updatedAt'>): Promise<{ success: boolean; message: string; schedule: ActivitySchedule }> {
    return this.request<{ success: boolean; message: string; schedule: ActivitySchedule }>('/api/app-data/schedules', {
      method: 'POST',
      body: JSON.stringify(schedule),
    });
  },

  async updateSchedule(id: string, updates: Partial<Omit<ActivitySchedule, 'id' | 'createdBy' | 'createdByName' | 'createdAt'>>): Promise<{ success: boolean; message: string; schedule: ActivitySchedule }> {
    return this.request<{ success: boolean; message: string; schedule: ActivitySchedule }>(`/api/app-data/schedules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async deleteSchedule(id: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/api/app-data/schedules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async saveAttendanceSettings(settings: AttendanceSettings): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/api/app-data/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  },

  async getRankingSettings(): Promise<{ success: boolean; settings: RankingSettings }> {
    return this.request<{ success: boolean; settings: RankingSettings }>('/api/ranking-settings');
  },

  async saveRankingSettings(criteria: RankingCriterion[]): Promise<{ success: boolean; message?: string; settings: RankingSettings }> {
    return this.request<{ success: boolean; message?: string; settings: RankingSettings }>('/api/ranking-settings', {
      method: 'PUT',
      body: JSON.stringify({ criteria }),
    });
  },

  async getServerTime(): Promise<ServerTimeResponse> {
    return this.request<ServerTimeResponse>('/api/server-time', {
      cache: 'no-store',
    });
  },

  async saveAttendanceRecord(record: AttendanceRecord): Promise<{ success: boolean; message: string; duplicate?: boolean; attendanceRecord: AttendanceRecord }> {
    return this.request<{ success: boolean; message: string; duplicate?: boolean; attendanceRecord: AttendanceRecord }>('/api/app-data/attendance', {
      method: 'PUT',
      body: JSON.stringify(record),
    });
  },

  async getAttendanceAudits(attendanceId: string): Promise<{ success: boolean; audits: any[]; message?: string }> {
    return this.request<{ success: boolean; audits: any[]; message?: string }>(`/api/app-data/attendance/${encodeURIComponent(attendanceId)}/audits`);
  },

  async cancelAttendanceApproval(id: string, reason: string): Promise<{ success: boolean; message: string; attendanceRecord?: AttendanceRecord }> {
    return this.request<{ success: boolean; message: string; attendanceRecord?: AttendanceRecord }>(`/api/app-data/attendance/${encodeURIComponent(id)}/cancel-approval`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    });
  },

  async resetAttendanceRecords(): Promise<{ success: boolean; count: number; message: string }> {
    return this.request<{ success: boolean; count: number; message: string }>('/api/attendance/reset', {
      method: 'DELETE',
    });
  },

  async deleteAppData(collection: string, id: string): Promise<{ success: boolean }> {
    return this.request<{ success: boolean }>(`/api/app-data/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // Get all users from TiDB (Admin / Mentor only)
  async getUsers(): Promise<{ success: boolean; users: User[] }> {
    return this.request<{ success: boolean; users: User[] }>('/api/users');
  },

  // Create user (Mentor or Trainee by Admin)
  async createUser(userData: Omit<User, 'id'>): Promise<{ success: boolean; message: string; user: User }> {
    return this.request<{ success: boolean; message: string; user: User }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(userData),
    });
  },

  // Batch import users (Excel Trainee Import)
  async batchImportUsers(users: Partial<User>[]): Promise<{ success: boolean; count: number; message: string; createdUsers?: User[] }> {
    return this.request<{ success: boolean; count: number; message: string; createdUsers?: User[] }>('/api/users/batch', {
      method: 'POST',
      body: JSON.stringify({ users }),
    });
  },

  // Batch management (Admin only)
  async getBatches(): Promise<{ success: boolean; batches: Batch[]; message?: string }> {
    return this.request<{ success: boolean; batches: Batch[]; message?: string }>('/api/batches');
  },

  async createBatch(payload: {
    code: string;
    name: string;
    startDate: string;
    endDate: string;
    status: string;
  }): Promise<{ success: boolean; message: string; batch?: Batch }> {
    return this.request<{ success: boolean; message: string; batch?: Batch }>('/api/batches', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateBatch(id: string, payload: Partial<{
    code: string;
    name: string;
    startDate: string;
    endDate: string;
    status: string;
  }>): Promise<{ success: boolean; message: string; batch?: Batch }> {
    return this.request<{ success: boolean; message: string; batch?: Batch }>(`/api/batches/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async deleteBatch(id: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/api/batches/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async enrollTraineesInBatch(batchId: string, userIds: string[]): Promise<{ success: boolean; count: number; message: string }> {
    return this.request<{ success: boolean; count: number; message: string }>(
      `/api/batches/${encodeURIComponent(batchId)}/enrollments`,
      {
        method: 'POST',
        body: JSON.stringify({ userIds }),
      }
    );
  },

  async removeTraineeFromBatch(batchId: string, userId: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(
      `/api/batches/${encodeURIComponent(batchId)}/enrollments/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    );
  },

  // Update user
  async updateUser(id: string, updates: Partial<User>): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/api/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async setUserAttendanceAccess(id: string, enabled: boolean): Promise<{ success: boolean; enabled: boolean; message: string }> {
    return this.request<{ success: boolean; enabled: boolean; message: string }>(
      `/api/users/${encodeURIComponent(id)}/attendance-access`,
      { method: 'PATCH', body: JSON.stringify({ enabled }) }
    );
  },

  async finalizeBatch(id: string): Promise<{ success: boolean; message: string; reports: number; certificates: number }> {
    return this.request<{ success: boolean; message: string; reports: number; certificates: number }>(
      `/api/batches/${encodeURIComponent(id)}/finalize`,
      { method: 'POST' }
    );
  },

  async getAttendanceRevisions(filters: { status?: string; batchId?: string } = {}): Promise<{
    success: boolean;
    requests: AttendanceRevisionRequest[];
  }> {
    const params = new URLSearchParams();
    if (filters.status) params.set('status', filters.status);
    if (filters.batchId) params.set('batchId', filters.batchId);
    return this.request(`/api/attendance-revisions${params.toString() ? `?${params.toString()}` : ''}`);
  },

  async createAttendanceRevision(payload: {
    attendanceDate: string;
    requestedStatus: string;
    reason: string;
  }): Promise<{ success: boolean; message: string; request: AttendanceRevisionRequest }> {
    return this.request('/api/attendance-revisions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async reviewAttendanceRevision(
    id: string,
    status: 'approved' | 'rejected',
    notes: string
  ): Promise<{ success: boolean; message: string }> {
    return this.request(`/api/attendance-revisions/${encodeURIComponent(id)}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ status, notes }),
    });
  },

  async cancelAttendanceRevisionApproval(id: string, reason: string): Promise<{ success: boolean; message: string }> {
    return this.request(`/api/attendance-revisions/${encodeURIComponent(id)}/cancel-approval`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    });
  },

  async cancelMissionApproval(id: string, reason: string): Promise<{ success: boolean; message: string }> {
    return this.request(`/api/missions/submissions/${encodeURIComponent(id)}/cancel-approval`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    });
  },

  async getReportCards(filters: { batchId?: string; traineeId?: string } = {}): Promise<{
    success: boolean;
    reportCards: TraineeReportCard[];
  }> {
    const params = new URLSearchParams();
    if (filters.batchId) params.set('batchId', filters.batchId);
    if (filters.traineeId) params.set('traineeId', filters.traineeId);
    return this.request(`/api/report-cards${params.toString() ? `?${params.toString()}` : ''}`);
  },

  async getReportCard(id: string): Promise<{ success: boolean; reportCard: TraineeReportCard }> {
    return this.request(`/api/report-cards/${encodeURIComponent(id)}`);
  },

  async updateMyAvatar(avatar: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/api/profile/avatar', {
      method: 'PUT',
      body: JSON.stringify({ avatar }),
    });
  },

  async updateMyProfile(payload: { email?: string; signatureUrl?: string }): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async changePassword(payload: { currentPassword: string; newPassword: string }): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async uploadImageToCloudinary(payload: { file: File; folder: string; compress?: boolean }): Promise<{ success: boolean; url?: string; publicId?: string; message: string }> {
    const signedUpload = await this.request<{
      success: boolean;
      cloudName: string;
      apiKey: string;
      folder: string;
      timestamp: number;
      signature: string;
    }>('/api/upload/signature', {
      method: 'POST',
      body: JSON.stringify({ folder: payload.folder }),
    });

    // Semua upload gambar dikompresi terpusat supaya hemat bandwidth & storage.
    // Untuk foto profil (compress: false) dipakai file asli agar kualitas tidak turun.
    let uploadFile = payload.file;
    if (payload.compress !== false) {
      try {
        const isPng = payload.file.type === 'image/png';
        const compressed = await compressImageFile(payload.file, {
          mimeType: isPng ? 'image/png' : 'image/jpeg',
          quality: 0.78,
          maxDimension: isPng ? 900 : 1600,
          maxBytes: isPng ? 500 * 1024 : 800 * 1024,
        });
        uploadFile = compressed.file;
      } catch {
        uploadFile = payload.file;
      }
    }

    const formData = new FormData();
    formData.append('file', uploadFile);
    formData.append('api_key', signedUpload.apiKey);
    formData.append('folder', signedUpload.folder);
    formData.append('timestamp', String(signedUpload.timestamp));
    formData.append('signature', signedUpload.signature);

    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(signedUpload.cloudName)}/image/upload`,
      { method: 'POST', body: formData }
    );
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.secure_url) {
      throw new Error(result.error?.message || 'Gagal mengupload gambar ke Cloudinary.');
    }

    return {
      success: true,
      url: result.secure_url,
      publicId: result.public_id,
      message: 'Gambar berhasil diupload.',
    };
  },

  // Delete user
  async deleteUser(id: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/api/users/${id}`, {
      method: 'DELETE',
    });
  },

  // Clear all users by role (admin only)
  async clearUsersByRole(
    role: 'trainee' | 'mentor' | 'all'
  ): Promise<{ success: boolean; count: number; message: string }> {
    return this.request<{ success: boolean; count: number; message: string }>(`/api/users/clear/${role}`, {
      method: 'DELETE',
    });
  },

  async deleteTraineesByIds(ids: string[]): Promise<{ success: boolean; count: number; message: string }> {
    return this.request<{ success: boolean; count: number; message: string }>('/api/users/batch-delete-trainees', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  },

  /**
   * Unggah surat izin/sakit langsung ke sistem (disimpan sebagai LONGBLOB di TiDB),
   * bukan tautan Google Drive. Maksimal 2,5 MB; JPG/PNG/WEBP/PDF.
   */
  async uploadLeaveAttachment(file: File): Promise<{
    success: boolean;
    url: string;
    name: string;
    size?: number;
    message: string;
  }> {
    // Kompresi terpusat di level API: gambar surat diperkecil sebelum base64,
    // PDF diteruskan apa adanya (tidak ada recompress PDF yang aman di browser).
    let uploadFile = file;
    if (file.type.startsWith('image/')) {
      try {
        uploadFile = (await compressImageFile(file, {
          maxDimension: 1600,
          quality: 0.8,
          maxBytes: 500 * 1024,
        })).file;
      } catch {
        uploadFile = file;
      }
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Berkas surat gagal dibaca. Coba pilih ulang.'));
      reader.readAsDataURL(uploadFile);
    });

    return this.request<{
      success: boolean;
      url: string;
      name: string;
      size?: number;
      message: string;
    }>('/api/leaves/attachments', {
      method: 'POST',
      body: JSON.stringify({ fileName: uploadFile.name, mimeType: uploadFile.type, dataBase64: dataUrl }),
    });
  },

  async getLeaveRequests(): Promise<{ success: boolean; requests: LeaveRequest[] }> {
    return this.request<{ success: boolean; requests: LeaveRequest[] }>('/api/leaves');
  },

  async createLeaveRequest(data: {
    type: 'izin' | 'sakit';
    startDate: string;
    endDate: string;
    reason: string;
    attachmentUrl: string;
    attachmentName?: string;
    attachmentPublicId?: string;
    halfDay?: boolean;
    halfDaySession?: 'pagi' | 'siang';
  }): Promise<{ success: boolean; request: LeaveRequest; message: string; warning?: string; leaveUsage?: { maxDays: number; usedDays: number; requestedDays: number } }> {
    return this.request<{ success: boolean; request: LeaveRequest; message: string; warning?: string; leaveUsage?: { maxDays: number; usedDays: number; requestedDays: number } }>('/api/leaves', { method: 'POST', body: JSON.stringify(data) });
  },

  async reviewLeaveRequest(id: string, status: 'approved' | 'rejected', reviewNotes?: string): Promise<{ success: boolean; request: LeaveRequest; message: string }> {
    return this.request<{ success: boolean; request: LeaveRequest; message: string }>(`/api/leaves/${encodeURIComponent(id)}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ status, reviewNotes })
    });
  },

  async cancelLeaveRequest(id: string, reason?: string): Promise<{ success: boolean; request: LeaveRequest; message: string }> {
    return this.request<{ success: boolean; request: LeaveRequest; message: string }>(`/api/leaves/${encodeURIComponent(id)}/cancel`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    });
  },

  async cancelLeaveApproval(id: string, reason: string): Promise<{ success: boolean; request: LeaveRequest; message: string }> {
    return this.request<{ success: boolean; request: LeaveRequest; message: string }>(`/api/leaves/${encodeURIComponent(id)}/cancel-approval`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    });
  },

  async updateLeaveRequest(id: string, data: {
    type: 'izin' | 'sakit';
    startDate: string;
    endDate: string;
    reason: string;
    attachmentUrl: string;
    attachmentName?: string;
    attachmentPublicId?: string;
    halfDay?: boolean;
    halfDaySession?: 'pagi' | 'siang';
  }): Promise<{ success: boolean; request: LeaveRequest; message: string }> {
    return this.request<{ success: boolean; request: LeaveRequest; message: string }>(`/api/leaves/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  async getLeaveRequestLogs(id: string): Promise<{ success: boolean; logs: any[] }> {
    return this.request<{ success: boolean; logs: any[] }>(`/api/leaves/${encodeURIComponent(id)}/logs`);
  },

  async getMissions(): Promise<{ success: boolean; missions: Mission[] }> {
    return this.request<{ success: boolean; missions: Mission[] }>('/api/missions');
  },

  async createMission(mission: Mission): Promise<{ success: boolean; mission: Mission }> {
    return this.request<{ success: boolean; mission: Mission }>('/api/missions', {
      method: 'POST',
      body: JSON.stringify(mission),
    });
  },

  async submitMissionWork(id: string, submission: {
    submissionLink?: string;
    notes: string;
  }): Promise<{ success: boolean; message: string; submission: MissionSubmission }> {
    return this.request<{ success: boolean; message: string; submission: MissionSubmission }>(
      `/api/missions/${encodeURIComponent(id)}/submissions`,
      { method: 'POST', body: JSON.stringify(submission) }
    );
  },

  async updateMission(id: string, updates: Partial<Mission>): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/api/missions/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async deleteMission(id: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/api/missions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async reviewMissionSubmission(id: string, review: {
    status: 'approved' | 'rejected';
    feedback: string;
  }): Promise<{ success: boolean; message: string; submission: MissionSubmission }> {
    return this.request<{ success: boolean; message: string; submission: MissionSubmission }>(`/api/missions/submissions/${encodeURIComponent(id)}/review`, {
      method: 'PATCH',
      body: JSON.stringify(review),
    });
  },

  async getRewardItems(): Promise<{ success: boolean; items: RewardItem[] }> {
    return this.request('/api/rewards/items');
  },

  async getRewardBalance(): Promise<{ success: boolean; balance: RewardPointBalance }> {
    return this.request('/api/rewards/balance');
  },

  async getRewardRedemptions(): Promise<{ success: boolean; redemptions: RewardRedemption[] }> {
    return this.request('/api/rewards/redemptions');
  },

  async redeemReward(rewardId: string, requestId: string): Promise<{
    success: boolean;
    redemption: RewardRedemption;
    balance: RewardPointBalance;
  }> {
    return this.request('/api/rewards/redemptions', {
      method: 'POST',
      body: JSON.stringify({ rewardId, requestId }),
    });
  },

  async getCertificates(filters: {
    role?: string;
    batchId?: string;
    kejuruanId?: string;
    traineeId?: string;
  } = {}): Promise<{ success: boolean; certificates: InternshipCertificate[] }> {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value) params.set(key, String(value));
    });
    return this.request(`/api/rewards/certificates${params.toString() ? `?${params.toString()}` : ''}`);
  },

  async getNextCertificateNumber(issuedDate: string, userId?: string): Promise<{ success: boolean; certificateNumber: string }> {
    const params = new URLSearchParams({ issuedDate });
    if (userId) params.set('userId', userId);
    return this.request(`/api/rewards/certificates/next-number?${params.toString()}`);
  },

  async issueCertificate(payload: {
    traineeId: string;
    title: string;
    description?: string;
    certificateNumber?: string;
    portfolioUrl?: string;
    issuedDate: string;
    availableFrom?: string;
    file: File;
  }): Promise<{ success: boolean; message: string; certificate: InternshipCertificate }> {
    // Kompresi terpusat di level API: sertifikat gambar diperkecil sebelum
    // base64; PDF diteruskan apa adanya.
    let uploadFile = payload.file;
    if (payload.file.type.startsWith('image/')) {
      try {
        uploadFile = (await compressImageFile(payload.file, {
          maxDimension: 1600,
          quality: 0.8,
          maxBytes: 800 * 1024,
        })).file;
      } catch {
        uploadFile = payload.file;
      }
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Berkas sertifikat gagal dibaca. Coba pilih ulang.'));
      reader.readAsDataURL(uploadFile);
    });

    const extension = uploadFile.name.split('.').pop()?.toLowerCase() || '';
    const inferredMime = uploadFile.type || ({
      pdf: 'application/pdf',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
    } as Record<string, string>)[extension] || '';

    return this.request<{ success: boolean; message: string; certificate: InternshipCertificate }>('/api/rewards/certificates', {
      method: 'POST',
      body: JSON.stringify({
        traineeId: payload.traineeId,
        title: payload.title,
        description: payload.description || '',
        certificateNumber: payload.certificateNumber || '',
        portfolioUrl: payload.portfolioUrl || '',
        issuedDate: payload.issuedDate,
        availableFrom: payload.availableFrom || '',
        fileName: uploadFile.name,
        mimeType: inferredMime,
        dataBase64: dataUrl,
      }),
    });
  },

  async deleteCertificate(id: string): Promise<{ success: boolean; message: string }> {
    return this.request(`/api/rewards/certificates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async cancelCertificateApproval(id: string, reason: string): Promise<{ success: boolean; message: string }> {
    return this.request(`/api/rewards/certificates/${encodeURIComponent(id)}/cancel-approval`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    });
  },

  async cancelRewardApproval(id: string, reason: string): Promise<{ success: boolean; message: string }> {
    return this.request(`/api/rewards/redemptions/${encodeURIComponent(id)}/cancel-approval`, {
      method: 'PATCH',
      body: JSON.stringify({ reason }),
    });
  },

  async getCertificateSettings(): Promise<{ success: boolean; settings: CertificateSettings }> {
    return this.request<{ success: boolean; settings: CertificateSettings }>('/api/certificate-settings');
  },

  async saveCertificateSettings(settings: CertificateSettings): Promise<{
    success: boolean;
    message: string;
    settings: CertificateSettings;
  }> {
    return this.request('/api/certificate-settings', {
      method: 'PUT',
      body: JSON.stringify({ settings }),
    });
  },

  async getCertificateTemplatePresets(): Promise<{
    success: boolean;
    presets: CertificateTemplatePreset[];
  }> {
    return this.request('/api/certificate-settings/presets');
  },

  async createCertificateTemplatePreset(payload: { name: string; settings: CertificateSettings }): Promise<{
    success: boolean;
    message: string;
    preset: CertificateTemplatePreset;
  }> {
    return this.request('/api/certificate-settings/presets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateCertificateTemplatePreset(id: string, payload: { name: string; settings: CertificateSettings }): Promise<{
    success: boolean;
    message: string;
    preset: CertificateTemplatePreset;
  }> {
    return this.request(`/api/certificate-settings/presets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async deleteCertificateTemplatePreset(id: string): Promise<{ success: boolean; message: string }> {
    return this.request(`/api/certificate-settings/presets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async getNotifications(limit = 100): Promise<{
    success: boolean;
    notifications: InboxNotification[];
    unread: number;
  }> {
    return this.request(`/api/notifications?limit=${limit}`);
  },

  async markNotificationRead(id: string): Promise<{ success: boolean; updated: number }> {
    return this.request(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' });
  },

  async markAllNotificationsRead(): Promise<{ success: boolean; updated: number }> {
    return this.request('/api/notifications/read-all', { method: 'PATCH' });
  },

  async createRewardItem(item: Omit<RewardItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<{
    success: boolean;
    item: RewardItem;
  }> {
    return this.request('/api/rewards/items', {
      method: 'POST',
      body: JSON.stringify(item),
    });
  },

  async updateRewardItem(id: string, item: Omit<RewardItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<{
    success: boolean;
    message: string;
  }> {
    return this.request(`/api/rewards/items/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(item),
    });
  },

  async deleteRewardItem(id: string): Promise<{
    success: boolean;
    message: string;
  }> {
    return this.request(`/api/rewards/items/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async updateRewardRedemption(id: string, status: RewardRedemption['status'], notes: string): Promise<{
    success: boolean;
    message: string;
  }> {
    return this.request(`/api/rewards/redemptions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, notes }),
    });
  },
};
