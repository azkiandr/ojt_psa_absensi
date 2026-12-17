/* Service worker Hadirku — menangani web push notification. */
const DEFAULT_TITLE = 'Hadirku';
const DEFAULT_ICON = '/icon-512.png';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || DEFAULT_TITLE;
  const options = {
    body: payload.body || '',
    icon: payload.icon || DEFAULT_ICON,
    badge: payload.badge || DEFAULT_ICON,
    tag: payload.tag || undefined,
    renotify: Boolean(payload.tag),
    data: { url: payload.url || '/' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (!('focus' in client)) continue;
        try {
          await client.focus();
          try {
            const target = new URL(targetUrl, self.location.origin);
            const current = new URL(client.url);
            if (
              current.pathname + current.search !== target.pathname + target.search &&
              'navigate' in client
            ) {
              await client.navigate(target.href);
            }
          } catch {
            /* navigasi opsional */
          }
          return;
        } catch {
          /* lanjut ke klien berikutnya */
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
