import 'dotenv/config';

export interface WhatsAppSendResult {
  ok: boolean;
  target: string;
  reason?: string;
  raw?: unknown;
}

const FONNTE_ENDPOINT = 'https://api.fonnte.com/send';

function normalizePhone(value: string): string {
  return String(value || '').replace(/[^\d+]/g, '').replace(/^\+/, '');
}

export function isFonnteConfigured(): boolean {
  return Boolean(process.env.FONNTE_TOKEN?.trim());
}

export async function sendFonnteWhatsApp(target: string, message: string): Promise<WhatsAppSendResult> {
  const token = process.env.FONNTE_TOKEN?.trim();
  const normalizedTarget = normalizePhone(target);

  if (!token) {
    return { ok: false, target: normalizedTarget, reason: 'FONNTE_TOKEN belum dikonfigurasi.' };
  }
  if (!normalizedTarget) {
    return { ok: false, target: normalizedTarget, reason: 'Nomor WhatsApp kosong.' };
  }

  const body = new URLSearchParams({
    target: normalizedTarget,
    message,
    countryCode: '62',
  });

  try {
    const response = await fetch(FONNTE_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: token,
      },
      body,
    });

    const text = await response.text();
    let raw: unknown = text;
    try {
      raw = JSON.parse(text);
    } catch {
      // keep raw text
    }

    const parsed = raw as { status?: boolean | string; Status?: boolean | string; reason?: string; detail?: string } | undefined;
    const parsedStatus = parsed?.status ?? parsed?.Status;
    const parsedReason = parsed?.reason || parsed?.detail;
    if (!response.ok) {
      return {
        ok: false,
        target: normalizedTarget,
        reason: parsedReason || `HTTP ${response.status}`,
        raw,
      };
    }

    if (parsedStatus === false || parsedStatus === 'false') {
      return {
        ok: false,
        target: normalizedTarget,
        reason: parsedReason || 'Fonnte menolak pengiriman.',
        raw,
      };
    }

    return { ok: true, target: normalizedTarget, raw };
  } catch (error: any) {
    return {
      ok: false,
      target: normalizedTarget,
      reason: error?.message || 'Gagal menghubungi Fonnte.',
    };
  }
}
