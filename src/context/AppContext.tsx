import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  User,
  Kejuruan,
  AttendanceRecord,
  LeaveRequest,
  AttendanceSettings,
  AttendanceStatus,
  VerificationStatus,
  Mission,
  MissionSubmission,
  DailyReport,
  ActivitySchedule,
  AbsenceReport,
  InboxNotification
} from '../types';
import {
  DEFAULT_CERTIFICATE_SETTINGS,
  normalizeCertificateSettings,
  type CertificateSettings,
} from '../utils/certificateLayout';
import {
  INITIAL_KEJURUAN,
  INITIAL_SETTINGS,
} from '../data/mockData';
import { getTodayDateString, getCurrentTimeWIB, isWeekend, isWorkingDay, WORK_DAYS, getSpecialDay, SPECIAL_DAY_LABELS, mergeSpecialDaysWithNationalHolidays } from '../utils/dateUtils';
import { distanceInMeters } from '../utils/geoUtils';
import { countLeaveDays, findLeaveConflict } from '../utils/leaveUtils';
import { computeLatePenalty, computeAbsentPenalty, isLateCheckIn, normalizeLatePointPenaltyPerMinute, normalizeAbsentPointPenaltyPerDay, DEFAULT_LATE_POINT_PENALTY_PER_MINUTE } from '../utils/latePenalty';
import { generate8DigitLoginCode, generateDefaultPassword } from '../utils/randomCredentials';
import { canonicalizeKejuruanCatalog, isShortKejuruanCode, suggestKejuruanCode, kejuruanShortCode } from '../utils/kejuruanCodes';
import confetti from 'canvas-confetti';
import { api } from '../services/api';

interface AppContextType {
  currentUser: User;
  users: User[];
  kejuruanList: Kejuruan[];
  attendanceRecords: AttendanceRecord[];
  leaveRequests: LeaveRequest[];
  settings: AttendanceSettings;
  certificateSettings: CertificateSettings;
  notifications: InboxNotification[];
  unreadNotificationCount: number;
  missions: Mission[];
  missionSubmissions: MissionSubmission[];
  schedules: ActivitySchedule[];
  activeTab: string;
  isAuthenticated: boolean;
  authReady: boolean;
  jwtToken: string | null;
  tidbStatus: 'connected' | 'connecting' | 'error' | 'offline';
  setActiveTab: (tab: string) => void;
  // Auth methods
  loginWithCode: (code: string, password?: string) => Promise<{ success: boolean; message: string; user?: User }>;
  loginWithAdmin: (identifier: string, password?: string) => Promise<{ success: boolean; message: string; user?: User }>;
  logout: () => void;
  refreshUsers: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; message: string }>;
  // Clock in/out actions
  refreshAttendanceRecords: () => Promise<void>;
  resetAttendanceRecords: () => Promise<{ success: boolean; count: number; message: string }>;
  clockIn: (notes?: string, photoUrl?: string, coordinates?: { lat: number; lng: number }, workMode?: 'WFO' | 'WFH' | 'WFA', locationLabel?: string) => Promise<{ success: boolean; message: string }>;
  clockOut: (notes?: string, coordinates?: { lat: number; lng: number }, earlyLeaveReason?: string) => Promise<{ success: boolean; message: string }>;
  getTodayRecordForUser: (userId: string) => AttendanceRecord | undefined;
  // Leave request actions
  submitLeaveRequest: (req: {
    type: 'izin' | 'sakit';
    startDate: string;
    endDate: string;
    reason: string;
    attachmentUrl: string;
    attachmentName?: string;
    attachmentPublicId?: string;
    halfDay?: boolean;
    halfDaySession?: 'pagi' | 'siang';
  }) => Promise<{ success: boolean; message: string; code?: string; existingRequest?: any }>;
  reviewLeaveRequest: (
    id: string,
    status: 'approved' | 'rejected',
    reviewNotes?: string
  ) => Promise<{ success: boolean; message: string }>;
  cancelLeaveApproval: (id: string, reason: string) => Promise<{ success: boolean; message: string }>;
  cancelLeaveRequest: (id: string, reason?: string) => Promise<{ success: boolean; message: string }>;
  updateLeaveRequest: (id: string, req: {
    type: 'izin' | 'sakit';
    startDate: string;
    endDate: string;
    reason: string;
    attachmentUrl: string;
    attachmentName?: string;
    attachmentPublicId?: string;
    halfDay?: boolean;
    halfDaySession?: 'pagi' | 'siang';
  }) => Promise<{ success: boolean; message: string; code?: string; existingRequest?: any }>;
  // Status Alpha otomatis & pelaporan absensi (alur koreksi admin)
  autoMarkAlpha: (userId: string, date: string) => Promise<{ success: boolean; message: string }>;
  absenceReports: AbsenceReport[];
  submitAbsenceReport: (data: { userId: string; date: string; reason: string }) => Promise<{ success: boolean; message: string }>;
  reviewAbsenceReport: (id: string, status: 'resolved' | 'dismissed', reviewNotes?: string) => Promise<{ success: boolean; message: string }>;
  // Missions & Points system
  refreshMissions: () => Promise<void>;
  resetTraineeHallOfFamePoints: () => Promise<{ success: boolean; count: number; message: string }>;
  resetMentorMissionData: () => Promise<{ success: boolean; missions: number; submissions: number; message: string }>;
  addMission: (missionData: Omit<Mission, 'id' | 'createdAt'>) => Promise<void>;
  updateMission: (id: string, updates: Partial<Mission>) => void;
  deleteMission: (id: string) => Promise<void>;
  submitMissionWork: (submissionData: {
    missionId: string;
    submissionLink?: string;
    notes: string;
  }) => Promise<{ success: boolean; message: string }>;
  reviewMissionSubmission: (
    submissionId: string,
    status: 'approved' | 'rejected',
    feedback?: string
  ) => Promise<void>;
  getUserPoints: (userId: string) => number;
  // Penalti telat yang sudah berlaku setelah check-out dan verifikasi.
  getLatePenaltyPoints: (userId: string) => number;
  // Total poin yang dipotong karena hari kerja tanpa absen (sejak Oktober).
  getAbsentPenaltyPoints: (userId: string) => number;
  // Daily Reports
  dailyReports: DailyReport[];
  submitDailyReport: (data: {
    date: string;
    description: string;
    photoUrl?: string;
    photoName?: string;
    submissionLink?: string;
  }) => Promise<{ success: boolean; message: string }>;
  reviewDailyReport: (
    reportId: string,
    status: 'approved' | 'rejected',
    reviewNotes?: string
  ) => Promise<{ success: boolean; message: string }>;
  // Jadwal kegiatan mendatang
  addSchedule: (
    schedule: Omit<ActivitySchedule, 'id' | 'createdBy' | 'createdByName' | 'createdAt' | 'updatedAt'>
  ) => Promise<{ success: boolean; message: string }>;
  updateSchedule: (
    id: string,
    updates: Partial<Omit<ActivitySchedule, 'id' | 'createdBy' | 'createdByName' | 'createdAt'>>
  ) => Promise<{ success: boolean; message: string }>;
  deleteSchedule: (id: string) => Promise<{ success: boolean; message: string }>;
  // Attendance management & hierarchical verification
  verifyAttendance: (recordId: string, status: 'verified' | 'rejected', reason?: string) => void;
  markAttendanceStatus: (
    recordId: string,
    newStatus: AttendanceStatus,
    newVerification?: VerificationStatus,
    correctionReason?: string
  ) => void;
  cancelAttendanceApproval: (recordId: string, reason: string) => Promise<{ success: boolean; message: string }>;
  manualAddOrUpdateAttendance: (
    userId: string,
    date: string,
    status: AttendanceStatus,
    checkInTime?: string,
    notes?: string,
    correctionReason?: string
  ) => void;
  // User & Kejuruan management
  addUser: (userData: Omit<User, 'id'>) => Promise<{ success: boolean; message: string; user?: User }>;
  updateUser: (id: string, updates: Partial<User>) => Promise<{ success: boolean; message: string }>;
  setUserAttendanceAccess: (id: string, enabled: boolean) => Promise<{ success: boolean; message: string }>;
  updateMyAvatar: (avatar: string) => Promise<{ success: boolean; message: string }>;
  updateMyProfile: (payload: { email?: string; signatureUrl?: string }) => Promise<{ success: boolean; message: string }>;
  deleteUser: (id: string) => Promise<{ success: boolean; message: string }>;
  deleteUsersByRole: (role: 'trainee' | 'mentor' | 'all') => Promise<{ success: boolean; count: number; message: string }>;
  deleteTraineesByIds: (ids: string[]) => Promise<{ success: boolean; count: number; message: string }>;
  importUsers: (importedUsers: Partial<User>[]) => Promise<{ success: boolean; count: number; message: string }>;
  regenerateUserCredentials: (userId: string) => Promise<{ loginCode: string; password: string; success: boolean; message?: string }>;
  addKejuruan: (kjData: Omit<Kejuruan, 'id'>) => void;
  updateKejuruan: (id: string, updates: Partial<Kejuruan>) => void;
  updateSettings: (newSettings: Partial<AttendanceSettings>) => Promise<{ success: boolean; message: string }>;
  saveCertificateSettings: (settings: CertificateSettings) => Promise<{ success: boolean; message: string }>;
  refreshNotifications: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  resetToDefaultData: () => void;
}

type AutosaveSnapshot = {
  kejuruanList: Kejuruan[];
  attendanceRecords: AttendanceRecord[];
  leaveRequests: LeaveRequest[];
  missionSubmissions: MissionSubmission[];
};

function changedRows<T extends { id: string }>(current: T[], saved: T[]): T[] {
  const savedById = new Map<string, string>();
  saved.forEach(row => savedById.set(row.id, JSON.stringify(row)));
  return current.filter(row => savedById.get(row.id) !== JSON.stringify(row));
}

function mergeSavedRows<T extends { id: string }>(saved: T[], updated: T[]): T[] {
  const rows = new Map<string, T>();
  saved.forEach(row => rows.set(row.id, row));
  updated.forEach(row => rows.set(row.id, row));
  return [...rows.values()];
}

const AppContext = createContext<AppContextType | undefined>(undefined);


