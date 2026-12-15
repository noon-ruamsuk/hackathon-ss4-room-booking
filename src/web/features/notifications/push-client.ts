// Browser push on this device (domain-contract §2.9.9, ux-flows §2.4 "Browser push").
// - The service worker is registered only in the staff area after login, scope '/staff/'.
// - Permission is requested only from the "เปิดการแจ้งเตือน" click handler, never on page load.
// - The VAPID key used is remembered; if the server key changed, re-subscribe without asking again.
// - Logout: DELETE the subscription on the server and unsubscribe() BEFORE the session is deleted.
import { notificationsApi, type ApiFail } from '../../api-client/index.ts';

export type PushState =
  | 'checking'
  | 'server-off' // FEATURE_PUSH off or no VAPID key: the bell still works
  | 'unsupported'
  | 'ios-needs-install'
  | 'default'
  | 'denied'
  | 'subscribed'
  | 'off' // permission granted but this device is not subscribed
  | 'error';

/** Production: the built /sw.js (classic). Dev: Vite serves /sw.js as an ES module (see vite.config.ts). */
const SW_URL = '/sw.js';
const SW_SCOPE = '/staff/';
const KEY_STORE = 'ss4.pushVapidKey';

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}
function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function pushSupport(): 'supported' | 'unsupported' | 'ios-needs-install' {
  const ok = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (ok) return 'supported';
  if (isIos() && !isStandalone()) return 'ios-needs-install';
  return 'unsupported';
}

export function deviceLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'เบราว์เซอร์';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'อุปกรณ์';
  return `${browser} บน ${os}`.slice(0, 60);
}

let registration: Promise<ServiceWorkerRegistration | null> | null = null;

/** Register (once) the staff service worker. Safe to call repeatedly; resolves null when unsupported or failing. */
export function ensureRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (pushSupport() !== 'supported') return Promise.resolve(null);
  registration ??= navigator.serviceWorker
    .register(SW_URL, { scope: SW_SCOPE, type: import.meta.env.DEV ? 'module' : 'classic' })
    .catch(() => {
      registration = null;
      return null;
    });
  return registration;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await ensureRegistration();
  if (!reg) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function currentEndpoint(): Promise<string | null> {
  return (await currentSubscription())?.endpoint ?? null;
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function sendToServer(sub: PushSubscription): Promise<ApiFail | null> {
  const json = sub.toJSON();
  const keys = json.keys ?? {};
  const r = await notificationsApi.subscribe({
    endpoint: sub.endpoint,
    keys: { p256dh: keys['p256dh'] ?? '', auth: keys['auth'] ?? '' },
    expirationTime: sub.expirationTime ?? null,
    uaLabel: deviceLabel(),
  });
  return r.ok ? null : r;
}

/** Work out the state for this device (no prompts). Also repairs a subscription made with an old VAPID key. */
export async function readState(): Promise<{ state: PushState; publicKey: string | null }> {
  const support = pushSupport();
  if (support !== 'supported') return { state: support, publicKey: null };
  const v = await notificationsApi.vapidKey();
  if (!v.ok) return { state: v.status === 404 ? 'server-off' : 'error', publicKey: null };
  if (!v.data.enabled || !v.data.publicKey) return { state: 'server-off', publicKey: null };
  const key = v.data.publicKey;
  if (Notification.permission === 'denied') return { state: 'denied', publicKey: key };
  if (Notification.permission === 'default') return { state: 'default', publicKey: key };
  const sub = await currentSubscription();
  if (!sub) return { state: 'off', publicKey: key };
  if (window.localStorage.getItem(KEY_STORE) !== key) {
    // Key rotated: the old subscription cannot receive pushes any more. Permission is already granted.
    try {
      await notificationsApi.unsubscribe(sub.endpoint);
      await sub.unsubscribe();
      const again = await subscribeWithKey(key);
      return { state: again ? 'error' : 'subscribed', publicKey: key };
    } catch {
      return { state: 'error', publicKey: key };
    }
  }
  return { state: 'subscribed', publicKey: key };
}

async function subscribeWithKey(publicKey: string): Promise<ApiFail | Error | null> {
  const reg = await ensureRegistration();
  if (!reg) return new Error('no service worker');
  await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey) });
  const fail = await sendToServer(sub);
  if (fail) {
    await sub.unsubscribe().catch(() => undefined);
    return fail;
  }
  window.localStorage.setItem(KEY_STORE, publicKey);
  return null;
}

/**
 * Call ONLY from a click handler. Asks permission (if needed), subscribes and registers the device.
 * Returns the new state: 'subscribed', 'denied', 'default' (prompt dismissed) or 'error'.
 */
export async function enablePush(publicKey: string): Promise<PushState> {
  let permission = Notification.permission;
  if (permission === 'default') permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'default';
  try {
    return (await subscribeWithKey(publicKey)) ? 'error' : 'subscribed';
  } catch {
    return 'error';
  }
}

/** Stop push on this device: server first, then the browser subscription. Permission stays granted. */
export async function disablePush(): Promise<boolean> {
  const sub = await currentSubscription();
  if (!sub) return true;
  const r = await notificationsApi.unsubscribe(sub.endpoint);
  if (!r.ok && r.status !== 404) return false;
  await sub.unsubscribe().catch(() => undefined);
  return true;
}

/** Logout hook: best effort, never blocks logout for long. */
export async function unsubscribeOnLogout(): Promise<void> {
  if (pushSupport() !== 'supported') return;
  const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE).catch(() => undefined);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  if (!sub) return;
  await notificationsApi.unsubscribe(sub.endpoint);
  await sub.unsubscribe().catch(() => undefined);
}
