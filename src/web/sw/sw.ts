// Staff service worker (domain-contract §2.9.9). Built to dist/web/sw.js (fixed name) by the vite.config.ts
// plugin; registered only in the staff area after login with scope '/staff/'.
// - NO fetch handler: nothing is cached and /api/* is never intercepted.
// - push: always showNotification (Safari revokes permission for silent pushes), tag = Topic, then
//   postMessage({kind:'notification'}) to open pages so the bell refreshes at once.
// - notificationclick: focus an open window and navigate it, else open a new one.
// - pushsubscriptionchange: re-subscribe with the same key and tell the server.
import { toInstant, type NotificationPayload } from '../../domain/index.ts';
import { pushText, targetUrl } from '../features/notifications/copy/notifications.th.ts';
import type { SwClient, SwGlobal, SwNotificationEvent, SwPushEvent, SwSubscriptionChangeEvent } from './sw-types.ts';

const sw = self as unknown as SwGlobal;

function topicOf(p: Partial<NotificationPayload>): string {
  if (p.bookingId != null) return `b${p.bookingId}`;
  if (p.localDate) return `d${p.localDate.replace(/-/g, '')}`;
  return 'test';
}

function parse(e: SwPushEvent): Partial<NotificationPayload> & { type?: string } {
  try {
    return (e.data?.json() ?? {}) as Partial<NotificationPayload>;
  } catch {
    return {};
  }
}

sw.addEventListener('install', () => {
  void sw.skipWaiting();
});
sw.addEventListener('activate', (e) => {
  e.waitUntil(sw.clients.claim());
});

sw.addEventListener('push', (e) => {
  const p = parse(e);
  const startMs = p.localDate && p.start ? safeInstant(p.localDate, p.start) : null;
  const { title, body } = pushText(p, Date.now(), startMs);
  const url = p.type ? targetUrl({ type: p.type, bookingId: p.bookingId ?? null, data: p }, p.notificationId) : '/staff';
  e.waitUntil(
    (async () => {
      await sw.registration.showNotification(title, {
        body,
        tag: topicOf(p),
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        lang: 'th',
        data: { url },
      });
      const list = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of list) c.postMessage({ kind: 'notification' });
    })(),
  );
});

function safeInstant(date: string, time: string): number | null {
  try {
    return toInstant(date, time);
  } catch {
    return null;
  }
}

sw.addEventListener('notificationclick', (e: SwNotificationEvent) => {
  e.notification.close();
  const raw = (e.notification.data as { url?: string } | null)?.url ?? '/staff';
  const url = new URL(raw.startsWith('/staff') ? raw : '/staff', sw.location.origin).href;
  e.waitUntil(
    (async () => {
      const list = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = list.find((c: SwClient) => new URL(c.url).pathname.startsWith('/staff')) ?? list[0];
      if (mine) {
        const focused = await mine.focus();
        await (focused.navigate?.(url) ?? Promise.resolve(null)).catch(() => null);
        return;
      }
      await sw.clients.openWindow(url);
    })(),
  );
});

sw.addEventListener('pushsubscriptionchange', (e: SwSubscriptionChangeEvent) => {
  e.waitUntil(
    (async () => {
      const key = e.oldSubscription?.options.applicationServerKey ?? null;
      if (!key) return; // the page repairs it on next open (VAPID key check in push-client.ts)
      const sub = await sw.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const json = sub.toJSON() as { endpoint: string; keys?: Record<string, string>; expirationTime?: number | null };
      await fetch('/api/staff/push/subscriptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: { p256dh: json.keys?.['p256dh'] ?? '', auth: json.keys?.['auth'] ?? '' },
          expirationTime: json.expirationTime ?? null,
        }),
      });
    })(),
  );
});
