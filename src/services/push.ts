import { api } from './api';

/**
 * Layanan web push browser (Service Worker + Push API).
 * Notifikasi tetap tampil walaupun tab/aplikasi sedang ditutup.
 */

export type PushPermissionState = 'unsupported' | 'default' | 'granted' | 'denied';

export interface PushStatus {
  supported: boolean;
  /** Apakah server sudah punya VAPID key. */
  configured: boolean;
  permission: PushPermissionState;
  subscribed: boolean;
}

export interface PushActionResult {
  ok: boolean;
  message: string;
}

const SW_PATH = '/sw.js';
const SW_SCOPE = '/';

interface PublicKeyResponse {
  success: boolean;
  enabled: boolean;
  publicKey: string;
}

let cachedPublicKey: string | null = null;

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function urlBase64ToArrayBuffer(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const bytes = new Uint8Array(rawData.length);
  for (let index = 0; index < rawData.length; index += 1) {
    bytes[index] = rawData.charCodeAt(index);
  }
  return bytes.buffer;
}

async function fetchPublicKey(): Promise<string> {
  if (cachedPublicKey) return cachedPublicKey;
  const data = await api.request<PublicKeyResponse>('/api/push/public-key');
  if (!data?.enabled || !data.publicKey) {
    throw new Error('Notifikasi browser belum diaktifkan di server.');
  }
  cachedPublicKey = data.publicKey;
  return data.publicKey;
}

async function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  if (existing) return existing;
  return navigator.serviceWorker.register(SW_PATH, { scope: SW_SCOPE });
}

async function getActiveRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await registerServiceWorker();
  if (registration.active) return registration;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => {
      window.setTimeout(
        () => reject(new Error('Service worker belum aktif. Muat ulang halaman lalu coba lagi.')),
        10_000
      );
    }),
  ]);
}

async function getBrowserSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    if (!registration) return null;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function getPushStatus(): Promise<PushStatus> {
  if (!isPushSupported()) {
    return { supported: false, configured: false, permission: 'unsupported', subscribed: false };
  }

  let configured = true;
  try {
    configured = Boolean((await api.request<PublicKeyResponse>('/api/push/public-key')).enabled);
  } catch {
    configured = false;
  }

  return {
    supported: true,
    configured,
    permission: Notification.permission,
    subscribed: Boolean(await getBrowserSubscription()),
  };
}

export async function enableWebPush(): Promise<PushActionResult> {
  if (!isPushSupported()) {
    return { ok: false, message: 'Browser ini tidak mendukung notifikasi push.' };
  }
  if (Notification.permission === 'denied') {
    return {
      ok: false,
      message: 'Notifikasi diblokir browser. Buka pengaturan situs lalu izinkan notifikasi.',
    };
  }

  try {
    // Minta izin lebih dulu agar tetap dalam konteks gesture pengguna (dibutuhkan Safari/Chrome).
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    if (permission !== 'granted') {
      return { ok: false, message: 'Izin notifikasi tidak diberikan.' };
    }

    const publicKey = await fetchPublicKey();

    const registration = await getActiveRegistration();
    const existing = await registration.pushManager.getSubscription();
    const subscription = existing || await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToArrayBuffer(publicKey),
    });

    await api.request('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });

    return { ok: true, message: 'Notifikasi browser aktif di perangkat ini.' };
  } catch (error: any) {
    console.warn('[Push] Gagal mengaktifkan notifikasi:', error);
    return { ok: false, message: error?.message || 'Gagal mengaktifkan notifikasi browser.' };
  }
}

export async function disableWebPush(): Promise<PushActionResult> {
  if (!isPushSupported()) {
    return { ok: false, message: 'Browser ini tidak mendukung notifikasi push.' };
  }
  try {
    const subscription = await getBrowserSubscription();
    if (subscription) {
      await api.request('/api/push/unsubscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
      await subscription.unsubscribe();
    } else {
      await api.request('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({}) });
    }
    return { ok: true, message: 'Notifikasi browser dinonaktifkan.' };
  } catch (error: any) {
    console.warn('[Push] Gagal menonaktifkan notifikasi:', error);
    return { ok: false, message: error?.message || 'Gagal menonaktifkan notifikasi browser.' };
  }
}

/**
 * Sinkronisasi diam-diam: dipanggil setelah login agar endpoint langganan
 * perangkat (yang mungkin berubah) selalu terdaftar di server.
 */
export async function syncWebPush(): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return;
  try {
    const publicKey = await fetchPublicKey();
    const registration = await getActiveRegistration();
    const existing = await registration.pushManager.getSubscription();
    const subscription = existing || await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToArrayBuffer(publicKey),
    });
    await api.request('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });
  } catch (error) {
    console.warn('[Push] Sinkronisasi langganan dilewati:', error);
  }
}

export async function sendTestWebPush(): Promise<PushActionResult> {
  try {
    const data = await api.request<{ success: boolean; message?: string }>('/api/push/test', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return { ok: true, message: data.message || 'Notifikasi uji coba dikirim.' };
  } catch (error: any) {
    return { ok: false, message: error?.message || 'Gagal mengirim notifikasi uji coba.' };
  }
}
