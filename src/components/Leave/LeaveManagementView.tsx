import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PageHeader } from '../PageHeader';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  History,
  Link2,
  Loader2,
  Paperclip,
  Pencil,
  Send,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { getTodayDateString, formatIndonesianDate } from '../../utils/dateUtils';
import { countLeaveDaysInMonthRange, findLeaveConflict, getLeaveUsage } from '../../utils/leaveUtils';
import { compressImageFile, formatFileSize } from '../../utils/imageCompression';
import { api, resolveAssetUrl } from '../../services/api';
import { promptCancelApprovalReason } from '../../utils/cancelApproval';
import { User } from '../../types';
import { TraineeProfileModal } from '../Trainee/TraineeProfileModal';

const LEAVE_FORM_STEPS = [
  { title: 'Jenis', hint: 'Kategori & durasi' },
  { title: 'Jadwal', hint: 'Tanggal izin' },
  { title: 'Detail', hint: 'Alasan & surat' },
  { title: 'Konfirmasi', hint: 'Periksa & kirim' },
] as const;

const LEAVE_STATUS_META: Record<
  'pending' | 'approved' | 'rejected' | 'cancelled',
  { label: string; badgeStyle: string; dotClass: string; hint: string }
> = {
  pending: {
    label: 'Menunggu Verifikasi',
    badgeStyle: 'bg-[#EEF5FA] text-[#4C83B5]',
    dotClass: 'bg-[#4C83B5]',
    hint: 'Menunggu diproses admin/mentor.',
  },
  approved: {
    label: 'Disetujui',
    badgeStyle: 'bg-[#EAF2F8] text-[#28618F]',
    dotClass: 'bg-[#28618F]',
    hint: 'Pengajuan disetujui.',
  },
  rejected: {
    label: 'Ditolak',
    badgeStyle: 'bg-[#FCF3F6] text-[#B84469]',
    dotClass: 'bg-[#B84469]',
    hint: 'Pengajuan ditolak.',
  },
  cancelled: {
    label: 'Dibatalkan',
    badgeStyle: 'bg-[#F1F5F9] text-[#64748B]',
    dotClass: 'bg-[#94A3B8]',
    hint: 'Pengajuan dibatalkan oleh peserta.',
  },
};

type AdminLeaveStage = 'all' | 'pending' | 'decided';

