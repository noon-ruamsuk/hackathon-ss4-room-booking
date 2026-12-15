// Port for sending Web Push (§2.9.8). The store injects the real gateway (src/infra/web-push) or a fake in
// tests; services never import infra. Type-only file: infra may import it.
import type { PushTestPayload } from '../../contracts/api-types.ts';
import type { NotificationPayload, PushUrgency } from '../../domain/notifications.ts';

export interface PushTarget {
  subscriptionId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushMessage {
  payload: NotificationPayload | PushTestPayload;
  ttlSeconds: number;
  urgency: PushUrgency;
  topic: string; // <= 32 base64url chars, no customer data (§2.9.10)
}

/** A numeric HTTP status from the push service, or a transport failure. */
export type PushSendResult = { status: number } | { status: 'TIMEOUT' | 'NETWORK_ERROR' };

export interface PushGateway {
  /** VAPID public key (base64url, 87 chars) the browser subscribes with. */
  readonly vapidPublicKey: string;
  /** Must not throw for HTTP or network failures; may throw for encryption errors (caller logs and skips). */
  send(target: PushTarget, message: PushMessage): Promise<PushSendResult>;
}
