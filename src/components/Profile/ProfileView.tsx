import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from '../PageHeader';
import { Avatar } from '../Avatar';
import { api } from '../../services/api';
import { InternshipCertificate, TraineeReportCard } from '../../types';
import {
  UserRound,
  LockKeyhole,
  CheckCircle2,
  BadgeCheck,
  Award,
  Download,
  Eye,
  CalendarDays,
  LoaderCircle,
  BarChart3,
  Trophy,
  Mail,
  PenLine,
  Save,
} from 'lucide-react';
import { CertificatePreviewModal } from '../Rewards/CertificatePreviewModal';
import { certificateDownloadName, fetchCertificateBlob, saveBlobAsFile } from '../../utils/certificateFile';
import { CertificateThumbnail } from '../Rewards/CertificateThumbnail';
import { compressImageFile, formatFileSize } from '../../utils/imageCompression';
import { isPlaceholderEmail } from '../../utils/userProfile';

const formatDate = (value?: string) => {
  if (!value) return '-';
  const date = new Date(`${value.slice(0, 10)}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
};

export const ProfileView: React.FC = () => {
  const { currentUser, changePassword, updateMyAvatar, updateMyProfile } = useApp();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [avatarStatus, setAvatarStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [email, setEmail] = useState(isPlaceholderEmail(currentUser.email) ? '' : currentUser.email || '');
  const [signatureUrl, setSignatureUrl] = useState(currentUser.signatureUrl || '');
  const [profileStatus, setProfileStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isUploadingSignature, setIsUploadingSignature] = useState(false);
  const [certificates, setCertificates] = useState<InternshipCertificate[]>([]);
  const [reportCards, setReportCards] = useState<TraineeReportCard[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(true);
  const [archiveError, setArchiveError] = useState('');
  const [downloadingId, setDownloadingId] = useState('');
  const [previewCertificate, setPreviewCertificate] = useState<InternshipCertificate | null>(null);

  useEffect(() => {
    setEmail(isPlaceholderEmail(currentUser.email) ? '' : currentUser.email || '');
    setSignatureUrl(currentUser.signatureUrl || '');
  }, [currentUser.email, currentUser.signatureUrl]);

  useEffect(() => {
    let cancelled = false;
    const loadArchive = async () => {
      setArchiveLoading(true);
      setArchiveError('');
      try {
        const [certResult, reportResult] = await Promise.all([
          api.getCertificates({ traineeId: currentUser.id }),
          api.getReportCards({ traineeId: currentUser.id }),
        ]);
        if (cancelled) return;
        setCertificates(certResult.certificates || []);
        setReportCards(reportResult.reportCards || []);
      } catch (error) {
        if (!cancelled) {
          setArchiveError(error instanceof Error ? error.message : 'Gagal memuat sertifikat dan rapot.');
        }
      } finally {
        if (!cancelled) setArchiveLoading(false);
      }
    };
    void loadArchive();
    return () => { cancelled = true; };
  }, [currentUser.id]);

  const downloadCertificate = async (certificate: InternshipCertificate) => {
    setDownloadingId(certificate.id);
    setArchiveError('');
    try {
      const blob = await fetchCertificateBlob(certificate);
      saveBlobAsFile(blob, certificateDownloadName(certificate.fileName, certificate.mimeType, certificate.title));
    } catch (error) {
      setArchiveError(error instanceof Error ? error.message : 'Sertifikat gagal diunduh.');
    } finally {
      setDownloadingId('');
    }
  };

  const handleAvatarUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setAvatarStatus({ type: 'error', message: 'Format file tidak valid. Silakan pilih gambar.' });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setAvatarStatus({ type: 'error', message: 'Ukuran foto profil maksimal 5 MB.' });
      return;
    }

    try {
      setIsUploadingAvatar(true);
      const uploadResult = await api.uploadImageToCloudinary({
        file,
        folder: 'hadirku/profile',
      });

      if (!uploadResult.success || !uploadResult.url) {
        throw new Error(uploadResult.message || 'Gagal mengupload foto profil.');
      }

      const saveResult = await updateMyAvatar(uploadResult.url);
      setAvatarStatus({
        type: saveResult.success ? 'success' : 'error',
        message: saveResult.success ? 'Foto profil berhasil diperbarui.' : saveResult.message,
      });

      if (saveResult.success) {
        event.target.value = '';
      }
    } catch (error: any) {
      setAvatarStatus({ type: 'error', message: error.message || 'Gagal mengupload foto profil.' });
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim().toLowerCase();
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setProfileStatus({ type: 'error', message: 'Format email tidak valid.' });
      return;
    }
    setIsSavingProfile(true);
    const result = await updateMyProfile({ email: trimmed, signatureUrl });
    setProfileStatus({
      type: result.success ? 'success' : 'error',
      message: result.success
        ? 'Email dan tanda tangan tersimpan. Tanda tangan dipakai otomatis pada PDF.'
        : result.message,
    });
    setIsSavingProfile(false);
  };

  const handleSignatureUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== 'image/png' && !file.type.startsWith('image/')) {
      setProfileStatus({ type: 'error', message: 'Tanda tangan harus berupa gambar PNG transparan.' });
      return;
    }
    try {
      setIsUploadingSignature(true);
      const compressed = await compressImageFile(file, {
        mimeType: 'image/png',
        maxDimension: 900,
        maxBytes: 400 * 1024,
      });
      const uploadResult = await api.uploadImageToCloudinary({
        file: compressed.file,
        folder: 'hadirku/signatures',
      });
      if (!uploadResult.success || !uploadResult.url) {
        throw new Error(uploadResult.message || 'Gagal mengupload tanda tangan.');
      }
      setSignatureUrl(uploadResult.url);
      setProfileStatus({
        type: 'success',
        message: `Tanda tangan terkompres (${formatFileSize(compressed.compressedSize)}). Jangan lupa simpan.`,
      });
      event.target.value = '';
    } catch (error: any) {
      setProfileStatus({ type: 'error', message: error.message || 'Gagal mengupload tanda tangan.' });
    } finally {
      setIsUploadingSignature(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPasswordStatus({ type: 'error', message: 'Semua kolom kata sandi wajib diisi.' });
      return;
    }

    if (!/^\d{8}$/.test(newPassword)) {
      setPasswordStatus({ type: 'error', message: 'Kata sandi baru harus 8 digit angka.' });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordStatus({ type: 'error', message: 'Konfirmasi kata sandi baru tidak cocok.' });
      return;
    }

    const result = await changePassword(currentPassword, newPassword);
    setPasswordStatus({
      type: result.success ? 'success' : 'error',
      message: result.message,
    });

    if (result.success) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        eyebrow="PROFIL PENGGUNA"
        title="Informasi Akun & Keamanan"
        description="Kelola data diri Anda dan ubah kata sandi untuk semua role pengguna."
      />

      <div className="surface rounded-2xl p-5 sm:p-6 border border-[#E4EAF0]">
        <div className="flex flex-col sm:flex-row items-start gap-4">
          <Avatar
            src={currentUser.avatar}
            name={currentUser.name}
            className="h-20 w-20 rounded-2xl object-cover text-2xl"
          />

          <div className="flex-1">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#D9E4EE] bg-[#F8FAFB] px-3 py-2 text-xs font-bold text-[#123B59] hover:bg-[#EEF6FB]">
              <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
              <UserRound className="h-4 w-4" />
              {isUploadingAvatar ? 'Mengupload...' : 'Ubah Foto Profil'}
            </label>

            {avatarStatus && (
              <p className={`mt-2 text-xs font-semibold ${avatarStatus.type === 'success' ? 'text-[#1C7C54]' : 'text-[#B84469]'}`}>
                {avatarStatus.message}
              </p>
            )}
          </div>

          <div className="flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-2xl font-bold text-[#123B59]">{currentUser.name}</h2>
              <span className="rounded-full bg-[#EEF6FB] px-2.5 py-1 text-[10px] font-bold text-[#28618F] uppercase tracking-[.08em]">
                {currentUser.role}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs text-[#6F7F8D]">
              <div className="flex items-center gap-2 rounded-xl bg-[#F8FAFB] border border-[#E4EAF0] px-3 py-2">
                <BadgeCheck className="h-4 w-4 text-[#4C83B5]" />
                <span>{currentUser.nim || currentUser.loginCode || 'No ID'}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="surface rounded-2xl p-5 sm:p-6 border border-[#E4EAF0]">
        <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3 mb-4">
          <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
            <Mail className="w-4 h-4" />
          </span>
          <h2 className="text-base font-bold text-[#123B59]">
            Data Kontak & Tanda Tangan Digital
          </h2>
        </div>

        <form onSubmit={handleProfileSubmit} className="space-y-4">
          <div>
            <label className="block text-[#123B59] font-bold mb-1.5 text-xs">Email</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="nama@email.com"
              className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
            />
            <p className="mt-1 text-[10px] text-[#6F7F8D]">
              Kosongkan jika belum punya email. Notifikasi pengingat akan muncul otomatis.
            </p>
          </div>

          <div>
            <label className="block text-[#123B59] font-bold mb-1.5 text-xs">
              Tanda tangan digital (PNG transparan)
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#D9E4EE] bg-[#F8FAFB] px-3 py-2 text-xs font-bold text-[#123B59] hover:bg-[#EEF6FB]">
                <input type="file" accept="image/png,image/*" className="hidden" onChange={handleSignatureUpload} />
                <PenLine className="h-4 w-4" />
                {isUploadingSignature ? 'Mengupload...' : 'Unggah Tanda Tangan'}
              </label>
              {signatureUrl && (
                <img
                  src={signatureUrl}
                  alt="Pratinjau tanda tangan"
                  className="h-14 max-w-[180px] object-contain rounded-lg border border-[#E4EAF0] bg-white p-1"
                />
              )}
            </div>
            <p className="mt-1 text-[10px] text-[#6F7F8D]">
              Dipakai saat Anda menandatangani sertifikat, rapot, atau laporan. Jika kosong, sistem memakai tanda tangan global.
            </p>
          </div>

          {profileStatus && (
            <p className={`text-xs font-semibold ${profileStatus.type === 'success' ? 'text-[#1C7C54]' : 'text-[#B84469]'}`}>
              {profileStatus.message}
            </p>
          )}

          <button
            type="submit"
            disabled={isSavingProfile}
            className="inline-flex items-center gap-2 rounded-xl bg-[#28618F] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#1F4E73] disabled:opacity-60 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            {isSavingProfile ? 'Menyimpan...' : 'Simpan Profil'}
          </button>
        </form>
      </div>

      <div className="surface rounded-2xl p-5 sm:p-6 border border-[#E4EAF0]">
        <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3 mb-4">
          <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
            <LockKeyhole className="w-4 h-4" />
          </span>
          <h2 className="text-base font-bold text-[#123B59]">
            Ubah Kata Sandi
          </h2>
        </div>

        <form onSubmit={handlePasswordSubmit} className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-[#123B59] font-bold mb-1.5 text-xs">
              Kata sandi lama
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={e => setCurrentPassword(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
              placeholder="Masukkan sandi lama"
            />
          </div>

          <div>
            <label className="block text-[#123B59] font-bold mb-1.5 text-xs">
              Kata sandi baru
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={e => setNewPassword(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
              placeholder="8 digit angka"
            />
          </div>

          <div>
            <label className="block text-[#123B59] font-bold mb-1.5 text-xs">
              Konfirmasi sandi baru
            </label>
            <input
              type="password"
              value={confirmPassword}
              onChange={e => setConfirmPassword(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] font-bold outline-none focus:border-[#4C83B5]"
              placeholder="Ulangi sandi baru"
            />
          </div>

          <div className="md:col-span-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-xl bg-[#123B59] hover:bg-[#0D2F47] text-white px-4 py-2.5 text-xs font-bold transition"
            >
              <LockKeyhole className="w-4 h-4" />
              Ganti Kata Sandi
            </button>

            {passwordStatus && (
              <p className={`text-xs font-semibold ${passwordStatus.type === 'success' ? 'text-[#1C7C54]' : 'text-[#B84469]'}`}>
                {passwordStatus.message}
              </p>
            )}
          </div>
        </form>
      </div>

      {/* Sertifikat & Rapot milik pengguna */}
      <div className="surface rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
        <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
          <span className="w-8 h-8 rounded-xl bg-[#EAF2F8] text-[#4C83B5] flex items-center justify-center">
            <Award className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#123B59]">Sertifikat Saya</h2>
            <p className="text-[11px] text-[#6F7F8D]">Sertifikat apresiasi misi, kelulusan, dan penghargaan batch tersimpan otomatis di akun Anda.</p>
          </div>
        </div>

        {archiveError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{archiveError}</div>
        )}

        {archiveLoading ? (
          <div className="flex items-center gap-2 text-xs font-semibold text-[#6F7F8D]">
            <LoaderCircle className="w-4 h-4 animate-spin" /> Memuat sertifikat...
          </div>
        ) : certificates.length === 0 ? (
          <p className="text-xs text-[#6F7F8D]">Belum ada sertifikat untuk akun Anda.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {certificates.map(certificate => (
              <article key={certificate.id} className="rounded-xl border border-[#E4EAF0] bg-white p-3">
                <CertificateThumbnail
                  certificate={certificate}
                  onClick={certificate.isAvailable === false ? undefined : () => setPreviewCertificate(certificate)}
                  className="mb-3"
                />
                <div className="flex items-start gap-2.5">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold leading-5 text-[#123B59]">{certificate.title}</h3>
                    {certificate.certificateNumber && (
                      <p className="mt-0.5 text-[10px] font-medium text-[#6F7F8D]">No. {certificate.certificateNumber}</p>
                    )}
                    <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-[#6F7F8D]">
                      <CalendarDays className="h-3 w-3" /> {formatDate(certificate.issuedDate)}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={certificate.isAvailable === false}
                    onClick={() => setPreviewCertificate(certificate)}
                    title={certificate.isAvailable === false ? `Sertifikat dapat dilihat mulai ${formatDate(certificate.availableFrom)}` : 'Lihat sertifikat'}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#DCE4EA] px-3 py-2 text-[11px] font-bold text-[#123B59] transition hover:bg-[#F4F6F8] disabled:opacity-60"
                  >
                    <Eye className="h-3.5 w-3.5" /> Lihat
                  </button>
                  <button
                    type="button"
                    disabled={downloadingId === certificate.id || certificate.isAvailable === false}
                    onClick={() => void downloadCertificate(certificate)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#123B59] px-3 py-2 text-[11px] font-bold text-white transition hover:bg-[#0D2F47] disabled:opacity-60"
                  >
                    {downloadingId === certificate.id
                      ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      : <Download className="h-3.5 w-3.5" />}
                    {certificate.isAvailable === false
                      ? `Rilis ${formatDate(certificate.availableFrom)}`
                      : 'Unduh'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      <div className="surface rounded-2xl p-5 sm:p-6 border border-[#E4EAF0] space-y-4">
        <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
          <span className="w-8 h-8 rounded-xl bg-[#EEF6FB] text-[#28618F] flex items-center justify-center">
            <BarChart3 className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#123B59]">Rapot Evaluasi</h2>
            <p className="text-[11px] text-[#6F7F8D]">Hasil penilaian akhir batch: kehadiran, poin misi, peringkat, dan catatan evaluasi.</p>
          </div>
        </div>

        {archiveLoading ? (
          <div className="flex items-center gap-2 text-xs font-semibold text-[#6F7F8D]">
            <LoaderCircle className="w-4 h-4 animate-spin" /> Memuat rapot...
          </div>
        ) : reportCards.length === 0 ? (
          <p className="text-xs text-[#6F7F8D]">Rapot akan tampil di sini setelah batch Anda selesai dievaluasi.</p>
        ) : (
          <div className="space-y-3">
            {reportCards.map(card => (
              <article key={card.id} className="rounded-xl border border-[#E4EAF0] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#123B59]">{card.batchName || 'Rapot Magang'}</h3>
                    <p className="text-[10px] font-medium text-[#6F7F8D]">
                      {formatDate(card.periodStart)} — {formatDate(card.periodEnd)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {card.grade && (
                      <span className="rounded-lg bg-[#123B59] px-2.5 py-1 text-xs font-bold text-white">Nilai {card.grade}</span>
                    )}
                    {card.batchRank && (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-700">
                        <Trophy className="h-3 w-3" /> Peringkat {card.batchRank}{card.batchSize ? `/${card.batchSize}` : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                  {[
                    { label: 'Hadir', value: card.presentDays },
                    { label: 'Terlambat', value: card.lateDays },
                    { label: 'Izin/Sakit', value: card.leaveDays + card.sickDays },
                    { label: 'Alpha', value: card.alphaDays },
                  ].map(item => (
                    <div key={item.label} className="rounded-lg border border-[#E4EAF0] bg-[#F8FAFB] px-2 py-1.5">
                      <div className="text-sm font-bold tabular-nums text-[#123B59]">{item.value}</div>
                      <div className="text-[10px] font-semibold text-[#6F7F8D]">{item.label}</div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-medium text-[#6F7F8D]">
                  <span>Tingkat kehadiran: <strong className="text-[#123B59]">{card.attendanceRate}%</strong></span>
                  <span>Poin akhir: <strong className="text-[#123B59]">{card.finalPoints}</strong></span>
                  <span>Poin misi: <strong className="text-[#123B59]">{card.missionPoints}</strong></span>
                </div>

                {card.summary && (
                  <p className="mt-2 rounded-lg bg-[#F8FAFB] px-3 py-2 text-[11px] leading-5 text-[#6F7F8D]">{card.summary}</p>
                )}
              </article>
            ))}
          </div>
        )}
      </div>

      {passwordStatus?.type === 'success' && (
        <div className="p-3.5 bg-[#EEF6FB] border border-[#C8DCEB] text-[#123B59] rounded-2xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#4C83B5] shrink-0" />
          <span>Kata sandi berhasil diperbarui.</span>
        </div>
      )}

      <CertificatePreviewModal
        certificate={previewCertificate}
        onClose={() => setPreviewCertificate(null)}
        onError={message => setArchiveError(message)}
      />
    </div>
  );
};
