import { AttendanceRecord } from '../types';

export type VerificationMethod = NonNullable<AttendanceRecord['verificationMethod']>;

export const getVerificationMethod = (
  record: Pick<AttendanceRecord, 'verificationMethod' | 'verifiedBy' | 'verificationStatus'>
): VerificationMethod | undefined => {
  if (record.verificationMethod) return record.verificationMethod;
  const by = String(record.verifiedBy || '').trim();
  if (!by) return undefined;
  if (/sistem \(wfo otomatis\)|sistem \(gps otomatis\)|otomatis \(gps\)/i.test(by)) return 'gps_auto';
  if (by === 'Sistem') return 'system';
  if (/\(Admin\)$/i.test(by) || by === 'Administrator') return 'admin';
  if (/\(Mentor\)$/i.test(by)) return 'mentor';
  if (record.verificationStatus === 'verified' || record.verificationStatus === 'rejected') return 'mentor';
  return undefined;
};

export const getVerificationMethodLabel = (
  record: Pick<AttendanceRecord, 'verificationMethod' | 'verifiedBy' | 'verificationStatus'>
): string => {
  const method = getVerificationMethod(record);
  switch (method) {
    case 'gps_auto':
      return 'Otomatis (GPS)';
    case 'admin':
      return 'Admin';
    case 'mentor':
      return 'Mentor';
    case 'system':
      return 'Sistem';
    default:
      return '-';
  }
};

export const getVerificationStatusLabel = (
  record: Pick<AttendanceRecord, 'verificationStatus' | 'verificationMethod' | 'verifiedBy'>
): string => {
  if (record.verificationStatus === 'pending') return 'Menunggu Verifikasi';
  if (record.verificationStatus === 'rejected') return 'Ditolak';
  const method = getVerificationMethod(record);
  if (method === 'gps_auto') return 'Terverifikasi Otomatis (GPS)';
  if (method === 'system') return 'Terverifikasi Sistem';
  if (method === 'admin') return 'Terverifikasi Admin';
  if (method === 'mentor') return 'Terverifikasi Mentor';
  return 'Terverifikasi';
};