/**
 * Konfirmasi batal persetujuan yang dipakai bersama oleh semua modul
 * (revisi presensi, misi, penukaran reward, dan sertifikat).
 *
 * Alasan wajib karena endpoint backend juga memvalidasi alasan dan meneruskannya
 * ke notifikasi penerima.
 */
export const promptCancelApprovalReason = (subject: string): string | null => {
  const confirmed = window.confirm(
    `Batalkan persetujuan ${subject}?\n\n` +
    'Status akan dikembalikan dan penerima akan mendapat notifikasi. Alasan pembatalan wajib diisi.'
  );
  if (!confirmed) return null;

  const answer = window.prompt(`Alasan pembatalan ${subject} (minimal 5 karakter):`, '');
  if (answer === null) return null;

  const reason = answer.trim().slice(0, 500);
  if (reason.length < 5) {
    window.alert('Alasan pembatalan minimal 5 karakter. Pembatalan dibatalkan.');
    return null;
  }
  return reason;
};