export const syncMissionsStatus = (rawMissions: Mission[], rawSubmissions: MissionSubmission[]): Mission[] => {
  const today = getTodayDateString();
  return rawMissions.map(m => {
    const isPastDue = Boolean(m.dueDate && m.dueDate < today);
    const hasSubmission = rawSubmissions.some(s => s.missionId === m.id);
    if (m.status === 'active' && (isPastDue || hasSubmission)) {
      return { ...m, status: 'archived' };
    }
    return m;
  });
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string>('');

  // Marker for a session restored from the server cookie or the tab-scoped bearer fallback.
  const [jwtToken, setJwtToken] = useState<string | null>(null);
  const [tidbStatus, setTidbStatus] = useState<'connected' | 'connecting' | 'error' | 'offline'>('connecting');

  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [appDataReady, setAppDataReady] = useState(false);
  const attendanceWriteRef = useRef<Promise<void> | null>(null);
  const attendanceRevisionRef = useRef(0);
  const autosaveBaselineRef = useRef<AutosaveSnapshot | null>(null);

  // Verify JWT session and check TiDB health on startup
  useEffect(() => {
    let isMounted = true;
    const initAuthSession = async () => {
      try {
        const health = await api.checkHealth();
        if (isMounted) {
          if (health?.status === 'online' && health?.database?.includes('TiDB')) {
            setTidbStatus('connected');
          } else {
            setTidbStatus('offline');
          }
        }
      } catch (e) {
        if (isMounted) setTidbStatus('offline');
      }

      try {
          const res = await api.getMe();
          if (isMounted && res.success && res.user) {
            setJwtToken('cookie-session');
            setUsers([res.user]);
            setCurrentUserId(res.user.id);
            setIsAuthenticated(true);
            if (res.user.role === 'admin' || res.user.role === 'mentor') {
              try {
                const usersRes = await api.getUsers();
                if (isMounted && usersRes.success && usersRes.users && usersRes.users.length > 0) {
                  setUsers(usersRes.users);
                }
              } catch (e) {
                console.warn('Could not fetch users list from TiDB:', e);
              }
            } else {
              setUsers(prev => {
                const idx = prev.findIndex(u => u.id === res.user!.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = { ...next[idx], ...res.user! };
                  return next;
                }
                return [res.user!, ...prev];
              });
            }
          } else if (isMounted) {
            setJwtToken(null);
            setIsAuthenticated(false);
          }
        } catch {
          if (isMounted) {
            setJwtToken(null);
            setIsAuthenticated(false);
          }
        } finally {
          if (isMounted) setAuthReady(true);
        }
    };

    initAuthSession();
    return () => {
      isMounted = false;
    };
  }, []);

  const [kejuruanList, setKejuruanList] = useState<Kejuruan[]>(() => {
    return INITIAL_KEJURUAN;
  });

  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);

  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);

  const [absenceReports, setAbsenceReports] = useState<AbsenceReport[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem('hadirku_absence_reports_v1');
      return saved ? (JSON.parse(saved) as AbsenceReport[]) : [];
    } catch {
      return [];
    }
  });

  const [settings, setSettings] = useState<AttendanceSettings>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('hadirku_settings_v2') : null;
    if (!saved) return INITIAL_SETTINGS;

    try {
      const parsed = JSON.parse(saved) as AttendanceSettings;
      const legacyOfficePin = parsed.officeLocation?.lat === -6.921024681282541 && parsed.officeLocation?.lng === 107.6750205521894;
      return {
        ...INITIAL_SETTINGS,
        ...parsed,
        officeLocation: {
          ...INITIAL_SETTINGS.officeLocation,
          ...parsed.officeLocation,
          ...(legacyOfficePin ? {
            lat: INITIAL_SETTINGS.officeLocation.lat,
            lng: INITIAL_SETTINGS.officeLocation.lng
          } : {})
        }
      };
    } catch {
      return INITIAL_SETTINGS;
    }
  });

  const [certificateSettings, setCertificateSettings] = useState<CertificateSettings>(DEFAULT_CERTIFICATE_SETTINGS);

  const [notifications, setNotifications] = useState<InboxNotification[]>([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);

  const [missions, setMissions] = useState<Mission[]>([]);

  const [missionSubmissions, setMissionSubmissions] = useState<MissionSubmission[]>([]);

  const [dailyReports, setDailyReports] = useState<DailyReport[]>([]);

  const [schedules, setSchedules] = useState<ActivitySchedule[]>([]);

  const [activeTab, _setActiveTab] = useState<string>(() => {
    if (typeof window === 'undefined') return 'dashboard';
    const tab = new URLSearchParams(window.location.search).get('tab');
    return tab && /^[a-z0-9-]+$/.test(tab) ? tab : 'dashboard';
  });
  const setActiveTab = (tab: string) => {
    _setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.search = '';
      url.searchParams.set('tab', tab);
      window.history.replaceState(null, '', url.toString());
    }
  };

  // Refresh the role-scoped leave list from Diva's dedicated leave endpoint.
  useEffect(() => {
    if (!jwtToken) return;
    let isMounted = true;
    api.getLeaveRequests()
      .then(res => {
        if (isMounted && res.success) setLeaveRequests(res.requests);
      })
      .catch(error => console.warn('Could not fetch leave requests from TiDB:', error));
    return () => { isMounted = false; };
  }, [jwtToken, currentUserId]);

  useEffect(() => {
    localStorage.setItem('hadirku_settings_v2', JSON.stringify(settings));
  }, [settings]);

  const refreshNotifications = useCallback(async () => {
    if (!jwtToken) return;
    try {
      const res = await api.getNotifications();
      if (!res.success) return;
      setNotifications(res.notifications || []);
      setUnreadNotificationCount(Number(res.unread || 0));
    } catch (error) {
      console.warn('[TiDB] Gagal memuat inbox notifikasi:', error);
    }
  }, [jwtToken]);

  useEffect(() => {
    if (!jwtToken) {
      setNotifications([]);
      setUnreadNotificationCount(0);
      return;
    }
    void refreshNotifications();
    const timer = window.setInterval(() => void refreshNotifications(), 60_000);
    return () => window.clearInterval(timer);
  }, [jwtToken, refreshNotifications]);

  useEffect(() => {
    if (!jwtToken) return;
    let active = true;
    api.getCertificateSettings()
      .then(res => {
        if (active && res.success) setCertificateSettings(normalizeCertificateSettings(res.settings));
      })
      .catch(error => console.warn('[TiDB] Gagal memuat konfigurasi sertifikat:', error));
    return () => { active = false; };
  }, [jwtToken]);

  const markNotificationRead = useCallback(async (id: string) => {
    setNotifications(previous => previous.map(item =>
      item.id === id ? { ...item, read: true } : item
    ));
    setUnreadNotificationCount(previous => Math.max(0, previous - 1));
    try {
      await api.markNotificationRead(id);
    } catch (error) {
      console.warn('[TiDB] Gagal menandai notifikasi:', error);
      void refreshNotifications();
    }
  }, [refreshNotifications]);

  const markAllNotificationsRead = useCallback(async () => {
    setNotifications(previous => previous.map(item => ({ ...item, read: true })));
    setUnreadNotificationCount(0);
    try {
      await api.markAllNotificationsRead();
    } catch (error) {
      console.warn('[TiDB] Gagal menandai semua notifikasi:', error);
      void refreshNotifications();
    }
  }, [refreshNotifications]);

  useEffect(() => {
    localStorage.setItem('hadirku_submissions_v1', JSON.stringify(missionSubmissions));
  }, [missionSubmissions]);

  useEffect(() => {
    localStorage.setItem('hadirku_daily_reports_v1', JSON.stringify(dailyReports));
  }, [dailyReports]);

  useEffect(() => {
    localStorage.setItem('hadirku_absence_reports_v1', JSON.stringify(absenceReports));
  }, [absenceReports]);

  // Current active user object
  const currentUser = users.find(u => u.id === currentUserId) || ({} as User);

  useEffect(() => {
    if (!isAuthenticated || !jwtToken || !currentUser.id || !currentUser.role) {
      setAppDataReady(false);
      return;
    }
    let active = true;
    setAppDataReady(false);
    const loadAppData = async () => {
      const attendanceRevisionAtLoad = attendanceRevisionRef.current;
      try {
        const data = await api.getAppData();
        if (!active) return;
        autosaveBaselineRef.current = {
          kejuruanList: data.kejuruanList,
          attendanceRecords: data.attendanceRecords,
          leaveRequests: data.leaveRequests,
          missionSubmissions: data.missionSubmissions,
        };
        const loadedKejuruanList = data.kejuruanList.length ? data.kejuruanList : INITIAL_KEJURUAN;
        setKejuruanList(canonicalizeKejuruanCatalog(loadedKejuruanList));
        setAttendanceRecords(previous => {
          if (attendanceRevisionRef.current === attendanceRevisionAtLoad) return data.attendanceRecords;
          const merged = new Map(data.attendanceRecords.map(record => [record.id, record]));
          previous.forEach(record => merged.set(record.id, record));
          return [...merged.values()];
        });
        setLeaveRequests(data.leaveRequests);
        setMissions(data.missions);
        setMissionSubmissions(data.missionSubmissions);
        setDailyReports(data.dailyReports);
        setSchedules(data.schedules || []);
        if (data.settings) {
          const officeLocation = data.settings.officeLocation;
          const legacyOfficePin = officeLocation?.lat === -6.921024681282541 && officeLocation?.lng === 107.6750205521894;
          const loadedSettings = legacyOfficePin ? {
            ...data.settings,
            officeLocation: {
              ...officeLocation,
              lat: INITIAL_SETTINGS.officeLocation.lat,
              lng: INITIAL_SETTINGS.officeLocation.lng,
            },
          } : data.settings;
          setSettings({
            ...loadedSettings,
            specialDays: mergeSpecialDaysWithNationalHolidays(loadedSettings.specialDays),
          });
        }
        setTidbStatus('connected');
        setAppDataReady(true);
      } catch (error) {
        if (!active) return;
        console.error('[TiDB] Gagal memuat data project:', error);
        setTidbStatus('offline');
        setAppDataReady(false);
      }
    };
    loadAppData();
    return () => { active = false; };
  }, [isAuthenticated, jwtToken, currentUserId, currentUser.id, currentUser.role]);

  useEffect(() => {
    if (!appDataReady || !isAuthenticated || !jwtToken) return;
    const timer = window.setTimeout(async () => {
      const isAdmin = currentUser.role === 'admin';
      const isTrainee = currentUser.role === 'trainee';
      const baseline = autosaveBaselineRef.current;
      if (!baseline) return;
      const changedKejuruan = isAdmin ? changedRows(kejuruanList, baseline.kejuruanList) : [];
      const changedAttendance = changedRows(attendanceRecords, baseline.attendanceRecords);
      const changedLeaveRequests = changedRows(leaveRequests, baseline.leaveRequests);
      const changedSubmissions = isTrainee
        ? changedRows(missionSubmissions, baseline.missionSubmissions)
        : [];
      if (!changedKejuruan.length && !changedAttendance.length && !changedLeaveRequests.length && !changedSubmissions.length) return;
      try {
        await api.saveAppData({
          kejuruanList: changedKejuruan,
          attendanceRecords: changedAttendance,
          leaveRequests: changedLeaveRequests,
          // Settings are saved explicitly through saveAttendanceSettings so
          // an old autosave snapshot cannot overwrite the current office pin.
          settings: null,
          // Missions are written only through /api/missions. A snapshot can be stale
          // and must never recreate a mission after it has been deleted.
          missions: [],
          missionSubmissions: changedSubmissions,
          dailyReports: [],
          schedules: [],
        });
        autosaveBaselineRef.current = {
          kejuruanList: mergeSavedRows(baseline.kejuruanList, changedKejuruan),
          attendanceRecords: mergeSavedRows(baseline.attendanceRecords, changedAttendance),
          leaveRequests: mergeSavedRows(baseline.leaveRequests, changedLeaveRequests),
          missionSubmissions: mergeSavedRows(baseline.missionSubmissions, changedSubmissions),
        };
        setTidbStatus('connected');
      } catch (error) {
        console.error('[TiDB] Gagal menyimpan data project:', error);
        setTidbStatus('offline');
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [appDataReady, isAuthenticated, jwtToken, currentUser.role, kejuruanList, attendanceRecords, leaveRequests, missionSubmissions]);


  const loginWithCode = async (
    code: string,
    pass?: string
  ): Promise<{ success: boolean; message: string; user?: User }> => {
    const cleanedCode = code.replace(/\s+/g, '').trim();
    try {
      const res = await api.login({ code: cleanedCode, password: pass });
      if (res.success && res.user) {
        setJwtToken('cookie-session');
        setTidbStatus('connected');
        setUsers(prev => {
          const idx = prev.findIndex(u => u.id === res.user!.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...res.user! };
            return next;
          }
          return [res.user!, ...prev];
        });
        setCurrentUserId(res.user.id);
        setIsAuthenticated(true);
        setActiveTab('dashboard');
        return { success: true, message: res.message, user: res.user };
      }
    } catch (err: any) {
      return { success: false, message: err.message || 'Tidak dapat terhubung ke server TiDB.' };
    }
    return { success: false, message: 'Login gagal.' };
  };

  const loginWithAdmin = async (
    identifier: string,
    pass?: string
  ): Promise<{ success: boolean; message: string; user?: User }> => {
    const cleanId = identifier.replace(/\s+/g, '').trim();
    if (!/^\d{8}$/.test(cleanId)) {
      return { success: false, message: 'Administrator harus masuk menggunakan kode login 8 digit.' };
    }
    return loginWithCode(cleanId, pass);
  };

  const logout = () => {
    void api.logoutSession().catch(err => console.warn('Gagal mengakhiri sesi server:', err));
    setJwtToken(null);
    setIsAuthenticated(false);
    setCurrentUserId('');
    setUsers([]);
    setAppDataReady(false);
  };

  const changePassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    try {
      const result = await api.changePassword({ currentPassword, newPassword });
      return {
        success: result.success,
        message: result.message || 'Kata sandi berhasil diperbarui.'
      };
    } catch (err: any) {
      return {
        success: false,
        message: err.message || 'Tidak dapat memperbarui kata sandi saat ini.'
      };
    }
  };

  const getTodayRecordForUser = (userId: string): AttendanceRecord | undefined => {
    const today = getTodayDateString();
    return attendanceRecords.find(r => r.userId === userId && r.date === today);
  };

  const refreshAttendanceRecords = useCallback(async () => {
    if (!jwtToken) return;
    try {
      if (attendanceWriteRef.current) await attendanceWriteRef.current;
      const data = await api.getAttendanceRecords();
      if (data.success) setAttendanceRecords(data.attendanceRecords);
    } catch (error) {
      console.warn('Could not refresh attendance records from TiDB:', error);
    }
  }, [jwtToken]);

  const resetAttendanceRecords = async (): Promise<{ success: boolean; count: number; message: string }> => {
    try {
      const result = await api.resetAttendanceRecords();
      if (result.success) setAttendanceRecords([]);
      return result;
    } catch (error: any) {
      return { success: false, count: 0, message: error.message || 'Tidak dapat mereset data presensi di TiDB.' };
    }
  };

  const refreshUsers = useCallback(async () => {
    if (!jwtToken || (currentUser.role !== 'mentor' && currentUser.role !== 'admin')) return;
    try {
      const result = await api.getUsers();
      if (result.success && result.users.length) {
        setUsers(previous => {
          const merged = new Map(previous.map(user => [user.id, user]));
          result.users.forEach(user => merged.set(user.id, user));
          return [...merged.values()];
        });
      }
    } catch (error) {
      console.warn('Could not refresh users from TiDB:', error);
    }
  }, [jwtToken, currentUser.role]);

  const persistAttendanceRecord = async (record: AttendanceRecord) => {
    if (!jwtToken) return null;
    const write = api.saveAttendanceRecord(record).then(result => {
      if (!result.success || !result.attendanceRecord) throw new Error(result.message || 'Server tidak mengembalikan record presensi tersimpan.');
      setTidbStatus('connected');
      return result.attendanceRecord;
    }).catch(error => {
      console.error('[TiDB] Gagal menyimpan presensi langsung:', error);
      setTidbStatus('offline');
      return null;
    });
    attendanceWriteRef.current = write.then(() => undefined);
    return write;
  };

  // Clock In
  const clockIn = async (notes?: string, photoUrl?: string, coordinates?: { lat: number; lng: number }, workMode: 'WFO' | 'WFH' | 'WFA' = 'WFO', locationLabel?: string): Promise<{ success: boolean; message: string }> => {
    let today = getTodayDateString();
    let currentTime = getCurrentTimeWIB();
    if (jwtToken) {
      try {
        const serverClock = await api.getServerTime();
        if (serverClock.success && serverClock.date && serverClock.time) {
          today = serverClock.date;
          currentTime = serverClock.time;
        }
      } catch {
        // Fallback to local WIB if server time fetch is temporarily unavailable;
        // PUT /api/app-data/attendance also enforces authoritative server time.
      }
    }

    if (isWeekend(today)) {
      return { success: false, message: 'Hari Sabtu dan Minggu merupakan hari libur. Presensi hanya dilakukan Senin sampai Jumat.' };
    }
    const specialDay = getSpecialDay(today, settings.specialDays);
    if (specialDay) {
      return { success: false, message: `${SPECIAL_DAY_LABELS[specialDay.type]}${specialDay.name ? ` (${specialDay.name})` : ''}. Presensi tidak diperlukan pada tanggal ini.` };
    }
    const existing = getTodayRecordForUser(currentUser.id);

    if (existing && existing.checkInTime) {
      return { success: false, message: 'Anda sudah melakukan Check-In untuk hari ini!' };
    }

    // Izin yang disetujui hari ini ikut menentukan apakah peserta boleh check-in
    // dan apakah keterlambatannya perlu dihitung.
    const todayLeaves = leaveRequests.filter(
      leave => leave.userId === currentUser.id
        && leave.status === 'approved'
        && String(leave.startDate).slice(0, 10) <= today
        && String(leave.endDate).slice(0, 10) >= today
    );
    const fullDayLeave = todayLeaves.find(leave => !leave.halfDay);
    if (fullDayLeave) {
      return { success: false, message: 'Anda memiliki izin penuh untuk hari ini. Presensi tidak diperlukan.' };
    }
    const halfDayLeave = todayLeaves.find(leave => leave.halfDay);
    const halfDaySession = halfDayLeave?.halfDaySession === 'siang' ? 'siang' : 'pagi';
    const halfDayBoundary = '12:00:00';
    if (halfDayLeave) {
      if (halfDaySession === 'pagi' && currentTime < halfDayBoundary) {
        return { success: false, message: 'Anda memiliki izin sesi pagi. Silakan check-in pada sesi siang (mulai 12.00 WIB).' };
      }
      if (halfDaySession === 'siang' && currentTime >= halfDayBoundary) {
        return { success: false, message: 'Anda memiliki izin sesi siang. Silakan check-in pada sesi pagi.' };
      }
    }

    if (currentTime >= '19:00:00') {
      return { success: false, message: 'Batas check-in hari ini sudah berakhir pukul 19.00 WIB.' };
    }

    if (workMode === 'WFO' && !coordinates) {
      return { success: false, message: 'Lokasi GPS WFO belum terdeteksi. Aktifkan GPS lalu coba check-in kembali.' };
    }

    if (coordinates && workMode === 'WFO') {
      const distance = distanceInMeters(coordinates, settings.officeLocation);
      if (distance > settings.officeLocation.radiusMeters) {
        return { success: false, message: `Lokasi Anda sekitar ${Math.round(distance)} m dari ${settings.officeLocation.name}. Presensi hanya dapat dilakukan dalam radius ${settings.officeLocation.radiusMeters} m.` };
      }
    }

    // Peserta yang mendapat izin sesi pagi dan hadir pada sesi siang tidak
    // dianggap terlambat karena ketidakhadiran pagi sudah disetujui.
    const lateExemptedByHalfDayLeave = halfDayLeave?.halfDaySession === 'pagi';
    const isLate = !lateExemptedByHalfDayLeave && isLateCheckIn(settings.lateLimitTime, currentTime);
    const status: AttendanceStatus = isLate ? 'terlambat' : 'hadir';
    const latePenalty = computeLatePenalty(settings, { role: currentUser.role, status, checkInTime: currentTime });

    const isAdmin = currentUser.role === 'admin';
    const isMentor = currentUser.role === 'mentor';
    const isTrainee = currentUser.role === 'trainee';

    // Verifikasi otomatis hanya untuk check-in WFO dengan lokasi di dalam
    // radius kantor. WFH tetap menunggu verifikasi mentor/admin seperti biasa.
    const autoVerifiedByWfo = workMode === 'WFO' && !!coordinates;
    const verificationStatus: VerificationStatus = isAdmin || autoVerifiedByWfo ? 'verified' : 'pending';
    const verificationMethod = isAdmin ? 'admin' : autoVerifiedByWfo ? 'gps_auto' : undefined;
    const verifiedBy = isAdmin ? 'Administrator' : autoVerifiedByWfo ? 'Sistem (GPS otomatis)' : undefined;
    const verifiedAt = verifiedBy ? `${today} ${currentTime}` : undefined;

    const newRecord: AttendanceRecord = {
      id: `att-${currentUser.id}-${today}`,
      userId: currentUser.id,
      userName: currentUser.name,
      userNim: currentUser.nim,
      userRole: currentUser.role,
      kejuruanId: currentUser.kejuruanId || 'kj-1',
      kejuruanName: currentUser.kejuruanName || 'Umum',
      date: today,
      checkInTime: currentTime,
      status,
      verificationStatus,
      verificationMethod,
      verifiedBy,
      verifiedAt,
      location: locationLabel || (workMode === 'WFH' ? 'WFH · lokasi GPS tercatat' : settings.officeLocation.name),
      workMode,
      coordinates: coordinates || {
        lat: settings.officeLocation.lat,
        lng: settings.officeLocation.lng
      },
      checkInCoordinates: coordinates,
      notes: notes || (isLate ? 'Terlambat check-in' : 'Hadir tepat waktu'),
      photoUrl: photoUrl || undefined,
      lateMinutes: latePenalty.lateMinutes,
      latePenaltyPoints: latePenalty.latePenaltyPoints
    };

    const savedRecord = await persistAttendanceRecord(newRecord);
    if (!savedRecord) return { success: false, message: 'Check-in belum tersimpan. Periksa pesan error backend/database di console server.' };

    setAttendanceRecords(prev => {
      const filtered = prev.filter(r => !(r.userId === currentUser.id && r.date === today));
      return [savedRecord, ...filtered];
    });
    attendanceRevisionRef.current += 1;

    try {
      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.8 }
      });
    } catch {
      // Ignore
    }

    const effectiveStatus = savedRecord.status;
    let msg = '';
    if (isTrainee) {
      const verificationNote = savedRecord.verificationStatus === 'verified'
        ? 'Terverifikasi otomatis karena check-in WFO di dalam radius kantor.'
        : 'Menunggu verifikasi kehadiran oleh Mentor Kejuruan Anda.';
      msg = `Check-In Berhasil dicatat (${savedRecord.checkInTime} WIB). Status: ${effectiveStatus === 'terlambat' ? 'Terlambat' : 'Tepat Waktu'}. ${verificationNote}`;
      if (halfDayLeave) {
        msg += ` Presensi dicatat pada sesi ${halfDaySession === 'pagi' ? 'siang' : 'pagi'} sesuai izin setengah hari.`;
      }
      const appliedPenalty = savedRecord.latePenaltyPoints ?? latePenalty.latePenaltyPoints;
      const appliedMinutes = savedRecord.lateMinutes ?? latePenalty.lateMinutes;
      const isVerifiedByHuman = savedRecord.verificationStatus === 'verified'
        && savedRecord.verificationMethod !== 'gps_auto'
        && savedRecord.verificationMethod !== 'system'
        && !savedRecord.verifiedBy?.startsWith('Sistem');
      if (effectiveStatus === 'terlambat' && appliedPenalty > 0 && !isVerifiedByHuman) {
        msg += ` Potensi pengurangan ${appliedPenalty} poin (${appliedMinutes} menit x ${settings.latePointPenaltyPerMinute ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE} poin) baru dihitung setelah check-out dan tidak berlaku jika presensi telah diverifikasi Mentor/Admin.`;
      }
    } else if (isMentor) {
      const verificationNote = savedRecord.verificationStatus === 'verified'
        ? (savedRecord.verificationMethod === 'gps_auto' || savedRecord.verifiedBy?.startsWith('Sistem')
          ? 'Terverifikasi otomatis (GPS) karena check-in WFO di dalam radius kantor.'
          : 'Telah diverifikasi Administrator.')
        : 'Menunggu verifikasi kehadiran oleh Administrator.';
      msg = savedRecord.checkInTime === currentTime
        ? `Check-In Instruktur Berhasil dicatat (${savedRecord.checkInTime} WIB). Status: ${effectiveStatus === 'terlambat' ? 'Terlambat' : 'Tepat Waktu'}. ${verificationNote}`
        : `Check-in mentor hari ini sudah tercatat pada ${savedRecord.checkInTime} WIB.`;
    } else {
      msg = `Check-In Berhasil dicatat pada ${savedRecord.checkInTime || currentTime} WIB.`;
    }

    return { success: true, message: msg };
  };

  // Clock Out
  // Konsep check-out WFO disamakan seperti check-out WFA/WFH:
  // Koordinat GPS tetap dicatat tanpa batasan radius kantor, sehingga peserta/mentor dapat check-out dari mana saja.
  const clockOut = async (notes?: string, coordinates?: { lat: number; lng: number }, earlyLeaveReason?: string): Promise<{ success: boolean; message: string }> => {
    let today = getTodayDateString();
    let currentTime = getCurrentTimeWIB();
    if (jwtToken) {
      try {
        const serverClock = await api.getServerTime();
        if (serverClock.success && serverClock.date && serverClock.time) {
          today = serverClock.date;
          currentTime = serverClock.time;
        }
      } catch {
        // Fallback to local WIB if server time fetch is temporarily unavailable
      }
    }

    if (isWeekend(today)) {
      return { success: false, message: 'Hari Sabtu dan Minggu merupakan hari libur. Presensi hanya dilakukan Senin sampai Jumat.' };
    }
    const specialDay = getSpecialDay(today, settings.specialDays);
    if (specialDay) {
      return { success: false, message: `${SPECIAL_DAY_LABELS[specialDay.type]}${specialDay.name ? ` (${specialDay.name})` : ''}. Presensi tidak diperlukan pada tanggal ini.` };
    }
    const existing = getTodayRecordForUser(currentUser.id);

    if (!existing || !existing.checkInTime) {
      return { success: false, message: 'Anda belum melakukan Check-In hari ini.' };
    }

    if (existing.checkOutTime) {
      return { success: false, message: 'Anda sudah melakukan Check-Out sebelumnya.' };
    }

    const isEarlyLeave = currentTime < '15:00:00';
    const trimmedEarlyLeaveReason = earlyLeaveReason?.trim();
    const updatedRecord: AttendanceRecord = {
      ...existing,
      checkOutTime: currentTime,
      coordinates: coordinates || existing.coordinates,
      checkOutCoordinates: coordinates,
      notes: notes ? `${existing.notes || ''} | Selesai: ${notes}` : existing.notes,
      earlyLeave: isEarlyLeave,
      earlyLeaveReason: isEarlyLeave ? (trimmedEarlyLeaveReason || undefined) : undefined,
    };

    const savedRecord = await persistAttendanceRecord(updatedRecord);
    if (!savedRecord) return { success: false, message: 'Check-out belum tersimpan. Periksa pesan error backend/database di console server.' };

    setAttendanceRecords(prev => prev.map(r =>
      r.userId === currentUser.id && r.date === today ? savedRecord : r
    ));
    attendanceRevisionRef.current += 1;

    return {
      success: true,
      message: `Check-Out Berhasil dicatat pada ${savedRecord.checkOutTime || currentTime} WIB. Sesi pelatihan hari ini selesai!`
    };
  };

  // Submit Leave Request
  const submitLeaveRequest = async (req: {
    type: 'izin' | 'sakit';
    startDate: string;
    endDate: string;
    reason: string;
    attachmentUrl: string;
    attachmentName?: string;
    attachmentPublicId?: string;
    halfDay?: boolean;
    halfDaySession?: 'pagi' | 'siang';
  }): Promise<{ success: boolean; message: string; code?: string; existingRequest?: any }> => {
    if (currentUser.role !== 'trainee') return { success: false, message: 'Hanya peserta yang dapat mengajukan izin.' };
    if (jwtToken) {
      try {
        const response = await api.createLeaveRequest(req);
        if (response.success) setLeaveRequests(prev => [response.request, ...prev.filter(item => item.id !== response.request.id)]);
        return { success: response.success, message: response.message };
      } catch (error: any) {
        if (error?.status === 409) {
          try {
            const fresh = await api.getLeaveRequests();
            if (fresh.success) setLeaveRequests(fresh.requests);
          } catch { /* ignore refresh failure */ }
        }
        throw error;
      }
    }

    const diffDays = countLeaveDays(req.startDate, req.endDate, Boolean(req.halfDay));
    if (diffDays <= 0) return { success: false, message: 'Rentang tanggal tidak memiliki hari kerja.' };

    const offlineConflict = findLeaveConflict(leaveRequests, {
      userId: currentUser.id,
      type: req.type,
      startDate: req.startDate,
      endDate: req.halfDay ? req.startDate : req.endDate,
      reason: req.reason,
      blockAnyPending: true,
    });
    if (offlineConflict) {
      return { success: false, message: offlineConflict.message, code: offlineConflict.code, existingRequest: offlineConflict.existingRequest };
    }

    const newLeave: LeaveRequest = {
      id: `leave-${Date.now()}`,
      userId: currentUser.id,
      userName: currentUser.name,
      userNim: currentUser.nim,
      kejuruanId: currentUser.kejuruanId || 'kj-1',
      kejuruanName: currentUser.kejuruanName || 'Umum',
      type: req.type,
      startDate: req.startDate,
      endDate: req.endDate,
      daysCount: diffDays,
      reason: req.reason,
      attachmentName: req.attachmentName || 'Lampiran surat',
      attachmentUrl: req.attachmentUrl,
      attachmentPublicId: req.attachmentPublicId,
      halfDay: Boolean(req.halfDay),
      halfDaySession: req.halfDay ? req.halfDaySession : undefined,
      status: 'pending',
      submittedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}`
    };

    setLeaveRequests(prev => [newLeave, ...prev]);
    return { success: true, message: 'Mode offline: pengajuan disimpan di perangkat ini, belum masuk ke TiDB.' };
  };

  // Review Leave Request (Admin / Mentor)
  const reviewLeaveRequest = async (
    id: string,
    status: 'approved' | 'rejected',
    reviewNotes?: string
  ): Promise<{ success: boolean; message: string }> => {
    let targetLeave = leaveRequests.find(l => l.id === id);
    if (!targetLeave) {
      return { success: false, message: 'Permohonan izin tidak ditemukan.' };
    }

    if (
      currentUser.role !== 'admin' &&
      (currentUser.role !== 'mentor' || targetLeave.kejuruanId !== currentUser.kejuruanId)
    ) {
      return { success: false, message: 'Anda tidak memiliki akses untuk memproses permohonan ini.' };
    }

    if (jwtToken) {
      const response = await api.reviewLeaveRequest(id, status, reviewNotes);
      if (!response.success) return { success: false, message: response.message };
      targetLeave = response.request;
    }

    setLeaveRequests(prev =>
      prev.map(l => {
        if (l.id === id) {
          return {
            ...l,
            status,
            reviewedBy: currentUser.name,
            reviewedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}`,
            reviewNotes: reviewNotes || (status === 'approved' ? 'Pengajuan disetujui' : 'Pengajuan ditolak')
          };
        }
        return l;
      })
    );

    if (status === 'approved' && !targetLeave.halfDay) {
      const start = new Date(targetLeave.startDate);
      const end = new Date(targetLeave.endDate);
      const curr = new Date(start);

      const recordsToAdd: AttendanceRecord[] = [];

      while (curr <= end) {
        const year = curr.getFullYear();
        const month = String(curr.getMonth() + 1).padStart(2, '0');
        const day = String(curr.getDate()).padStart(2, '0');
        const dateStr = `${year}-${month}-${day}`;

        const dayOfWeek = curr.getDay();
        if (dayOfWeek !== 0 && dayOfWeek !== 6) {
          recordsToAdd.push({
            id: `att-${targetLeave.userId}-${dateStr}`,
            userId: targetLeave.userId,
            userName: targetLeave.userName,
            userNim: targetLeave.userNim,
            kejuruanId: targetLeave.kejuruanId,
            kejuruanName: targetLeave.kejuruanName,
            date: dateStr,
            status: targetLeave.type,
            verificationStatus: 'verified',
            verificationMethod: currentUser.role === 'admin' ? 'admin' : 'mentor',
            verifiedBy: `${currentUser.name} (${currentUser.role === 'admin' ? 'Admin' : 'Mentor'})`,
            verifiedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}`,
            notes: `${targetLeave.type.toUpperCase()}: ${targetLeave.reason}`
          });
        }
        curr.setDate(curr.getDate() + 1);
      }

      setAttendanceRecords(prev => {
        const datesToReplace = recordsToAdd.map(r => `${r.userId}_${r.date}`);
        const filtered = prev.filter(r => !datesToReplace.includes(`${r.userId}_${r.date}`));
        return [...recordsToAdd, ...filtered];
      });
      recordsToAdd.forEach(record => { void persistAttendanceRecord(record); });
    }
    return { success: true, message: status === 'approved' ? 'Permohonan disetujui.' : 'Permohonan ditolak.' };
  };

  const cancelLeaveApproval = async (id: string, reason: string): Promise<{ success: boolean; message: string }> => {
    const target = leaveRequests.find(l => l.id === id);
    if (!target) return { success: false, message: 'Permohonan izin tidak ditemukan.' };
    if (currentUser.role !== 'admin') {
      return { success: false, message: 'Hanya admin yang dapat membatalkan persetujuan.' };
    }
    if (!['approved', 'rejected'].includes(target.status)) {
      return { success: false, message: 'Hanya pengajuan yang sudah diproses yang dapat dibatalkan persetujuannya.' };
    }
    const trimmedReason = String(reason || '').trim();
    if (!trimmedReason) return { success: false, message: 'Alasan pembatalan persetujuan wajib diisi.' };

    if (jwtToken) {
      const response = await api.cancelLeaveApproval(id, trimmedReason);
      if (!response.success) return { success: false, message: response.message };
      if (response.request) {
        setLeaveRequests(prev => prev.map(l => l.id === id ? { ...l, ...response.request } : l));
      } else {
        setLeaveRequests(prev => prev.map(l => l.id === id ? { ...l, status: 'cancelled', reviewNotes: `[Persetujuan dibatalkan admin] ${trimmedReason}`, reviewedBy: currentUser.name, reviewedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}` } : l));
      }
      return { success: true, message: response.message || 'Persetujuan berhasil dibatalkan.' };
    }

    setLeaveRequests(prev => prev.map(l => l.id === id ? { ...l, status: 'cancelled', reviewNotes: `[Persetujuan dibatalkan admin] ${trimmedReason}`, reviewedBy: currentUser.name, reviewedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}` } : l));
    return { success: true, message: 'Mode offline: persetujuan dibatalkan di perangkat ini.' };
  };

  const cancelLeaveRequest = async (id: string, reason?: string): Promise<{ success: boolean; message: string }> => {
    const target = leaveRequests.find(l => l.id === id);
    if (!target) return { success: false, message: 'Permohonan izin tidak ditemukan.' };
    if (currentUser.role !== 'trainee' || target.userId !== currentUser.id) {
      return { success: false, message: 'Anda tidak memiliki akses untuk membatalkan pengajuan ini.' };
    }
    if (target.status !== 'pending') return { success: false, message: 'Hanya pengajuan menunggu verifikasi yang dapat dibatalkan.' };

    if (jwtToken) {
      const response = await api.cancelLeaveRequest(id, reason);
      if (!response.success) return { success: false, message: response.message };
      setLeaveRequests(prev => prev.map(l => l.id === id ? response.request : l));
      return { success: true, message: response.message };
    }

    setLeaveRequests(prev => prev.map(l => l.id === id ? { ...l, status: 'cancelled', reviewNotes: reason || 'Dibatalkan oleh peserta', reviewedBy: currentUser.name, reviewedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}` } : l));
    return { success: true, message: 'Pengajuan izin berhasil dibatalkan.' };
  };

  const updateLeaveRequest = async (id: string, req: {
    type: 'izin' | 'sakit';
    startDate: string;
    endDate: string;
    reason: string;
    attachmentUrl: string;
    attachmentName?: string;
    attachmentPublicId?: string;
    halfDay?: boolean;
    halfDaySession?: 'pagi' | 'siang';
  }): Promise<{ success: boolean; message: string; code?: string; existingRequest?: any }> => {
    const target = leaveRequests.find(l => l.id === id);
    if (!target) return { success: false, message: 'Permohonan izin tidak ditemukan.' };
    if (currentUser.role !== 'trainee' || target.userId !== currentUser.id) {
      return { success: false, message: 'Anda tidak memiliki akses untuk mengubah pengajuan ini.' };
    }
    if (target.status !== 'pending') return { success: false, message: 'Hanya pengajuan menunggu verifikasi yang dapat diubah.' };

    if (jwtToken) {
      try {
        const response = await api.updateLeaveRequest(id, req);
        if (!response.success) return { success: false, message: response.message };
        setLeaveRequests(prev => prev.map(l => l.id === id ? response.request : l));
        return { success: true, message: response.message };
      } catch (error: any) {
        if (error?.status === 409) {
          try {
            const fresh = await api.getLeaveRequests();
            if (fresh.success) setLeaveRequests(fresh.requests);
          } catch { /* ignore refresh failure */ }
        }
        throw error;
      }
    }

    const diffDays = countLeaveDays(req.startDate, req.endDate, Boolean(req.halfDay));
    if (diffDays <= 0) return { success: false, message: 'Rentang tanggal tidak memiliki hari kerja.' };
    const offlineConflict = findLeaveConflict(leaveRequests, {
      userId: currentUser.id,
      type: req.type,
      startDate: req.startDate,
      endDate: req.halfDay ? req.startDate : req.endDate,
      reason: req.reason,
      excludeId: id,
      blockAnyPending: true,
    });
    if (offlineConflict) {
      return { success: false, message: offlineConflict.message, code: offlineConflict.code, existingRequest: offlineConflict.existingRequest };
    }
    setLeaveRequests(prev => prev.map(l => l.id === id ? {
      ...l,
      type: req.type,
      startDate: req.startDate,
      endDate: req.endDate,
      daysCount: diffDays,
      reason: req.reason,
      attachmentUrl: req.attachmentUrl,
      attachmentName: req.attachmentName || l.attachmentName,
      attachmentPublicId: req.attachmentPublicId,
      halfDay: Boolean(req.halfDay),
      halfDaySession: req.halfDay ? req.halfDaySession : undefined,
    } : l));
    return { success: true, message: 'Pengajuan izin berhasil diperbarui.' };
  };

  // Verify Attendance (Hierarchical: Admin verifies Mentor, Mentor verifies Trainee)
  const verifyAttendance = (recordId: string, status: 'verified' | 'rejected', reason?: string) => {
    const record = attendanceRecords.find(item => item.id === recordId);
    if (!record) return;
    const updatedRecord: AttendanceRecord = {
      ...record,
      verificationStatus: status,
      verificationMethod: currentUser.role === 'admin' ? 'admin' : 'mentor',
      verifiedBy: `${currentUser.name} (${currentUser.role === 'admin' ? 'Admin' : 'Mentor'})`,
      verifiedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}`,
      rejectionReason: reason,
    };
    setAttendanceRecords(prev => prev.map(item => item.id === recordId ? updatedRecord : item));
    void persistAttendanceRecord(updatedRecord);
  };

  // Mark / Change attendance status directly
  const markAttendanceStatus = (
    recordId: string,
    newStatus: AttendanceStatus,
    newVerification: VerificationStatus = 'verified',
    correctionReason?: string
  ) => {
    const record = attendanceRecords.find(item => item.id === recordId);
    if (!record) return;
    const updatedRecord: AttendanceRecord = {
      ...record,
      status: newStatus,
      checkInTime: record.checkInTime || (newStatus === 'hadir' ? '08:00:00' : undefined),
      verificationStatus: newVerification,
      verificationMethod: newVerification === 'pending' ? undefined : (currentUser.role === 'admin' ? 'admin' : 'mentor'),
      verifiedBy: newVerification === 'pending' ? undefined : `${currentUser.name} (${currentUser.role === 'admin' ? 'Admin' : 'Mentor'})`,
      verifiedAt: newVerification === 'pending' ? undefined : `${getTodayDateString()} ${getCurrentTimeWIB()}`,
      correctionReason,
      notes: correctionReason ? `Koreksi presensi: ${correctionReason}` : (record.notes || `Diverifikasi oleh ${currentUser.name}`),
      ...computeLatePenalty(settings, {
        role: record.userRole,
        status: newStatus,
        checkInTime: record.checkInTime,
      }),
    };
    setAttendanceRecords(prev => prev.map(item => item.id === recordId ? updatedRecord : item));
    void persistAttendanceRecord(updatedRecord);
  };

  const cancelAttendanceApproval = async (recordId: string, reason: string): Promise<{ success: boolean; message: string }> => {
    const record = attendanceRecords.find(item => item.id === recordId);
    if (!record) return { success: false, message: 'Data presensi tidak ditemukan.' };
    if (currentUser.role !== 'admin') return { success: false, message: 'Hanya admin yang dapat membatalkan persetujuan presensi.' };
    const trimmedReason = String(reason || '').trim();
    if (!trimmedReason) return { success: false, message: 'Alasan pembatalan persetujuan wajib diisi.' };

    if (jwtToken) {
      const response = await api.cancelAttendanceApproval(recordId, trimmedReason);
      if (!response.success) return { success: false, message: response.message };
      if (response.attendanceRecord) {
        setAttendanceRecords(prev => prev.map(item => item.id === recordId ? { ...item, ...response.attendanceRecord } : item));
      } else {
        setAttendanceRecords(prev => prev.map(item => item.id === recordId ? {
          ...item,
          verificationStatus: 'pending',
          verificationMethod: undefined,
          verifiedBy: undefined,
          verifiedAt: undefined,
          rejectionReason: undefined,
          correctionReason: `[Persetujuan dibatalkan admin] ${trimmedReason}`,
        } : item));
      }
      return { success: true, message: response.message || 'Persetujuan presensi berhasil dibatalkan.' };
    }

    setAttendanceRecords(prev => prev.map(item => item.id === recordId ? {
      ...item,
      verificationStatus: 'pending',
      verificationMethod: undefined,
      verifiedBy: undefined,
      verifiedAt: undefined,
      rejectionReason: undefined,
      correctionReason: `[Persetujuan dibatalkan admin] ${trimmedReason}`,
    } : item));
    return { success: true, message: 'Mode offline: persetujuan presensi dibatalkan di perangkat ini.' };
  };

  const manualAddOrUpdateAttendance = (
    userId: string,
    date: string,
    status: AttendanceStatus,
    checkInTime?: string,
    notes?: string,
    correctionReason?: string
  ) => {
    const targetUser = users.find(u => u.id === userId);
    if (!targetUser) return;
    const existing = attendanceRecords.find(record => record.userId === userId && record.date === date);
    const nextCheckInTime = checkInTime || existing?.checkInTime || (status === 'hadir' ? '08:00:00' : status === 'terlambat' ? '08:25:00' : undefined);
    const updatedRecord: AttendanceRecord = {
      ...existing,
      id: existing?.id || `att-${userId}-${date}`,
      userId,
      userName: targetUser.name,
      userNim: targetUser.nim,
      userRole: targetUser.role,
      kejuruanId: targetUser.kejuruanId || 'kj-1',
      kejuruanName: targetUser.kejuruanName || 'Umum',
      date,
      checkInTime: nextCheckInTime,
      status,
      verificationStatus: 'verified',
      verificationMethod: currentUser.role === 'admin' ? 'admin' : 'mentor',
      verifiedBy: `${currentUser.name} (${currentUser.role === 'admin' ? 'Admin' : 'Mentor'})`,
      verifiedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}`,
      correctionReason,
      notes: notes || existing?.notes || `Diverifikasi manual oleh ${currentUser.name}`,
      ...computeLatePenalty(settings, { role: targetUser.role, status, checkInTime: nextCheckInTime })
    };
    setAttendanceRecords(prev => [updatedRecord, ...prev.filter(record => record.id !== updatedRecord.id)]);
    void persistAttendanceRecord(updatedRecord);
  };

  const createAutomaticAlphaRecord = (user: User, date: string): AttendanceRecord => ({
    id: `att-${user.id}-${date}`,
    userId: user.id,
    userName: user.name,
    userNim: user.nim,
    userRole: user.role,
    kejuruanId: user.kejuruanId || 'kj-1',
    kejuruanName: user.kejuruanName || 'Umum',
    date,
    status: 'alpha',
    verificationStatus: 'verified',
    verificationMethod: 'system',
    verifiedBy: 'Sistem',
    verifiedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}`,
    notes: 'Alpha otomatis: peserta belum melakukan presensi pada hari tersebut.',
  });

  // Auto Alpha: menetapkan status Alpha secara otomatis ketika peserta belum
  // melakukan presensi pada hari kerja (sesuai kalender kerja aktif).
  const autoMarkAlpha = async (userId: string, date: string): Promise<{ success: boolean; message: string }> => {
    const targetUser = users.find(u => u.id === userId);
    if (!targetUser) return { success: false, message: 'Peserta tidak ditemukan.' };
    // Batas awal alpha mengikuti tanggal sesi presensi/gabung tiap peserta.
    const startDate = String((targetUser as any).attendanceStartDate || (targetUser as any).joinedDate || '').slice(0, 10);
    if (startDate && date < startDate) return { success: false, message: 'Tanggal sebelum peserta memulai sesi presensi.' };

    const existing = attendanceRecords.find(r => r.userId === userId && r.date === date);
    if (existing) return { success: true, message: 'Presensi sudah tercatat pada hari tersebut.' };
    if (!isWorkingDay(date, settings.workDays, settings.specialDays)) return { success: false, message: 'Tanggal tersebut bukan hari kerja atau ditetapkan sebagai hari libur/tanpa kegiatan.' };

    const hasPendingLeave = leaveRequests.some(l =>
      l.userId === userId
      && l.status === 'pending'
      && String(l.startDate).slice(0, 10) <= date
      && String(l.endDate).slice(0, 10) >= date
    );
    if (hasPendingLeave) return { success: false, message: 'Pengajuan izin/sakit masih menunggu verifikasi.' };
    const hasApprovedLeave = leaveRequests.some(l =>
      l.userId === userId
      && l.status === 'approved'
      && String(l.startDate).slice(0, 10) <= date
      && String(l.endDate).slice(0, 10) >= date
    );
    if (hasApprovedLeave) return { success: false, message: 'Tanggal tersebut tercakup izin/sakit yang disetujui.' };

    const automaticRecord = createAutomaticAlphaRecord(targetUser, date);
    const savedRecord = await persistAttendanceRecord(automaticRecord);
    const nextRecord = savedRecord || automaticRecord;
    setAttendanceRecords(prev => [...prev.filter(r => r.id !== nextRecord.id), nextRecord]);
    return { success: true, message: 'Status Alpha otomatis ditetapkan karena peserta belum melakukan presensi.' };
  };

  // Penjadwalan otomatis Alpha: menetapkan status Alpha bagi peserta yang belum
  // melakukan presensi pada hari kerja sebelumnya (beserta audit otomatis).
  const runAutomaticAlphaSweep = async () => {
    const trainees = users.filter(u => u.role === 'trainee');
    if (!trainees.length) return;

    const todayWib = getTodayDateString();
    // Batas awal alpha mengikuti tanggal sesi presensi/gabung tiap peserta.
    for (let offset = 1; offset <= 14; offset += 1) {
      const [y, m, d] = todayWib.split('-').map(Number);
      const cursor = new Date(Date.UTC(y, m - 1, d - offset));
      const dateStr = cursor.toISOString().slice(0, 10);
      if (!isWorkingDay(dateStr, settings.workDays, settings.specialDays)) continue;
      for (const trainee of trainees) {
        const startDate = String((trainee as any).attendanceStartDate || (trainee as any).joinedDate || '').slice(0, 10);
        if (startDate && dateStr < startDate) continue;
        const existing = attendanceRecords.some(r => r.userId === trainee.id && r.date === dateStr);
        if (existing) continue;
        const hasPendingLeave = leaveRequests.some(l =>
          l.userId === trainee.id
          && l.status === 'pending'
          && String(l.startDate).slice(0, 10) <= dateStr
          && String(l.endDate).slice(0, 10) >= dateStr
        );
        if (hasPendingLeave) continue;
        const hasApprovedLeave = leaveRequests.some(l =>
          l.userId === trainee.id
          && l.status === 'approved'
          && String(l.startDate).slice(0, 10) <= dateStr
          && String(l.endDate).slice(0, 10) >= dateStr
        );
        if (hasApprovedLeave) continue;
        const automaticRecord = createAutomaticAlphaRecord(trainee, dateStr);
        const savedRecord = await persistAttendanceRecord(automaticRecord);
        const nextRecord = savedRecord || automaticRecord;
        setAttendanceRecords(prev => [...prev.filter(r => r.id !== nextRecord.id), nextRecord]);
      }
    }
  };

  // Laporan absensi dari peserta (alasan kendala / kelalaian) ke admin & mentor.
  const submitAbsenceReport = async (data: { userId: string; date: string; reason: string }) => {
    const duplicate = absenceReports.some(r =>
      r.userId === data.userId && r.date === data.date && r.status === 'open'
    );
    if (duplicate) {
      return { success: false, message: 'Laporan untuk tanggal tersebut sudah dikirim dan masih menunggu tinjauan admin.' };
    }
    const reportUser = users.find(u => u.id === data.userId);
    const newReport: AbsenceReport = {
      id: `report-${Date.now()}`,
      userId: data.userId,
      userName: reportUser?.name || 'Peserta',
      userNim: reportUser?.nim || '-',
      kejuruanId: reportUser?.kejuruanId || '',
      kejuruanName: reportUser?.kejuruanName || '',
      date: data.date,
      reason: data.reason,
      status: 'open',
      submittedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}`,
    };
    setAbsenceReports(prev => [newReport, ...prev]);
    return { success: true, message: 'Laporan absensi berhasil dikirim ke admin/mentor.' };
  };

  const reviewAbsenceReport = async (id: string, status: 'resolved' | 'dismissed', reviewNotes?: string) => {
    setAbsenceReports(prev => prev.map(r => r.id === id
      ? { ...r, status, reviewedAt: `${getTodayDateString()} ${getCurrentTimeWIB()}`, reviewedBy: currentUser.name, reviewNotes }
      : r));
    return { success: true, message: status === 'resolved' ? 'Laporan absensi telah ditindaklanjuti.' : 'Laporan absensi ditutup.' };
  };

  // Auto Alpha: setelah data aplikasi selesai dimuat, sistem secara otomatis
  // menetapkan status Alpha bagi peserta yang belum melakukan presensi pada
  // hari kerja sebelumnya (sesuai kalender kerja).
  const automaticAlphaSweepCompletedRef = useRef(false);
  useEffect(() => {
    if (!appDataReady || !isAuthenticated || !jwtToken) return;
    if (!['admin', 'mentor'].includes(currentUser.role)) return;
    if (automaticAlphaSweepCompletedRef.current) return;
    automaticAlphaSweepCompletedRef.current = true;
    void runAutomaticAlphaSweep();
  }, [appDataReady, isAuthenticated, jwtToken, currentUser.role, users, attendanceRecords, leaveRequests, settings]);

  // User CRUD (Mentor created by Admin, Trainee created by Admin / Excel, Admin created in MySQL)
  const addUser = async (
    userData: Omit<User, 'id'>
  ): Promise<{ success: boolean; message: string; user?: User }> => {
    try {
      const res = await api.createUser(userData);
      if (res.success && res.user) {
        setUsers(prev => [res.user, ...prev]);
        return { success: true, message: res.message, user: res.user };
      }
    } catch (err: any) {
      console.warn('API createUser failed:', err.message);
      return { success: false, message: err.message || 'Tidak dapat menyimpan pengguna ke TiDB.' };
    }
    return { success: false, message: 'Tidak dapat menyimpan pengguna ke TiDB.' };
  };

  const updateUser = async (
    id: string,
    updates: Partial<User>
  ): Promise<{ success: boolean; message: string }> => {
    try {
      await api.updateUser(id, updates);
    } catch (err: any) {
      console.warn('API updateUser failed:', err);
      return { success: false, message: err.message || 'Tidak dapat memperbarui pengguna di TiDB.' };
    }
    setUsers(prev => prev.map(u => (u.id === id ? { ...u, ...updates } : u)));
    return { success: true, message: 'Data pengguna berhasil diperbarui.' };
  };

  const setUserAttendanceAccess = async (id: string, enabled: boolean): Promise<{ success: boolean; message: string }> => {
    try {
      const result = await api.setUserAttendanceAccess(id, enabled);
      setUsers(prev => prev.map(u => (u.id === id ? { ...u, attendanceEnabled: enabled } : u)));
      return { success: true, message: result.message };
    } catch (err: any) {
      console.warn('API setUserAttendanceAccess failed:', err);
      return { success: false, message: err.message || 'Tidak dapat mengubah saklar presensi peserta.' };
    }
  };

  const updateMyAvatar = async (avatar: string): Promise<{ success: boolean; message: string }> => {    try {
      const result = await api.updateMyAvatar(avatar);
      setUsers(prev => prev.map(u => (u.id === currentUser.id ? { ...u, avatar } : u)));
      return result;
    } catch (err: any) {
      return { success: false, message: err.message || 'Tidak dapat memperbarui foto profil.' };
    }
  };

  const updateMyProfile = async (payload: { email?: string; signatureUrl?: string }): Promise<{ success: boolean; message: string }> => {
    try {
      const result = await api.updateMyProfile(payload);
      setUsers(prev => prev.map(u => (u.id === currentUser.id ? {
        ...u,
        email: payload.email !== undefined ? payload.email : u.email,
        signatureUrl: payload.signatureUrl !== undefined ? payload.signatureUrl : u.signatureUrl,
      } : u)));
      return result;
    } catch (err: any) {
      return { success: false, message: err.message || 'Tidak dapat memperbarui profil.' };
    }
  };

  const deleteUser = async (id: string): Promise<{ success: boolean; message: string }> => {
    try {
      const res = await api.deleteUser(id);
      setUsers(prev => prev.filter(u => u.id !== id));
      return { success: true, message: res.message || 'Pengguna berhasil dihapus dari TiDB.' };
    } catch (err: any) {
      console.warn('API deleteUser failed:', err);
      return { success: false, message: err.message || 'Tidak dapat menghapus pengguna dari TiDB.' };
    }
  };

  const deleteUsersByRole = async (
    role: 'trainee' | 'mentor' | 'all'
  ): Promise<{ success: boolean; count: number; message: string }> => {
    try {
      const res = await api.clearUsersByRole(role);
      setUsers(prev =>
        prev.filter(u => {
          if (u.role === 'admin') return true;
          if (role === 'all') return false;
          return u.role !== role;
        })
      );
      return res;
    } catch (err: any) {
      console.warn('API clearUsersByRole failed:', err);
      return { success: false, count: 0, message: err.message || 'Tidak dapat menghapus pengguna dari TiDB.' };
    }
  };

  const deleteTraineesByIds = async (ids: string[]): Promise<{ success: boolean; count: number; message: string }> => {
    try {
      const result = await api.deleteTraineesByIds(ids);
      if (result.success) {
        const deletedIds = new Set(ids);
        setUsers(previous => previous.filter(user => !deletedIds.has(user.id)));
      }
      return result;
    } catch (error: any) {
      console.warn('API deleteTraineesByIds failed:', error);
      return { success: false, count: 0, message: error.message || 'Tidak dapat menghapus peserta dari TiDB.' };
    }
  };

  const regenerateUserCredentials = async (
    userId: string
  ): Promise<{ loginCode: string; password: string; success: boolean; message?: string }> => {
    const newCode = generate8DigitLoginCode();
    const newPassword = generateDefaultPassword();
    try {
      await api.updateUser(userId, {
        nim: newCode,
        loginCode: newCode,
        password: newPassword,
      });
    } catch (err: any) {
      console.warn('API regenerateUserCredentials failed:', err);
      return {
        loginCode: '',
        password: '',
        success: false,
        message: err.message || 'Gagal memperbarui kredensial di database.',
      };
    }
    setUsers(prev =>
      prev.map(u =>
        u.id === userId
          ? { ...u, nim: newCode, loginCode: newCode, password: newPassword }
          : u
      )
    );
    return { loginCode: newCode, password: newPassword, success: true };
  };

  // Trainee & Mentor creation via Excel Import
  const importUsers = async (
    importedUsers: Partial<User>[]
  ): Promise<{ success: boolean; count: number; message: string }> => {
    try {
      const res = await api.batchImportUsers(importedUsers);
      if (!res.success) {
        return { success: false, count: 0, message: res.message || 'Impor gagal disimpan ke TiDB.' };
      }
      const fresh = await api.getUsers();
      if (fresh.success) setUsers(fresh.users);
      const appData = await api.getAppData();
      if (appData.success) setKejuruanList(canonicalizeKejuruanCatalog(appData.kejuruanList));
      return { success: true, count: res.count, message: res.message };
    } catch (err: any) {
      console.warn('API batchImportUsers failed:', err);
      return { success: false, count: 0, message: err.message || 'Impor gagal disimpan ke TiDB.' };
    }
  };

  // Kejuruan CRUD
  const addKejuruan = (kjData: Omit<Kejuruan, 'id'>) => {
    const id = `kj-${Date.now()}`;
    // Kode jurusan selalu dipaksa maksimal 3 huruf A-Z.
    const code = isShortKejuruanCode(kjData.code)
      ? String(kjData.code).trim().toUpperCase()
      : (suggestKejuruanCode(kjData.name) || kejuruanShortCode(kjData.name, kjData.code));
    const newKj: Kejuruan = { ...kjData, id, code };
    setKejuruanList(prev => [...prev, newKj]);
  };

  const updateKejuruan = (id: string, updates: Partial<Kejuruan>) => {
    setKejuruanList(prev => prev.map(k => {
      if (k.id !== id) return k;
      const next = { ...k, ...updates };
      if (updates.code !== undefined) {
        const raw = String(updates.code || '').trim().toUpperCase();
        next.code = isShortKejuruanCode(raw) ? raw : (suggestKejuruanCode(next.name) || kejuruanShortCode(next.name, raw));
      }
      return next;
    }));
  };

  const updateSettings = async (newSettings: Partial<AttendanceSettings>): Promise<{ success: boolean; message: string }> => {
    const mergedSettings = { ...settings, ...newSettings };
    const updatedSettings: AttendanceSettings = {
      ...mergedSettings,
      // Tarif penalti keterlambatan diatur admin; default 1 poin per menit.
      latePointPenaltyPerMinute: normalizeLatePointPenaltyPerMinute(
        mergedSettings.latePointPenaltyPerMinute ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE
      ),
      // Tarif penalti hari kerja tanpa absen; default 1 poin per hari.
      absentPointPenaltyPerDay: normalizeAbsentPointPenaltyPerDay(
        mergedSettings.absentPointPenaltyPerDay ?? DEFAULT_LATE_POINT_PENALTY_PER_MINUTE
      ),
      // Batas izin bulanan; 0 menonaktifkan peringatan/batas.
      maxLeaveDaysPerMonth: Number.isFinite(Number(mergedSettings.maxLeaveDaysPerMonth))
        ? Math.min(31, Math.max(0, Math.floor(Number(mergedSettings.maxLeaveDaysPerMonth))))
        : INITIAL_SETTINGS.maxLeaveDaysPerMonth,
      workDays: [...WORK_DAYS],
      enabledWorkModes: (() => {
        const raw = Array.isArray(mergedSettings.enabledWorkModes) ? mergedSettings.enabledWorkModes : [];
        const allowed = (['WFO', 'WFH', 'WFA'] as const).filter(m => raw.includes(m));
        return allowed.length > 0 ? allowed : ['WFO', 'WFH', 'WFA'];
      })(),
      specialDays: mergeSpecialDaysWithNationalHolidays(mergedSettings.specialDays),
    };
    try {
      await api.saveAttendanceSettings(updatedSettings);
      setSettings(updatedSettings);
      return { success: true, message: 'Pengaturan presensi berhasil disimpan ke sistem.' };
    } catch (error: any) {
      console.error('[TiDB] Gagal menyimpan pengaturan presensi:', error);
      return { success: false, message: error.message || 'Pengaturan presensi gagal disimpan.' };
    }
  };

  const saveCertificateSettings = async (next: CertificateSettings): Promise<{ success: boolean; message: string }> => {
    const normalized = normalizeCertificateSettings(next);
    try {
      const result = await api.saveCertificateSettings(normalized);
      setCertificateSettings(normalized);
      return { success: true, message: result.message || 'Konfigurasi sertifikat disimpan.' };
    } catch (error: any) {
      console.error('[TiDB] Gagal menyimpan konfigurasi sertifikat:', error);
      return { success: false, message: error.message || 'Konfigurasi sertifikat gagal disimpan.' };
    }
  };

  // Missions & Submissions Actions
  const refreshMissions = useCallback(async () => {
    if (!jwtToken) return;
    try {
      const res = await api.getAppData();
      if (res.success) {
        const synced = syncMissionsStatus(res.missions, missionSubmissions);
        setMissions(previous => JSON.stringify(previous) === JSON.stringify(synced) ? previous : synced);
        setMissionSubmissions(previous => JSON.stringify(previous) === JSON.stringify(res.missionSubmissions) ? previous : res.missionSubmissions);
      }
    } catch (error) {
      console.warn('Could not refresh missions and submissions from TiDB:', error);
    }
  }, [jwtToken]);

  const resetTraineeHallOfFamePoints = async (): Promise<{ success: boolean; count: number; message: string }> => {
    try {
      const result = await api.resetTraineeHallOfFamePoints();
      if (result.success) {
        setMissionSubmissions(previous => previous.map(submission => ({ ...submission, points: 0 })));
      }
      return result;
    } catch (error: any) {
      return { success: false, count: 0, message: error.message || 'Tidak dapat mereset poin HOF peserta.' };
    }
  };

  const resetMentorMissionData = async (): Promise<{ success: boolean; missions: number; submissions: number; message: string }> => {
    try {
      const result = await api.resetMentorMissionData();
      if (result.success) {
        setMissions(previous => previous.filter(mission => mission.mentorId !== currentUser.id));
        setMissionSubmissions(previous => previous.filter(submission =>
          !missions.some(mission => mission.mentorId === currentUser.id && mission.id === submission.missionId)
        ));
      }
      return result;
    } catch (error: any) {
      return { success: false, missions: 0, submissions: 0, message: error.message || 'Tidak dapat membersihkan data misi.' };
    }
  };

  const addMission = async (missionData: Omit<Mission, 'id' | 'createdAt'>) => {
    const id = `msn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const newMission: Mission = {
      id,
      ...missionData,
      createdAt: getTodayDateString()
    };
    if (jwtToken) {
      await api.createMission(newMission);
    }
    setMissions(prev => [newMission, ...prev]);
  };

  const updateMission = (id: string, updates: Partial<Mission>) => {
    setMissions(prev => prev.map(m => (m.id === id ? { ...m, ...updates } : m)));
    if (jwtToken) {
      api.updateMission(id, updates).catch(error => console.error('Could not update mission in TiDB:', error));
    }
  };

  const deleteMission = async (id: string) => {
    if (!jwtToken) throw new Error('Tidak terhubung ke server. Misi belum dihapus.');
    await api.deleteMission(id);
    setMissions(prev => prev.filter(m => m.id !== id));
  };

  const submitMissionWork = async (data: {
    missionId: string;
    submissionLink?: string;
    notes: string;
  }): Promise<{ success: boolean; message: string }> => {
    const targetMission = missions.find(m => m.id === data.missionId);
    if (!targetMission) {
      return { success: false, message: 'Misi tidak ditemukan.' };
    }
    const today = getTodayDateString();
    const isPastDue = Boolean(targetMission.dueDate && targetMission.dueDate < today);
    if (targetMission.status !== 'active' || isPastDue) {
      return { success: false, message: 'Batas waktu misi sudah terlewat atau misi telah ditutup.' };
    }

    // Periksa apakah misi sudah dikerjakan oleh peserta magang mana pun
    const existingByAnyone = missionSubmissions.find(s => s.missionId === data.missionId);
    if (existingByAnyone) {
      setMissions(prev => prev.map(m => m.id === targetMission.id ? { ...m, status: 'archived' } : m));
      return { success: false, message: 'Misi ini sudah dikerjakan oleh peserta magang lain dan telah ditutup.' };
    }

    const awardedPoints = Number(targetMission.points) || 0;
    const submittedTime = `${today} ${getCurrentTimeWIB()}`;

    const newSubmission: MissionSubmission = {
      id: `sub-${Date.now()}`,
      missionId: targetMission.id,
      missionTitle: targetMission.title,
      traineeId: currentUser.id,
      traineeName: currentUser.name,
      traineeNim: currentUser.nim,
      traineeAvatar: currentUser.avatar,
      kejuruanId: targetMission.kejuruanId,
      kejuruanName: targetMission.kejuruanName,
      submissionLink: data.submissionLink,
      notes: data.notes,
      points: awardedPoints, // Poin otomatis sesuai misi
      submittedAt: submittedTime,
      status: 'approved', // Status otomatis disetujui
      reviewedBy: 'Sistem',
      reviewedAt: submittedTime,
      feedback: 'Poin misi otomatis diberikan setelah tugas dikirim.'
    };

    let savedSubmission = newSubmission;
    if (jwtToken) {
      const response = await api.submitMissionWork(targetMission.id, {
        submissionLink: data.submissionLink,
        notes: data.notes,
      });
      if (!response.success) {
        return { success: false, message: response.message || 'Pengumpulan misi gagal disimpan.' };
      }
      if (response.submission) {
        savedSubmission = response.submission;
      }
    }

    // Update state submission
    setMissionSubmissions(prev => [savedSubmission, ...prev.filter(s => s.id !== savedSubmission.id)]);

    // Otomatis tutup misi agar tidak dapat dikerjakan oleh peserta magang lain
    setMissions(prev => prev.map(m => m.id === targetMission.id ? { ...m, status: 'archived' } : m));

    try {
      confetti({
        particleCount: 60,
        spread: 70,
        origin: { y: 0.7 }
      });
    } catch {
      // Ignored
    }

    return {
      success: true,
      message: `Tugas misi berhasil dikirim! Selamat, +${awardedPoints} poin otomatis diberikan ke akun Anda.`,
    };
  };

  const reviewMissionSubmission = async (
    submissionId: string,
    status: 'approved' | 'rejected',
    feedback?: string
  ) => {
    if (!jwtToken) throw new Error('Sesi tidak aktif. Silakan masuk kembali.');
    const submission = missionSubmissions.find(item => item.id === submissionId);
    if (!submission) throw new Error('Data pengumpulan tugas tidak ditemukan.');

    const reviewFeedback = feedback || '';
    const response = await api.reviewMissionSubmission(submissionId, {
      status,
      feedback: reviewFeedback,
    });
    if (!response.success) throw new Error(response.message || 'Review gagal disimpan.');

    setMissionSubmissions(previous => previous.map(item => item.id === submissionId
      ? response.submission
      : item
    ));

    if (status === 'approved') {
      try {
        confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
      } catch {
        // Ignored
      }
    }
  };

  const getLatePenaltyPoints = (userId: string) => {
    return attendanceRecords
      .filter(record =>
        record.userId === userId &&
        !!record.checkOutTime &&
        !(record.verificationStatus === 'verified'
          && record.verificationMethod !== 'gps_auto'
          && record.verificationMethod !== 'system'
          && !record.verifiedBy?.startsWith('Sistem'))
      )
      .reduce((total, record) => total + computeLatePenalty(settings, {
        role: record.userRole,
        status: record.status,
        checkInTime: record.checkInTime,
      }).latePenaltyPoints, 0);
  };

  // Hari kerja yang sudah selesai sejak 1 Oktober 2026 (atau tanggal mulai
  // presensi/tanggal gabung) tanpa absen, kecuali hari yang sudah check-in
  // atau tercakup izin/sakit yang disetujui. Hari berjalan dikecualikan.
  const getAbsentPenaltyPoints = (userId: string) => {
    const trainee = users.find(u => u.id === userId);
    if (!trainee || trainee.role !== 'trainee') return 0;

    const exemptDates = new Set<string>();
    attendanceRecords.forEach(record => {
      if (record.userId === userId && record.checkInTime && record.date) {
        exemptDates.add(String(record.date).slice(0, 10));
      }
    });
    leaveRequests.forEach(request => {
      if (request.userId !== userId || request.status !== 'approved') return;
      let timestamp = Date.parse(`${request.startDate}T00:00:00Z`);
      const endTimestamp = Date.parse(`${request.endDate}T00:00:00Z`);
      for (let guard = 0; timestamp <= endTimestamp && guard < 400; timestamp += 86_400_000, guard += 1) {
        exemptDates.add(new Date(timestamp).toISOString().slice(0, 10));
      }
    });

    return computeAbsentPenalty({
      workDays: settings.workDays,
      absentPointPenaltyPerDay: settings.absentPointPenaltyPerDay,
      today: getTodayDateString(),
      joinedDate: trainee.joinedDate,
      attendanceStartDate: trainee.attendanceStartDate || null,
      attendedOrLeaveDates: exemptDates,
      specialDayDates: (settings.specialDays || []).map(d => d.date),
    }).absentPenaltyPoints;
  };

  const getUserPoints = (userId: string) => {
    const earnedPoints = missionSubmissions
      .filter(s => s.traineeId === userId && s.status === 'approved')
      .reduce((sum, s) => sum + s.points, 0);
    // Penalti telat baru berlaku setelah check-out dan hanya jika belum diverifikasi.
    return Math.max(
      0,
      earnedPoints - getLatePenaltyPoints(userId) - getAbsentPenaltyPoints(userId)
    );
  };

  // Daily Report: submit (trainee) — 1 per day per user
  const submitDailyReport = async (data: {
    date: string;
    description: string;
    photoUrl?: string;
    photoName?: string;
    submissionLink?: string;
  }): Promise<{ success: boolean; message: string }> => {
    const existing = dailyReports.find(
      r => r.traineeId === currentUser.id && r.date === data.date
    );
    if (existing) {
      if (existing.status === 'rejected') {
        const updatedReports: DailyReport[] = dailyReports.map(r =>
          r.id === existing.id
            ? {
                ...r,
                description: data.description,
                photoUrl: data.photoUrl,
                photoName: data.photoName,
                submissionLink: data.submissionLink,
                status: 'pending' as const,
                submittedAt: new Date().toISOString(),
                reviewedBy: undefined,
                reviewedAt: undefined,
                reviewNotes: undefined
              }
            : r
        );
        if (!jwtToken) return { success: false, message: 'Tidak terhubung ke server.' };
        try {
          const revisedReport = updatedReports.find(report => report.id === existing.id)!;
          const result = await api.submitDailyReport(revisedReport);
          setDailyReports(previous => previous.map(report => report.id === existing.id ? result.report : report));
          return { success: result.success, message: result.message };
        } catch (error: any) {
          console.error('[TiDB] Gagal menyimpan revisi laporan harian:', error);
          return { success: false, message: error.message || 'Gagal menyimpan revisi laporan harian.' };
        }
      }
      return { success: false, message: 'Kamu sudah mengumpulkan laporan untuk tanggal ini.' };
    }

    const newReport: DailyReport = {
      id: `dr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      traineeId: currentUser.id,
      traineeName: currentUser.name,
      traineeNim: currentUser.nim,
      traineeAvatar: currentUser.avatar,
      kejuruanId: currentUser.kejuruanId || '',
      kejuruanName: currentUser.kejuruanName || '',
      date: data.date,
      description: data.description,
      photoUrl: data.photoUrl,
      photoName: data.photoName,
      submissionLink: data.submissionLink,
      status: 'pending',
      submittedAt: new Date().toISOString()
    };
    if (!jwtToken) return { success: false, message: 'Tidak terhubung ke server.' };
    try {
      const result = await api.submitDailyReport(newReport);
      setDailyReports(previous => [...previous, result.report]);
      return { success: result.success, message: result.message };
    } catch (error: any) {
      console.error('[TiDB] Gagal menyimpan laporan harian baru:', error);
      return { success: false, message: error.message || 'Gagal menyimpan laporan harian baru.' };
    }
  };

  // Daily Report: review (mentor / admin)
  const reviewDailyReport = async (
    reportId: string,
    status: 'approved' | 'rejected',
    reviewNotes?: string
  ): Promise<{ success: boolean; message: string }> => {
    if (!jwtToken) return { success: false, message: 'Tidak terhubung ke server.' };
    try {
      const result = await api.reviewDailyReport(reportId, status, reviewNotes || '');
      setDailyReports(previous => previous.map(report => report.id === reportId ? result.report : report));
      return { success: result.success, message: result.message };
    } catch (error: any) {
      console.error('[TiDB] Gagal menyimpan verifikasi laporan:', error);
      return { success: false, message: error.message || 'Verifikasi laporan gagal disimpan.' };
    }
  };

  const addSchedule = async (
    schedule: Omit<ActivitySchedule, 'id' | 'createdBy' | 'createdByName' | 'createdAt' | 'updatedAt'>
  ): Promise<{ success: boolean; message: string }> => {
    if (!jwtToken) return { success: false, message: 'Tidak terhubung ke server.' };
    try {
      const result = await api.createSchedule(schedule);
      setSchedules(previous =>
        [...previous, result.schedule].sort((a, b) =>
          a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)
        )
      );
      return { success: true, message: result.message };
    } catch (error: any) {
      console.error('[TiDB] Gagal menyimpan jadwal kegiatan:', error);
      return { success: false, message: error.message || 'Jadwal kegiatan gagal disimpan.' };
    }
  };

  const updateSchedule = async (
    id: string,
    updates: Partial<Omit<ActivitySchedule, 'id' | 'createdBy' | 'createdByName' | 'createdAt'>>
  ): Promise<{ success: boolean; message: string }> => {
    if (!jwtToken) return { success: false, message: 'Tidak terhubung ke server.' };
    try {
      const result = await api.updateSchedule(id, updates);
      setSchedules(previous =>
        previous
          .map(schedule => schedule.id === id ? result.schedule : schedule)
          .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
      );
      return { success: true, message: result.message };
    } catch (error: any) {
      console.error('[TiDB] Gagal memperbarui jadwal kegiatan:', error);
      return { success: false, message: error.message || 'Jadwal kegiatan gagal diperbarui.' };
    }
  };

  const deleteSchedule = async (id: string): Promise<{ success: boolean; message: string }> => {
    if (!jwtToken) return { success: false, message: 'Tidak terhubung ke server.' };
    try {
      const result = await api.deleteSchedule(id);
      setSchedules(previous => previous.filter(schedule => schedule.id !== id));
      return { success: true, message: result.message };
    } catch (error: any) {
      console.error('[TiDB] Gagal menghapus jadwal kegiatan:', error);
      return { success: false, message: error.message || 'Jadwal kegiatan gagal dihapus.' };
    }
  };

  const resetToDefaultData = () => {
    if (!isAuthenticated || !jwtToken) return;
    setAppDataReady(false);
    api.getAppData().then(data => {
      setKejuruanList(canonicalizeKejuruanCatalog(data.kejuruanList));
      setAttendanceRecords(data.attendanceRecords);
      setLeaveRequests(data.leaveRequests);
      setMissions(data.missions);
      setMissionSubmissions(data.missionSubmissions);
      setDailyReports(data.dailyReports);
      setSchedules(data.schedules || []);
      if (data.settings) setSettings(data.settings);
      setAppDataReady(true);
    }).catch(error => {
      console.error('[TiDB] Gagal memuat ulang data:', error);
      setTidbStatus('offline');
    });
  };

  return (
    <AppContext.Provider
      value={{
        currentUser,
        users,
        kejuruanList,
        attendanceRecords,
        leaveRequests,
        settings,
        certificateSettings,
        notifications,
        unreadNotificationCount,
        missions,
        missionSubmissions,
        dailyReports,
        schedules,
        activeTab,
        isAuthenticated,
        authReady,
        jwtToken,
        tidbStatus,
        setActiveTab,
        loginWithCode,
        loginWithAdmin,
        logout,
        refreshUsers,
        changePassword,
        clockIn,
        clockOut,
        refreshAttendanceRecords,
        resetAttendanceRecords,
        getTodayRecordForUser,
        refreshMissions,
        resetTraineeHallOfFamePoints,
        resetMentorMissionData,
        submitLeaveRequest,
        reviewLeaveRequest,
        cancelLeaveApproval,
        cancelLeaveRequest,
        updateLeaveRequest,
        autoMarkAlpha,
        absenceReports,
        submitAbsenceReport,
        reviewAbsenceReport,
        verifyAttendance,
        markAttendanceStatus,
        cancelAttendanceApproval,
        manualAddOrUpdateAttendance,
        addMission,
        updateMission,
        deleteMission,
        submitMissionWork,
        reviewMissionSubmission,
        getUserPoints,
        getLatePenaltyPoints,
        getAbsentPenaltyPoints,
        submitDailyReport,
        reviewDailyReport,
        addSchedule,
        updateSchedule,
        deleteSchedule,
        addUser,
        updateUser,
        setUserAttendanceAccess,
        updateMyAvatar,
        updateMyProfile,
        deleteUser,
        deleteUsersByRole,
        deleteTraineesByIds,
        importUsers,
        regenerateUserCredentials,
        addKejuruan,
        updateKejuruan,
        updateSettings,
        saveCertificateSettings,
        refreshNotifications,
        markNotificationRead,
        markAllNotificationsRead,
        resetToDefaultData
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
