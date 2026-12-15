// Web Push gateway (§2.9.9) on @block65/webcrypto-web-push 2.0.0: RFC 8291 aes128gcm body + RFC 8292 VAPID.
// - VAPID Authorization is cached per push-service origin and reused until 1 h before its 12 h expiry
//   (Apple: do not mint a new JWT more than once an hour).
// - Endpoint host must be on the push allowlist (BE-04): checked again here, not only at subscribe time.
// - Never throws for HTTP/network problems; returns the status or TIMEOUT / NETWORK_ERROR.
import { encryptNotification, vapidHeaders, type PushSubscription } from '@block65/webcrypto-web-push';
import { NOTIFICATION_RULES } from '../../domain/config.ts';
import { isAllowedPushHost } from '../../domain/notifications.ts';
import type { PushGateway, PushMessage, PushSendResult, PushTarget } from '../../services/notifications/ports.ts';

export interface WebPushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const JWT_LIFETIME_MS = 12 * 3600_000; // set by the library
const JWT_REUSE_MS = JWT_LIFETIME_MS - 3600_000;

export function createWebPushGateway(cfg: WebPushConfig): PushGateway {
  const doFetch = cfg.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const now = cfg.now ?? (() => Date.now());
  const timeoutMs = cfg.timeoutMs ?? NOTIFICATION_RULES.pushTimeoutMs;
  const vapid = { subject: cfg.subject, publicKey: cfg.publicKey, privateKey: cfg.privateKey };
  const authCache = new Map<string, { authorization: string; mintedAt: number }>();

  async function authorizationFor(sub: PushSubscription): Promise<string> {
    const origin = new URL(sub.endpoint).origin;
    const cached = authCache.get(origin);
    if (cached && now() - cached.mintedAt < JWT_REUSE_MS) return cached.authorization;
    const { headers } = await vapidHeaders(sub, vapid);
    authCache.set(origin, { authorization: headers.authorization, mintedAt: now() });
    return headers.authorization;
  }

  return {
    vapidPublicKey: cfg.publicKey,
    async send(target: PushTarget, message: PushMessage): Promise<PushSendResult> {
      const url = new URL(target.endpoint);
      if (url.protocol !== 'https:' || !isAllowedPushHost(url.hostname)) return { status: 'NETWORK_ERROR' };
      const sub: PushSubscription = { endpoint: target.endpoint, expirationTime: null, keys: { p256dh: target.p256dh, auth: target.auth } };
      const authorization = await authorizationFor(sub);
      const body = await encryptNotification(sub, new TextEncoder().encode(JSON.stringify(message.payload)));
      try {
        const res = await doFetch(target.endpoint, {
          method: 'POST',
          headers: {
            authorization,
            ttl: String(Math.max(0, Math.floor(message.ttlSeconds))), // always explicit: the library default is 60
            urgency: message.urgency,
            topic: message.topic,
            'content-encoding': 'aes128gcm',
            'content-type': 'application/octet-stream',
          },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        // Drain the body so the connection can be reused.
        await res.body?.cancel();
        return { status: res.status };
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        return { status: name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR' };
      }
    },
  };
}