export const LeaveManagementView: React.FC = () => {
  const { currentUser, users, leaveRequests, settings, submitLeaveRequest, reviewLeaveRequest, cancelLeaveApproval, cancelLeaveRequest, updateLeaveRequest } = useApp();
  const [selectedTraineeProfile, setSelectedTraineeProfile] = useState<User | null>(null);

  const today = getTodayDateString();

  const [type, setType] = useState<'izin' | 'sakit'>('izin');
  const [startDate, setStartDate] = useState<string>(today);
  const [endDate, setEndDate] = useState<string>(today);
  const [halfDay, setHalfDay] = useState(false);
  const [halfDaySession, setHalfDaySession] = useState<'pagi' | 'siang'>('pagi');
  const [reason, setReason] = useState<string>('');
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState<string | null>(null);
  const [attachmentInfo, setAttachmentInfo] = useState('');
  const [isCompressing, setIsCompressing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const [submittedSuccess, setSubmittedSuccess] = useState<boolean>(false);
  const [submittedMessage, setSubmittedMessage] = useState('');
  const [formStep, setFormStep] = useState(0);
  const [formStepError, setFormStepError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedRequest, setSelectedRequest] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<string>('');
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const [adminStage, setAdminStage] = useState<AdminLeaveStage>(() => {
    const s = urlParams.get('stage');
    return s === 'pending' || s === 'decided' ? s : 'all';
  });
  const [linkCopied, setLinkCopied] = useState(false);
  const [editingLeaveId, setEditingLeaveId] = useState<string | null>(null);
  const [editingAttachmentUrl, setEditingAttachmentUrl] = useState('');
  const [editingAttachmentName, setEditingAttachmentName] = useState('');
  const [cancelInFlightId, setCancelInFlightId] = useState<string | null>(null);
  const [logsByLeaveId, setLogsByLeaveId] = useState<Record<string, any[]>>({});
  const [logsLoadingId, setLogsLoadingId] = useState<string | null>(null);
  const [expandedLogsId, setExpandedLogsId] = useState<string | null>(null);
  const [serverConflict, setServerConflict] = useState<any | null>(null);

  const isTrainee = currentUser.role === 'trainee';
  const isAdmin = currentUser.role === 'admin';

  const scopedRequests = leaveRequests.filter(l => {
    if (isTrainee) return l.userId === currentUser.id;
    if (currentUser.role === 'mentor') return l.kejuruanId === currentUser.kejuruanId;
    return true;
  });

  const visibleRequests = currentUser.role === 'admin'
    ? scopedRequests.filter(leave =>
        adminStage === 'all'
          ? true
          : adminStage === 'pending'
            ? leave.status === 'pending'
            : leave.status !== 'pending'
      )
    : currentUser.role === 'mentor'
      ? scopedRequests.filter(leave =>
          adminStage === 'all'
            ? true
            : adminStage === 'pending'
              ? leave.status === 'pending'
              : leave.status !== 'pending'
        )
      : scopedRequests;

  // Urutkan log pengajuan dari yang terbaru ke terlama agar konsisten.
  const sortedRequests = [...visibleRequests].sort((a, b) =>
    (b.submittedAt || '').localeCompare(a.submittedAt || '')
  );

  // Kuota mengikuti bulan dari tanggal pengajuan, bukan selalu bulan berjalan,
  // agar pengajuan untuk bulan berikutnya tidak terblokir oleh pemakaian bulan ini.
  const quotaReferenceDate = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : today;
  const leaveUsage = useMemo(
    () => getLeaveUsage(currentUser.id, leaveRequests, settings.maxLeaveDaysPerMonth, quotaReferenceDate, editingLeaveId || undefined),
    [currentUser.id, leaveRequests, settings.maxLeaveDaysPerMonth, quotaReferenceDate, editingLeaveId]
  );

  const activeConflict = useMemo(() => {
    if (!isTrainee) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null;
    return findLeaveConflict(leaveRequests, {
      userId: currentUser.id,
      type,
      startDate,
      endDate: halfDay ? startDate : endDate,
      reason,
      excludeId: editingLeaveId || undefined,
      blockAnyPending: !editingLeaveId,
    });
  }, [isTrainee, leaveRequests, currentUser.id, type, startDate, endDate, halfDay, reason, editingLeaveId]);

  const serverConflictRequest = serverConflict
    ? (leaveRequests.find(l => l.id === serverConflict.id) || serverConflict)
    : null;
  const displayedConflict = activeConflict
    || (serverConflictRequest
      ? {
          code: 'ACTIVE_PENDING_OVERLAP' as const,
          existingRequest: serverConflictRequest,
          message: `Anda sudah memiliki pengajuan ${serverConflictRequest.type === 'sakit' ? 'sakit' : 'izin'} berstatus ${serverConflictRequest.status === 'pending' ? 'menunggu verifikasi' : serverConflictRequest.status === 'approved' ? 'disetujui' : serverConflictRequest.status}. Gunakan pengajuan tersebut daripada membuat pengajuan baru.`,
        }
      : null);
  const displayedConflictRequest = displayedConflict
    ? (leaveRequests.find(l => l.id === displayedConflict.existingRequest.id) || displayedConflict.existingRequest)
    : null;

  const requestedDays = countLeaveDaysInMonthRange(
    startDate,
    halfDay ? startDate : endDate,
    halfDay,
    leaveUsage.year,
    leaveUsage.month
  );
  const projectedDays = Math.round((leaveUsage.approvedDays + leaveUsage.pendingDays + requestedDays) * 10) / 10;
  const maxLeaveDays = leaveUsage.maxDays;
  const exceedsLimit = maxLeaveDays > 0 && projectedDays > maxLeaveDays;
  const nearLimit = maxLeaveDays > 0 && projectedDays >= maxLeaveDays - 1;
  const leaveFormBlocked = exceedsLimit && type === 'izin';

  useEffect(() => {
    if (halfDay && endDate !== startDate) setEndDate(startDate);
  }, [halfDay, startDate, endDate]);

  // Peringatan konflik dari server hanya relevan untuk isi formulir saat itu.
  // Begitu peserta mengubah data, sembunyikan agar tidak menyesatkan.
  useEffect(() => {
    setServerConflict(null);
  }, [type, startDate, endDate, halfDay, halfDaySession, reason, editingLeaveId]);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('tab', 'izin');
    if (!isTrainee && adminStage !== 'all') url.searchParams.set('stage', adminStage);
    window.history.replaceState(null, '', url.toString());
  }, [isTrainee, adminStage]);

  const copyFilterLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      const ok = window.prompt('Salin tautan laporan ini:', window.location.href);
      if (ok !== null) { setLinkCopied(true); setTimeout(() => setLinkCopied(false), 2000); }
    }
  };

  useEffect(() => {
    return () => {
      if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
    };
  }, [attachmentPreview]);

  const resetAttachment = () => {
    setAttachmentFile(null);
    setAttachmentPreview(null);
    setAttachmentInfo('');
    setAttachmentError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setAttachmentError('');
    const isPdf = file.type === 'application/pdf';
    if (!file.type.startsWith('image/') && !isPdf) {
      setAttachmentError('Lampiran harus berupa foto (JPG/PNG/WEBP) atau berkas PDF.');
      return;
    }
    if (isPdf) {
      if (file.size > 2.5 * 1024 * 1024) {
        setAttachmentError('Ukuran berkas PDF maksimal 2,5 MB.');
        return;
      }
      setAttachmentFile(file);
      setAttachmentPreview(null);
      setAttachmentInfo(`${file.name} · ${formatFileSize(file.size)}`);
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setAttachmentError('Ukuran foto maksimal 12 MB sebelum dikompres.');
      return;
    }
    setIsCompressing(true);
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 1600,
        quality: 0.8,
        maxBytes: 500 * 1024,
      });
      setAttachmentFile(compressed.file);
      setAttachmentPreview(URL.createObjectURL(compressed.file));
      setAttachmentInfo(
        `${compressed.file.name} · ${formatFileSize(compressed.compressedSize)} (dikompres dari ${formatFileSize(compressed.originalSize)})`
      );
    } catch (error) {
      setAttachmentFile(null);
      setAttachmentPreview(null);
      setAttachmentInfo('');
      setAttachmentError(error instanceof Error ? error.message : 'Foto surat gagal dikompres.');
    } finally {
      setIsCompressing(false);
    }
  };

  const validateFormStep = (step: number): string | null => {
    if (step === 1) {
      if (!startDate || !endDate) return 'Lengkapi tanggal mulai dan tanggal selesai.';
      if (!halfDay && endDate < startDate) return 'Tanggal selesai tidak boleh sebelum tanggal mulai.';
      if (halfDay && startDate !== endDate) return 'Izin setengah hari hanya berlaku untuk satu tanggal.';
      if (requestedDays <= 0) return 'Rentang tanggal yang dipilih tidak memiliki hari kerja (Senin–Jumat).';
    }

    if (step === 2) {
      if (!reason.trim()) return 'Mohon tuliskan alasan permohonan izin/sakit.';
      const hasExistingAttachment = editingLeaveId && editingAttachmentUrl && !attachmentFile;
      if (!attachmentFile && !hasExistingAttachment) {
        return type === 'sakit'
          ? 'Unggah surat keterangan sakit (foto atau PDF) terlebih dahulu.'
          : 'Unggah surat izin (foto atau PDF) terlebih dahulu.';
      }
    }

    if (step === 3 && !editingLeaveId && leaveFormBlocked) {
      return `Batas izin ${leaveUsage.monthLabel} ${maxLeaveDays} hari sudah terlampaui. Kembali dan pilih kategori sakit bila diperlukan.`;
    }

    return null;
  };

  const handleNextStep = () => {
    const error = validateFormStep(formStep);
    if (error) {
      setFormStepError(error);
      return;
    }
    setFormStepError('');
    setFormStep(step => Math.min(step + 1, LEAVE_FORM_STEPS.length - 1));
  };

  const handlePreviousStep = () => {
    setFormStepError('');
    setFormStep(step => Math.max(0, step - 1));
  };

  const goToFormStep = (target: number) => {
    if (target === formStep) return;
    if (target < formStep) {
      setFormStep(target);
      setFormStepError('');
      return;
    }

    for (let step = formStep; step < target; step++) {
      const error = validateFormStep(step);
      if (error) {
        setFormStep(step);
        setFormStepError(error);
        return;
      }
    }

    setFormStep(target);
    setFormStepError('');
  };

  const resetLeaveForm = () => {
    setType('izin');
    setStartDate(today);
    setEndDate(today);
    setHalfDay(false);
    setHalfDaySession('pagi');
    setReason('');
    resetAttachment();
    setFormStep(0);
    setFormStepError('');
    setEditingLeaveId(null);
    setEditingAttachmentUrl('');
    setEditingAttachmentName('');
    setServerConflict(null);
  };

  const startEditLeave = (leave: typeof leaveRequests[number]) => {
    setEditingLeaveId(leave.id);
    setType(leave.type);
    setStartDate(String(leave.startDate).slice(0, 10));
    setEndDate(String(leave.endDate).slice(0, 10));
    setHalfDay(Boolean(leave.halfDay));
    setHalfDaySession((leave.halfDaySession as 'pagi' | 'siang') || 'pagi');
    setReason(leave.reason || '');
    setEditingAttachmentUrl(leave.attachmentUrl || '');
    setEditingAttachmentName(leave.attachmentName || '');
    resetAttachment();
    setFormStep(0);
    setFormStepError('');
    setSubmittedSuccess(false);
    setServerConflict(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const refreshLogsIfExpanded = async (id: string) => {
    setLogsByLeaveId(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (expandedLogsId === id) {
      setLogsLoadingId(id);
      try {
        const res = await api.getLeaveRequestLogs(id);
        if (res.success) setLogsByLeaveId(prev => ({ ...prev, [id]: res.logs || [] }));
      } catch {
        // ignore
      } finally {
        setLogsLoadingId(null);
      }
    }
  };

  const handleCancelLeave = async (id: string) => {
    const leave = leaveRequests.find(l => l.id === id);
    if (!leave) return;
    if (!window.confirm('Batalkan pengajuan izin/sakit ini?')) return;
    setCancelInFlightId(id);
    try {
      const result = await cancelLeaveRequest(id, 'Dibatalkan oleh peserta');
      if (!result.success) {
        alert(result.message);
      } else {
        void refreshLogsIfExpanded(id);
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Pengajuan gagal dibatalkan.');
    } finally {
      setCancelInFlightId(null);
    }
  };

  const toggleLogs = async (id: string) => {
    if (expandedLogsId === id) { setExpandedLogsId(null); return; }
    setExpandedLogsId(id);
    if (logsByLeaveId[id]) return;
    setLogsLoadingId(id);
    try {
      const res = await api.getLeaveRequestLogs(id);
      if (res.success) setLogsByLeaveId(prev => ({ ...prev, [id]: res.logs || [] }));
    } catch {
      // ignore
    } finally {
      setLogsLoadingId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      alert('Mohon tuliskan alasan permohonan izin/sakit.');
      return;
    }
    if (requestedDays <= 0) {
      alert('Rentang tanggal yang dipilih tidak memiliki hari kerja (Senin-Jumat).');
      return;
    }
    if (halfDay && startDate !== endDate) {
      alert('Izin setengah hari hanya berlaku untuk satu tanggal.');
      return;
    }
    if (!editingLeaveId && leaveFormBlocked) {
      alert(`Batas izin ${leaveUsage.monthLabel} ${maxLeaveDays} hari. Pengajuan ini akan melebihi kuota. Ajukan maksimal ${Math.max(0, maxLeaveDays - leaveUsage.approvedDays - leaveUsage.pendingDays)} hari lagi.`);
      return;
    }
    if (activeConflict) {
      alert(activeConflict.message);
      return;
    }

    const hasExistingAttachment = editingLeaveId && editingAttachmentUrl && !attachmentFile;
    if (!attachmentFile && !hasExistingAttachment) {
      alert(type === 'sakit'
        ? 'Unggah surat keterangan sakit (foto atau PDF) terlebih dahulu.'
        : 'Unggah surat izin (foto atau PDF) terlebih dahulu.');
      return;
    }

    let finalAttachmentUrl = editingAttachmentUrl;
    let finalAttachmentName = editingAttachmentName || attachmentFile?.name || '';
    if (attachmentFile) {
      setIsUploading(true);
      try {
        const uploaded = await api.uploadLeaveAttachment(attachmentFile);
        if (!uploaded.success || !uploaded.url) throw new Error(uploaded.message || 'Gagal mengunggah surat ke sistem.');
        finalAttachmentUrl = uploaded.url;
        finalAttachmentName = uploaded.name || attachmentFile.name;
      } catch (error) {
        setIsUploading(false);
        alert(error instanceof Error ? error.message : 'Surat gagal diunggah ke sistem. Coba lagi.');
        return;
      }
      setIsUploading(false);
    }

    try {
      if (editingLeaveId) {
        const result = await updateLeaveRequest(editingLeaveId, {
          type,
          startDate,
          endDate: halfDay ? startDate : endDate,
          reason,
          attachmentUrl: finalAttachmentUrl,
          attachmentName: finalAttachmentName,
          halfDay,
          halfDaySession: halfDay ? halfDaySession : undefined,
        });
        if (!result.success) {
          const conflictExisting = (result as any).existingRequest;
          if (conflictExisting?.id) {
            setServerConflict({
              ...conflictExisting,
              userId: conflictExisting.userId || currentUser.id,
              userName: conflictExisting.userName || currentUser.name,
              userNim: conflictExisting.userNim || currentUser.nim,
            });
          }
          alert(result.message);
          return;
        }
        setSubmittedMessage(result.message || 'Pengajuan izin berhasil diperbarui.');
        void refreshLogsIfExpanded(editingLeaveId);
      } else {
        const result = await submitLeaveRequest({
          type,
          startDate,
          endDate: halfDay ? startDate : endDate,
          reason,
          attachmentUrl: finalAttachmentUrl,
          attachmentName: finalAttachmentName,
          halfDay,
          halfDaySession: halfDay ? halfDaySession : undefined,
        });
        if (!result.success) {
          const conflictExisting = (result as any).existingRequest;
          if (conflictExisting?.id) {
            setServerConflict({
              ...conflictExisting,
              userId: conflictExisting.userId || currentUser.id,
              userName: conflictExisting.userName || currentUser.name,
              userNim: conflictExisting.userNim || currentUser.nim,
            });
          }
          alert(result.message);
          return;
        }
        setSubmittedMessage(result.message);
      }
    } catch (error: any) {
      const existing = error?.existingRequest || error?.data?.existingRequest;
      if (existing?.id) {
        setServerConflict({
          ...existing,
          userId: existing.userId || currentUser.id,
          userName: existing.userName || currentUser.name,
          userNim: existing.userNim || currentUser.nim,
        });
      }
      alert(error instanceof Error ? error.message : 'Pengajuan gagal dikirim. Coba lagi.');
      return;
    }

    setSubmittedSuccess(true);
    resetLeaveForm();
    setTimeout(() => setSubmittedSuccess(false), 4000);
  };

  const downloadLetterTemplate = () => {
    const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char));
    const documentHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Template Surat Izin</title></head><body style="font-family:Arial,sans-serif;max-width:760px;margin:48px auto;line-height:1.7;color:#111"><p style="text-align:right">Bandung, ${escapeHtml(formatIndonesianDate(today))}</p><p>Kepada Yth.<br><b>Mentor/Pembimbing Punya Skill Akademi</b><br>di tempat</p><p><b>Perihal: Permohonan Izin Tidak Hadir</b></p><p>Dengan hormat,</p><p>Saya yang bertanda tangan di bawah ini:</p><table style="border-collapse:collapse"><tr><td style="padding:3px 16px 3px 0">Nama</td><td>: ${escapeHtml(currentUser.name)}</td></tr><tr><td style="padding:3px 16px 3px 0">NIM/Kode Peserta</td><td>: ${escapeHtml(currentUser.nim)}</td></tr><tr><td style="padding:3px 16px 3px 0">Program</td><td>: ${escapeHtml(currentUser.kejuruanName || '—')}</td></tr></table><p>Dengan ini mengajukan izin tidak hadir pada tanggal <b>${escapeHtml(formatIndonesianDate(startDate))}</b>${startDate !== endDate ? ` sampai dengan <b>${escapeHtml(formatIndonesianDate(endDate))}</b>` : ''} karena:</p><p style="min-height:72px;border-bottom:1px solid #888">${escapeHtml(reason.trim() || '[Tuliskan alasan izin]')}</p><p>Sebagai bahan pertimbangan, saya melampirkan dokumen pendukung. Saya akan bertanggung jawab untuk mengejar materi atau tugas yang tertinggal. Demikian permohonan ini saya sampaikan. Atas perhatian dan izin yang diberikan, saya ucapkan terima kasih.</p><p style="margin-top:52px">Hormat saya,</p><p style="margin-top:72px"><b>${escapeHtml(currentUser.name)}</b><br>${escapeHtml(currentUser.nim)}</p></body></html>`;
    const themedDocumentHtml = documentHtml
      .replace(
        '<body style="font-family:Arial,sans-serif;max-width:760px;margin:48px auto;line-height:1.7;color:#111">',
        '<body style="font-family:Arial,sans-serif;max-width:760px;margin:48px auto;line-height:1.7;color:#0D2F47"><h1 style="color:#0D2F47;font-size:20px;text-align:center">SURAT PERMOHONAN IZIN</h1>'
      )
      .replace(
        '</p></body></html>',
        '</p><p style="margin-top:52px;text-align:right">Mengetahui,<br>Koordinator Program Pelatihan<br><br><br><b>Abdul Rozzak Junaidi</b></p></body></html>'
      );
    const url = URL.createObjectURL(new Blob([themedDocumentHtml], { type: 'application/msword;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `Template_Surat_Izin_${currentUser.nim}.doc`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleReview = async (id: string, status: 'approved' | 'rejected') => {
    try {
      const result = await reviewLeaveRequest(id, status, reviewNotes || undefined);
      if (!result.success) {
        alert(result.message);
        return;
      }
      void refreshLogsIfExpanded(id);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Permohonan gagal diproses. Coba lagi.');
      return;
    }
    setSelectedRequest(null);
    setReviewNotes('');
  };

  const handleCancelApproval = async (id: string) => {
    const reason = promptCancelApprovalReason('pengajuan izin');
    if (!reason) return;
    try {
      const result = await cancelLeaveApproval(id, reason);
      if (!result.success) {
        alert(result.message);
        return;
      }
      void refreshLogsIfExpanded(id);
      alert(result.message || 'Persetujuan berhasil dibatalkan.');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Gagal membatalkan persetujuan.');
    }
  };

  const formatDays = (days: number) => `${Number.isInteger(days) ? days : days.toFixed(1).replace('.', ',')} hari`;

  const adminPendingCount = scopedRequests.filter(leave => leave.status === 'pending').length;
  const adminApprovedCount = scopedRequests.filter(leave => leave.status === 'approved').length;
  const adminRejectedCount = scopedRequests.filter(leave => leave.status === 'rejected').length;
  const adminCancelledCount = scopedRequests.filter(leave => leave.status === 'cancelled').length;

  const adminStages = [
    {
      id: 'all' as AdminLeaveStage,
      title: 'Pengajuan Masuk',
      hint: `${scopedRequests.length} permohonan`,
      count: scopedRequests.length,
    },
    {
      id: 'pending' as AdminLeaveStage,
      title: 'Menunggu Verifikasi',
      hint: `${adminPendingCount} perlu ditinjau`,
      count: adminPendingCount,
    },
    {
      id: 'decided' as AdminLeaveStage,
      title: 'Keputusan',
      hint: `${adminApprovedCount} disetujui · ${adminRejectedCount} ditolak${adminCancelledCount ? ` · ${adminCancelledCount} dibatalkan` : ''}`,
      count: adminApprovedCount + adminRejectedCount + adminCancelledCount,
    },
  ];

  const adminStageIndex = adminStages.findIndex(stage => stage.id === adminStage);
  const emptyRequestsMessage = currentUser.role === 'admin' || currentUser.role === 'mentor'
    ? adminStage === 'pending'
      ? 'Tidak ada pengajuan yang menunggu verifikasi.'
      : adminStage === 'decided'
        ? 'Belum ada keputusan verifikasi untuk ditampilkan.'
        : 'Belum ada pengajuan izin atau sakit.'
    : 'Belum ada pengajuan izin atau sakit.';

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="PENGAJUAN"
        title={isTrainee ? 'Ajukan Izin & Sakit' : currentUser.role === 'admin' ? 'Daftar Permohonan Izin' : 'Verifikasi Permohonan Izin'}
        description={isTrainee
          ? 'Formulir resmi ketidakhadiran peserta pelatihan & magang kejuruan. Surat dapat diunggah langsung dari galeri dan otomatis dikompres.'
          : currentUser.role === 'admin' ? 'Tinjau, konfirmasi, atau tolak permohonan izin dan surat keterangan sakit peserta.' : 'Tinjau dan setujui surat permohonan izin atau surat keterangan sakit peserta.'}
      />

      {(currentUser.role === 'admin' || currentUser.role === 'mentor') && (
        <section className="surface rounded-2xl border border-[#E4EAF0] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4EAF0] pb-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">ALUR PERMOHONAN</p>
              <h2 className="mt-0.5 text-sm font-bold text-[#123B59]">Pantau Status Izin & Sakit</h2>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-[#EAF2F8] px-3 py-1 text-[10px] font-bold text-[#4C83B5]">
                {visibleRequests.length} DARI {scopedRequests.length} PERMOHONAN
              </span>
              <button
                type="button"
                onClick={() => void copyFilterLink()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D6E3EE] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#28618F] hover:bg-[#F4F8FB] transition cursor-pointer whitespace-nowrap"
                title="Salin tautan hasil filter"
              >
                {linkCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Link2 className="w-3.5 h-3.5" />}
                {linkCopied ? 'Tautan tersalin' : 'Salin Link'}
              </button>
            </div>
          </div>

          <div className="mt-4 flex items-start">
            {adminStages.map((stage, index) => {
              const isActive = stage.id === adminStage;
              const isCompleted = index < adminStageIndex;
              return (
                <React.Fragment key={stage.id}>
                  <button
                    type="button"
                    onClick={() => setAdminStage(stage.id)}
                    aria-current={isActive ? 'step' : undefined}
                    className="flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-1.5"
                  >
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-full border text-xs font-bold tabular-nums transition ${
                        isActive
                          ? 'border-[#123B59] bg-[#123B59] text-white shadow-sm'
                          : isCompleted
                            ? 'border-[#4C83B5] bg-[#EAF2F8] text-[#28618F]'
                            : 'border-[#D9E4EE] bg-white text-[#A9C7DE]'
                      }`}
                    >
                      {isCompleted ? <Check className="h-4 w-4" /> : stage.count}
                    </span>
                    <span className="text-center leading-tight">
                      <span
                        className={`block text-[10px] font-bold ${
                          isActive ? 'text-[#123B59]' : isCompleted ? 'text-[#28618F]' : 'text-[#6F7F8D]'
                        }`}
                      >
                        {stage.title}
                      </span>
                      <span className="mt-0.5 hidden text-[9px] text-[#6F7F8D] sm:block">{stage.hint}</span>
                    </span>
                  </button>
                  {index < adminStages.length - 1 && (
                    <span
                      className={`mt-[17px] h-0.5 min-w-4 flex-1 rounded-full transition-colors ${
                        index < adminStageIndex ? 'bg-[#4C83B5]' : 'bg-[#E4EAF0]'
                      }`}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </section>
      )}

      <div className={`grid gap-6 ${isTrainee ? 'xl:grid-cols-[1fr_.9fr]' : ''}`}>
        {/* Left Side: Form for Trainee */}
        {isTrainee ? (
          <form onSubmit={handleSubmit} className="surface rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E4EAF0]">
              <h2 className="font-bold text-lg text-[#123B59]">
                {editingLeaveId ? 'Ubah Pengajuan' : 'Formulir Pengajuan'}
              </h2>
              <div className="flex items-center gap-2">
                {editingLeaveId && (
                  <button type="button" onClick={resetLeaveForm} className="rounded-full border border-[#E4EAF0] px-3 py-1 text-[10px] font-bold text-[#6F7F8D] hover:bg-[#F8FAFB]">
                    Batal Ubah
                  </button>
                )}
                <span className={`rounded-full px-3 py-1 text-[10px] font-bold ${editingLeaveId ? 'bg-amber-100 text-amber-700' : 'bg-[#EAF2F8] text-[#4C83B5]'}`}>
                  {editingLeaveId ? 'EDIT' : 'BARU'}
                </span>
              </div>
            </div>

            {/* Horizontal stepper pengajuan */}
            <div className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-3 sm:p-4">
              <div className="flex items-start">
                {LEAVE_FORM_STEPS.map((step, index) => {
                  const isActive = index === formStep;
                  const isCompleted = index < formStep;
                  return (
                    <React.Fragment key={step.title}>
                      <button
                        type="button"
                        onClick={() => goToFormStep(index)}
                        aria-current={isActive ? 'step' : undefined}
                        className="flex w-14 shrink-0 cursor-pointer flex-col items-center gap-1.5 sm:w-20"
                      >
                        <span
                          className={`flex h-8 w-8 items-center justify-center rounded-full border text-xs font-bold transition ${
                            isActive
                              ? 'border-[#123B59] bg-[#123B59] text-white shadow-sm'
                              : isCompleted
                                ? 'border-[#4C83B5] bg-[#EAF2F8] text-[#28618F]'
                                : 'border-[#D9E4EE] bg-white text-[#A9C7DE]'
                          }`}
                        >
                          {isCompleted ? <Check className="h-4 w-4" /> : index + 1}
                        </span>
                        <span className="text-center leading-tight">
                          <span
                            className={`block text-[10px] font-bold ${
                              isActive ? 'text-[#123B59]' : isCompleted ? 'text-[#28618F]' : 'text-[#6F7F8D]'
                            }`}
                          >
                            {step.title}
                          </span>
                          <span className="mt-0.5 hidden text-[9px] text-[#6F7F8D] sm:block">
                            {step.hint}
                          </span>
                        </span>
                      </button>
                      {index < LEAVE_FORM_STEPS.length - 1 && (
                        <span
                          className={`mt-4 h-0.5 flex-1 rounded-full transition-colors ${
                            index < formStep ? 'bg-[#4C83B5]' : 'bg-[#E4EAF0]'
                          }`}
                        />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {formStepError && (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-[#F2C6CE] bg-[#FFF1F2] px-3 py-2.5 text-[11px] font-semibold text-[#9F2945]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{formStepError}</span>
              </p>
            )}

            {submittedSuccess && (
              <div className="rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-4 py-3 flex items-center gap-2.5 text-xs text-[#123B59] font-bold">
                <Check className="w-4 h-4 text-[#4C83B5] shrink-0" />
                <span>{submittedMessage}</span>
              </div>
            )}

            {displayedConflict && displayedConflictRequest && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">Pengajuan ganda terdeteksi</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-amber-800">{displayedConflict.message}</p>
                    <p className="mt-1 text-[11px] text-amber-700">
                      Pengajuan yang sudah ada: <span className="font-semibold">{displayedConflictRequest.type === 'sakit' ? 'Sakit' : 'Izin'}</span> · {formatIndonesianDate(String(displayedConflictRequest.startDate).slice(0, 10))}
                      {String(displayedConflictRequest.endDate).slice(0, 10) !== String(displayedConflictRequest.startDate).slice(0, 10) ? ` s/d ${formatIndonesianDate(String(displayedConflictRequest.endDate).slice(0, 10))}` : ''} · <span className="font-semibold">{{ pending: 'Menunggu verifikasi', approved: 'Disetujui', rejected: 'Ditolak', cancelled: 'Dibatalkan' }[String(displayedConflictRequest.status)] || String(displayedConflictRequest.status)}</span>
                    </p>
                    {displayedConflictRequest.status === 'pending' && displayedConflictRequest.userId === currentUser.id && editingLeaveId !== displayedConflictRequest.id && (() => {
                      const full = leaveRequests.find(l => l.id === displayedConflictRequest.id);
                      return full ? (
                        <button
                          type="button"
                          onClick={() => startEditLeave(full)}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 py-2 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                        >
                          <Pencil className="h-3.5 w-3.5" /> Ubah pengajuan yang sudah ada
                        </button>
                      ) : null;
                    })()}
                    {displayedConflictRequest.status === 'approved' && (
                      <p className="mt-2 text-[11px] font-semibold text-amber-800">
                        Pengajuan ini sudah disetujui. Hubungi mentor/admin jika perlu perubahan.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Kuota izin sesuai bulan tanggal pengajuan */}
            <div className={`rounded-xl border p-4 ${
              exceedsLimit
                ? 'border-[#F2C6CE] bg-[#FFF1F2]'
                : nearLimit
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-[#C8DCEB] bg-[#EEF6FB]'
            }`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold tracking-[.12em] text-[#4C83B5] uppercase">Batas Izin · {leaveUsage.monthLabel}</p>
                  <p className="mt-1 text-sm font-bold text-[#123B59]">
                    {maxLeaveDays > 0
                      ? `${leaveUsage.approvedDays + leaveUsage.pendingDays} / ${maxLeaveDays} hari terpakai`
                      : 'Batas izin bulanan sedang nonaktif'}
                  </p>
                  <p className="mt-1 text-[11px] text-[#6F7F8D]">
                    Disetujui {leaveUsage.approvedDays} hari · menunggu {leaveUsage.pendingDays} hari · sisa {Math.max(0, maxLeaveDays - leaveUsage.approvedDays - leaveUsage.pendingDays)} hari
                  </p>
                </div>
                <CheckCircle2 className={`h-5 w-5 shrink-0 ${exceedsLimit ? 'text-[#B84469]' : nearLimit ? 'text-amber-500' : 'text-[#4C83B5]'}`} />
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/80">
                <div
                  className={`h-full rounded-full transition-all ${exceedsLimit ? 'bg-[#B84469]' : nearLimit ? 'bg-amber-500' : 'bg-[#4C83B5]'}`}
                  style={{ width: `${maxLeaveDays > 0 ? Math.min(100, (projectedDays / maxLeaveDays) * 100) : 0}%` }}
                />
              </div>
              {maxLeaveDays === 0 && (
                <p className="mt-2 text-[11px] text-[#6F7F8D]">Batas izin bulanan sedang dinonaktifkan oleh admin.</p>
              )}
              {exceedsLimit && (
                <p className="mt-2 flex items-start gap-1.5 text-[11px] font-semibold text-[#9F2945]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>Pengajuan ini membuat total {formatDays(projectedDays)} sehingga melewati batas. Izin biasa akan ditolak; sakit tetap dapat diajukan.</span>
                </p>
              )}
              {!exceedsLimit && nearLimit && (
                <p className="mt-2 flex items-start gap-1.5 text-[11px] font-semibold text-amber-700">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>Anda mendekati batas izin {leaveUsage.monthLabel}. Sisa kuota: {Math.max(0, maxLeaveDays - projectedDays)} hari.</span>
                </p>
              )}
            </div>

            {formStep === 0 && (
              <>
            <div>
              <label className="text-xs font-bold text-[#123B59] uppercase tracking-wide">
                Kategori Permohonan
              </label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setType('izin')}
                  className={`py-2 px-3 text-xs font-bold rounded-xl border transition cursor-pointer ${
                    type === 'izin'
                      ? 'border-[#4C83B5] bg-[#EAF2F8] text-[#28618F]'
                      : 'border-[#E4EAF0] bg-[#F8FAFB] text-[#6F7F8D] hover:bg-white'
                  }`}
                >
                  Izin Keperluan
                </button>
                <button
                  type="button"
                  onClick={() => setType('sakit')}
                  className={`py-2 px-3 text-xs font-bold rounded-xl border transition cursor-pointer ${
                    type === 'sakit'
                      ? 'border-[#4C83B5] bg-[#EEF5FA] text-[#4C83B5]'
                      : 'border-[#E4EAF0] bg-[#F8FAFB] text-[#6F7F8D] hover:bg-white'
                  }`}
                >
                  Sakit (Medis)
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-[#123B59]">Durasi Permohonan</label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setHalfDay(false);
                  }}
                  className={`py-2 px-3 text-xs font-bold rounded-xl border transition cursor-pointer ${
                    !halfDay
                      ? 'border-[#4C83B5] bg-[#EAF2F8] text-[#28618F]'
                      : 'border-[#E4EAF0] bg-[#F8FAFB] text-[#6F7F8D] hover:bg-white'
                  }`}
                >
                  Sehari Penuh
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHalfDay(true);
                    setEndDate(startDate);
                  }}
                  className={`py-2 px-3 text-xs font-bold rounded-xl border transition cursor-pointer ${
                    halfDay
                      ? 'border-[#4C83B5] bg-[#EAF2F8] text-[#28618F]'
                      : 'border-[#E4EAF0] bg-[#F8FAFB] text-[#6F7F8D] hover:bg-white'
                  }`}
                >
                  Setengah Hari (0,5)
                </button>
              </div>
              {halfDay && (
                <div className="mt-3 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] p-3.5 space-y-2">
                  <p className="text-[11px] font-semibold text-[#28618F]">Pilih sesi yang diizinkan untuk tidak hadir:</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setHalfDaySession('pagi')}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer ${
                        halfDaySession === 'pagi' ? 'border-[#28618F] bg-white text-[#28618F]' : 'border-[#C8DCEB] bg-transparent text-[#6F7F8D]'
                      }`}
                    >
                      Pagi (boleh hadir siang)
                    </button>
                    <button
                      type="button"
                      onClick={() => setHalfDaySession('siang')}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer ${
                        halfDaySession === 'siang' ? 'border-[#28618F] bg-white text-[#28618F]' : 'border-[#C8DCEB] bg-transparent text-[#6F7F8D]'
                      }`}
                    >
                      Siang (boleh hadir pagi)
                    </button>
                  </div>
                  <p className="text-[11px] text-[#6F7F8D]">
                    Peserta tetap dapat presensi pada sesi yang tidak diizinkan. Izin setengah hari hanya dihitung 0,5 hari dan berlaku untuk satu tanggal.
                  </p>
                </div>
              )}
            </div>

              </>
            )}

            {formStep === 1 && (
              <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#123B59]">
                  {halfDay ? 'Tanggal Izin' : 'Dari Tanggal'}
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={e => {
                    setStartDate(e.target.value);
                    if (halfDay) setEndDate(e.target.value);
                  }}
                  className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-sm text-[#123B59] outline-none focus:border-[#4C83B5]"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#123B59]">
                  Sampai Tanggal
                </label>
                <input
                  type="date"
                  value={halfDay ? startDate : endDate}
                  onChange={e => setEndDate(e.target.value)}
                  min={startDate}
                  disabled={halfDay}
                  className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-sm text-[#123B59] outline-none focus:border-[#4C83B5] disabled:cursor-not-allowed disabled:opacity-70"
                  required
                />
              </div>
            </div>

              </>
            )}

            {formStep === 2 && (
              <>
            <div>
              <label className="text-xs font-bold text-[#123B59]">
                Alasan Izin
              </label>
              <textarea
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="Tuliskan alasan singkat atau diagnosis dokter..."
                rows={4}
                className="mt-1.5 w-full rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] px-3.5 py-2.5 text-sm text-[#123B59] outline-none focus:border-[#4C83B5]"
                required
              />
            </div>

            <div>
              <label className="text-xs font-bold text-[#123B59]">
                {type === 'sakit' ? 'Surat Keterangan Sakit (Wajib)' : 'Surat Izin / Lampiran'}
              </label>
              <div className="mt-1.5 rounded-xl border border-dashed border-[#C8DCEB] bg-[#F8FAFB] p-4">
                {attachmentFile ? (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    {attachmentPreview ? (
                      <img
                        src={attachmentPreview}
                        alt="Pratinjau surat"
                        className="h-28 w-full rounded-lg border border-[#C8DCEB] object-cover sm:w-36"
                      />
                    ) : (
                      <span className="flex h-28 w-full items-center justify-center rounded-lg border border-[#C8DCEB] bg-white sm:w-36">
                        <FileText className="h-8 w-8 text-[#4C83B5]" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#123B59]">Surat siap diunggah ke sistem</p>
                      <p className="mt-0.5 break-words text-[11px] text-[#6F7F8D]">{attachmentInfo}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#C8DCEB] bg-white px-3 py-2 text-xs font-bold text-[#28618F]"
                        >
                          <Upload className="h-3.5 w-3.5" /> Ganti Berkas
                        </button>
                        <button
                          type="button"
                          onClick={resetAttachment}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-3 py-2 text-xs font-bold text-[#B84469]"
                        >
                          <X className="h-3.5 w-3.5" /> Hapus
                        </button>
                      </div>
                    </div>
                  </div>
                ) : editingLeaveId && editingAttachmentUrl ? (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <span className="flex h-28 w-full items-center justify-center rounded-lg border border-[#C8DCEB] bg-white sm:w-36">
                      <FileText className="h-8 w-8 text-[#4C83B5]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#123B59]">Lampiran saat ini akan dipertahankan</p>
                      <p className="mt-0.5 break-words text-[11px] text-[#6F7F8D]">{editingAttachmentName || 'Surat tersimpan'}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#C8DCEB] bg-white px-3 py-2 text-xs font-bold text-[#28618F]"
                        >
                          <Upload className="h-3.5 w-3.5" /> Ganti Berkas
                        </button>
                        {resolveAssetUrl(editingAttachmentUrl) && (
                          <a href={resolveAssetUrl(editingAttachmentUrl)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4EAF0] bg-white px-3 py-2 text-xs font-bold text-[#6F7F8D]">
                            Lihat
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 py-3 text-center">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF2F8] text-[#4C83B5]">
                      {isCompressing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
                    </span>
                    <p className="text-xs font-bold text-[#123B59]">
                      {isCompressing ? 'Mengompres foto surat...' : 'Unggah foto atau PDF surat langsung ke sistem'}
                    </p>
                    <p className="text-[11px] text-[#6F7F8D]">
                      Foto JPG/PNG/WEBP dikompres otomatis (±500 KB), PDF maksimal 2,5 MB. Berkas tersimpan di sistem, tanpa Google Drive.
                    </p>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isCompressing}
                      className="mt-1 inline-flex items-center gap-2 rounded-xl bg-[#123B59] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#0D2F47] disabled:opacity-60"
                    >
                      {isCompressing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      {isCompressing ? 'Memproses...' : 'Pilih Berkas Surat'}
                    </button>
                  </div>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={handleFileSelect}
                />
              </div>
              {attachmentError && (
                <p role="alert" className="mt-2 text-xs font-semibold text-[#B84469]">{attachmentError}</p>
              )}
              {type === 'izin' && (
                <button type="button" onClick={downloadLetterTemplate} className="mt-3 inline-flex items-center gap-2 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3.5 py-2.5 text-xs font-bold text-[#28618F] hover:bg-[#EAF2F8]">
                  <FileText className="h-4 w-4" /> Unduh Template Surat Izin (.doc)
                </button>
              )}
            </div>

              </>
            )}

            {formStep === 3 && (
              <div className="space-y-3">
                <div className="rounded-2xl border border-[#E4EAF0] bg-[#F8FAFB] p-4">
                  <div className="flex items-center gap-2 border-b border-[#E4EAF0] pb-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EAF2F8] text-[#4C83B5]">
                      <CheckCircle2 className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#4C83B5]">RINGKASAN</p>
                      <p className="text-sm font-bold text-[#123B59]">Periksa kembali pengajuan Anda</p>
                    </div>
                  </div>

                  <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="rounded-xl border border-[#E4EAF0] bg-white px-3 py-2">
                      <dt className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">Kategori</dt>
                      <dd className="mt-0.5 text-xs font-bold text-[#123B59]">
                        {type === 'sakit' ? 'Sakit (Medis)' : 'Izin Keperluan'}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-[#E4EAF0] bg-white px-3 py-2">
                      <dt className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">Durasi</dt>
                      <dd className="mt-0.5 text-xs font-bold text-[#123B59]">
                        {halfDay ? `Setengah hari · sesi ${halfDaySession}` : 'Sehari penuh'} · {formatDays(requestedDays)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-[#E4EAF0] bg-white px-3 py-2">
                      <dt className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">Tanggal</dt>
                      <dd className="mt-0.5 text-xs font-bold text-[#123B59]">
                        {formatIndonesianDate(startDate)}
                        {!halfDay && endDate !== startDate ? ` s/d ${formatIndonesianDate(endDate)}` : ''}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-[#E4EAF0] bg-white px-3 py-2">
                      <dt className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">Lampiran</dt>
                      <dd className="mt-0.5 truncate text-xs font-bold text-[#123B59]">
                        {attachmentFile?.name || (editingLeaveId && editingAttachmentUrl ? (editingAttachmentName || 'Lampiran tersimpan') : 'Belum ada')}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-2 rounded-xl border border-[#E4EAF0] bg-white px-3 py-2">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-[#6F7F8D]">Alasan</p>
                    <p className="mt-0.5 whitespace-pre-wrap text-xs text-[#123B59]">{reason.trim()}</p>
                  </div>
                </div>

                {leaveFormBlocked && (
                  <p className="flex items-start gap-2 rounded-xl border border-[#F2C6CE] bg-[#FFF1F2] px-3 py-2.5 text-[11px] font-semibold text-[#9F2945]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>Kuota izin bulan ini sudah habis. Kembali ke langkah Jenis untuk memilih Sakit, atau ajukan di bulan berikutnya.</span>
                  </p>
                )}
              </div>
            )}

            <div className="mt-4 flex flex-col-reverse gap-2 border-t border-[#E4EAF0] pt-4 sm:flex-row sm:items-center sm:justify-between">
              {formStep > 0 ? (
                <button
                  type="button"
                  onClick={handlePreviousStep}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#E4EAF0] bg-white px-4 py-2.5 text-xs font-bold text-[#123B59] transition hover:bg-[#F8FAFB] sm:w-auto"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Kembali
                </button>
              ) : (
                <span className="hidden sm:block" />
              )}

              {formStep < LEAVE_FORM_STEPS.length - 1 ? (
                <button
                  type="button"
                  onClick={handleNextStep}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#123B59] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#0D2F47] sm:w-auto"
                >
                  Lanjut <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={isCompressing || isUploading || leaveFormBlocked || Boolean(displayedConflict)}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#123B59] px-5 py-3 text-xs font-bold text-white shadow-md transition hover:bg-[#0D2F47] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Mengunggah surat...
                    </>
                  ) : isCompressing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Mengompres foto...
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" /> {editingLeaveId ? 'Simpan Perubahan' : `Kirim Pengajuan ${type === 'sakit' ? 'Sakit' : 'Izin'}`}
                    </>
                  )}
                </button>
              )}
            </div>
          </form>
        ) : null}

        {/* Right Side: Request List */}
        <div>
          <div className="flex items-center justify-between pb-3">
            <h2 className="font-bold text-xl text-[#123B59]">
              {isTrainee ? 'Pengajuan Saya' : 'Daftar Pengajuan Masuk'}
            </h2>
            <span className="rounded-full bg-[#EAF2F8] px-3 py-1 text-[10px] font-bold text-[#4C83B5]">
              {visibleRequests.length} PENGAJUAN
            </span>
          </div>

          <div className="space-y-3 mt-3">
            {visibleRequests.length === 0 ? (
              <div className="surface rounded-2xl p-10 text-center text-sm text-[#6F7F8D] italic">
                {emptyRequestsMessage}
              </div>
            ) : (
              sortedRequests.map(leave => {
                const statusMeta = LEAVE_STATUS_META[leave.status];
                const isPending = leave.status === 'pending';

                return (
                  <article key={leave.id} className="surface soft-hover rounded-xl p-4 border border-[#E4EAF0]">
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-[#123B59]">
                            {formatIndonesianDate(leave.startDate)} {leave.startDate !== leave.endDate && `s/d ${formatIndonesianDate(leave.endDate)}`}
                          </p>
                          <span className="text-xs font-bold text-[#4C83B5]">
                            ({leave.type === 'sakit' ? 'Sakit' : 'Izin'} · {formatDays(leave.daysCount)}
                            {leave.halfDay ? ` · sesi ${leave.halfDaySession === 'siang' ? 'siang' : 'pagi'}` : ''})
                          </span>
                          {leave.halfDay && (
                            <span className="rounded-full bg-[#EEF5FA] px-2 py-0.5 text-[10px] font-bold text-[#4C83B5]">
                              SETENGAH HARI
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#6F7F8D] mt-0.5">
                          Oleh:{' '}
                          {!isTrainee ? (
                            <button
                              type="button"
                              onClick={() => {
                                const found = users.find(u => u.id === leave.userId);
                                setSelectedTraineeProfile(
                                  found || {
                                    id: leave.userId,
                                    name: leave.userName,
                                    nim: leave.userNim,
                                    role: 'trainee',
                                    kejuruanId: leave.kejuruanId,
                                    kejuruanName: leave.kejuruanName,
                                    avatar: '',
                                    phone: '',
                                    joinedDate: '',
                                    status: 'active',
                                  }
                                );
                              }}
                              className="font-bold text-[#123B59] hover:text-[#28618F] hover:underline cursor-pointer"
                              title="Klik untuk melihat profil peserta"
                            >
                              {leave.userName}
                            </button>
                          ) : (
                            <strong className="text-[#123B59]">{leave.userName}</strong>
                          )}{' '}
                          &middot; NIM: {leave.userNim}
                        </p>
                        <p className="mt-2 text-sm text-[#123B59] bg-[#F8FAFB] p-2.5 rounded-xl border border-[#E4EAF0]">
                          "{leave.reason}"
                        </p>
                        {(leave.attachmentUrl || leave.attachmentName) && (() => {
                          const attachmentHref = resolveAssetUrl(leave.attachmentUrl);
                          const isImageAttachment = /\.(jpe?g|png|webp)(\?|$)/i.test(leave.attachmentName || leave.attachmentUrl || '');
                          return (
                            <div className="mt-2 flex items-center gap-2">
                              {attachmentHref && isImageAttachment && (
                                <a href={attachmentHref} target="_blank" rel="noreferrer" className="shrink-0">
                                  <img
                                    src={attachmentHref}
                                    alt="Lampiran surat"
                                    className="h-16 w-16 rounded-lg border border-[#E4EAF0] object-cover"
                                  />
                                </a>
                              )}
                              <p className="text-xs text-[#4C83B5] flex items-center gap-1">
                                <Paperclip className="w-3 h-3" />
                                <span>Lampiran: </span>
                                {attachmentHref ? <a href={attachmentHref} target="_blank" rel="noreferrer" className="font-semibold hover:underline">{leave.attachmentName || 'Buka surat'}</a> : <span>{leave.attachmentName}</span>}
                              </p>
                            </div>
                          );
                        })()}
                        {leave.reviewedBy && (
                          <p className="mt-2 text-[11px] text-[#6F7F8D]">
                            Ditinjau oleh {leave.reviewedBy} ({leave.reviewedAt}) {leave.reviewNotes && `· Catatan: ${leave.reviewNotes}`}
                          </p>
                        )}
                      </div>

                      <span className={`inline-flex h-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold ${statusMeta.badgeStyle}`}>
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusMeta.dotClass}`} />
                        {statusMeta.label}
                      </span>
                    </div>

                    {/* Mentor/Admin action controls */}
                    {(currentUser.role === 'admin' || currentUser.role === 'mentor') && isPending && (
                      <div className="mt-3 pt-3 border-t border-[#E4EAF0] flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
                        <input
                          type="text"
                          placeholder={currentUser.role === 'admin' ? 'Catatan konfirmasi (opsional)...' : 'Catatan verifikasi (opsional)...'}
                          value={selectedRequest === leave.id ? reviewNotes : ''}
                          onChange={e => {
                            setSelectedRequest(leave.id);
                            setReviewNotes(e.target.value);
                          }}
                          className="text-xs px-3 py-2 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] text-[#123B59] flex-1 outline-none focus:border-[#4C83B5]"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleReview(leave.id, 'approved')}
                            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 bg-[#123B59] hover:bg-[#0D2F47] text-white text-xs font-bold transition cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {currentUser.role === 'admin' ? 'Konfirmasi' : 'Setujui'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReview(leave.id, 'rejected')}
                            className="rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] hover:bg-[#f9e7ee] text-[#B84469] px-4 py-2 text-xs font-bold transition cursor-pointer"
                          >
                            Tolak
                          </button>
                        </div>
                      </div>
                    )}

                    {isAdmin && (leave.status === 'approved' || leave.status === 'rejected') && (
                      <div className="mt-3 pt-3 border-t border-[#E4EAF0] flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-[#6F7F8D]">Persetujuan sudah diproses. Admin dapat membatalkannya jika diperlukan (riwayat tetap tersimpan).</p>
                        <button
                          type="button"
                          onClick={() => void handleCancelApproval(leave.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100"
                        >
                          Batalkan Persetujuan
                        </button>
                      </div>
                    )}

                    {isTrainee && isPending && (
                      <div className="mt-3 pt-3 border-t border-[#E4EAF0] flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => startEditLeave(leave)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#C8DCEB] bg-[#EEF6FB] px-3 py-2 text-xs font-bold text-[#28618F] hover:bg-[#E4F0F8]"
                        >
                          <Pencil className="h-3.5 w-3.5" /> Ubah
                        </button>
                        <button
                          type="button"
                          disabled={cancelInFlightId === leave.id}
                          onClick={() => handleCancelLeave(leave.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E3C4D0] bg-[#FCF3F6] px-3 py-2 text-xs font-bold text-[#B84469] hover:bg-[#f9e7ee] disabled:opacity-60"
                        >
                          {cancelInFlightId === leave.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                          Batalkan
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleLogs(leave.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4EAF0] bg-white px-3 py-2 text-xs font-bold text-[#6F7F8D] hover:bg-[#F8FAFB]"
                        >
                          <History className="h-3.5 w-3.5" /> Riwayat
                          {expandedLogsId === leave.id ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    )}

                    {!isTrainee && (
                      <div className="mt-3 pt-3 border-t border-[#E4EAF0] flex justify-end">
                        <button
                          type="button"
                          onClick={() => toggleLogs(leave.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4EAF0] bg-white px-3 py-2 text-xs font-bold text-[#6F7F8D] hover:bg-[#F8FAFB]"
                        >
                          <History className="h-3.5 w-3.5" /> Riwayat Perubahan
                          {expandedLogsId === leave.id ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    )}

                    {isTrainee && !isPending && (
                      <div className="mt-3 pt-3 border-t border-[#E4EAF0] flex justify-end">
                        <button
                          type="button"
                          onClick={() => toggleLogs(leave.id)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4EAF0] bg-white px-3 py-2 text-xs font-bold text-[#6F7F8D] hover:bg-[#F8FAFB]"
                        >
                          <History className="h-3.5 w-3.5" /> Riwayat
                          {expandedLogsId === leave.id ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    )}

                    {expandedLogsId === leave.id && (
                      <div className="mt-3 rounded-xl border border-[#E4EAF0] bg-[#F8FAFB] p-3">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-[#4C83B5] mb-2">Riwayat Perubahan</p>
                        {logsLoadingId === leave.id ? (
                          <p className="text-xs text-[#6F7F8D] flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Memuat riwayat...</p>
                        ) : (logsByLeaveId[leave.id] || []).length === 0 ? (
                          <p className="text-xs text-[#6F7F8D]">Belum ada riwayat perubahan.</p>
                        ) : (
                          <div className="space-y-2">
                            {(logsByLeaveId[leave.id] || []).map((log: any, idx: number) => {
                              const actionLabel: Record<string, string> = {
                                created: 'Dibuat',
                                updated: 'Diubah',
                                cancelled: 'Dibatalkan',
                                approved: 'Disetujui',
                                rejected: 'Ditolak',
                              };
                              const label = actionLabel[String(log.action)] || String(log.action || '').replace(/_/g, ' ');
                              const before = log.details?.before;
                              const after = log.details?.after;
                              const formatValue = (key: string, value: any) => {
                                if (value === undefined || value === null || value === '') return '-';
                                if (key === 'type') return value === 'sakit' ? 'Sakit' : 'Izin';
                                if (key === 'halfDay') return value ? 'Ya' : 'Tidak';
                                if (key === 'halfDaySession') return value === 'siang' ? 'Siang' : value === 'pagi' ? 'Pagi' : '-';
                                if (key === 'startDate' || key === 'endDate') return formatIndonesianDate(String(value).slice(0, 10));
                                if (key === 'daysCount') return formatDays(Number(value));
                                return String(value);
                              };
                              const diffKeys = before && after
                                ? ['type', 'startDate', 'endDate', 'daysCount', 'halfDay', 'halfDaySession', 'reason', 'attachmentName'].filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
                                : [];
                              return (
                                <div key={log.id || idx} className="text-xs text-[#123B59] border-l-2 border-[#C8DCEB] pl-3">
                                  <p className="font-semibold">{label}{log.toStatus ? ` → ${log.toStatus}` : ''}</p>
                                  <p className="text-[11px] text-[#6F7F8D]">{log.actorName || 'Sistem'}{log.actorRole ? ` (${log.actorRole})` : ''} · {log.createdAt || '-'}</p>
                                  {log.details?.reason && <p className="text-[11px] text-[#6F7F8D]">Alasan: {log.details.reason}</p>}
                                  {log.action === 'created' && log.details?.startDate && (
                                    <p className="text-[11px] text-[#6F7F8D]">
                                      {formatValue('type', log.details.type)} · {formatValue('startDate', log.details.startDate)}
                                      {String(log.details.endDate || '') !== String(log.details.startDate || '') ? ` s/d ${formatValue('endDate', log.details.endDate)}` : ''}
                                      {log.details.daysCount ? ` · ${formatValue('daysCount', log.details.daysCount)}` : ''}
                                    </p>
                                  )}
                                  {diffKeys.length > 0 && (
                                    <div className="mt-1 space-y-1">
                                      {diffKeys.map(key => (
                                        <p key={key} className="text-[11px] text-[#6F7F8D]">
                                          <span className="font-medium text-[#123B59]">{({ type: 'Jenis', startDate: 'Mulai', endDate: 'Selesai', daysCount: 'Durasi', halfDay: 'Setengah hari', halfDaySession: 'Sesi', reason: 'Alasan', attachmentName: 'Lampiran' } as Record<string, string>)[key] || key}:</span>{' '}
                                          <span className="line-through opacity-70">{formatValue(key, before[key])}</span>
                                          {' → '}
                                          <span>{formatValue(key, after[key])}</span>
                                        </p>
                                      ))}
                                    </div>
                                  )}
                                  {log.action === 'updated' && diffKeys.length === 0 && before && after && (
                                    <p className="text-[11px] text-[#6F7F8D]">Data diperbarui (tidak ada perubahan field utama).</p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                  </article>
                );
              })
            )}
          </div>
        </div>
      </div>

      <TraineeProfileModal
        trainee={selectedTraineeProfile}
        onClose={() => setSelectedTraineeProfile(null)}
      />
    </div>
  );
};
