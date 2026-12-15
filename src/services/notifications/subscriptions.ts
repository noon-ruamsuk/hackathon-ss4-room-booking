// Push devices of the signed-in account (§2.9.5). Endpoint host allowlist = SSRF guard (BE-04).
import type { PushDeviceView } from '../../contracts/api-types.ts';
import { NOTIFICATION_RULES } from '../../domain/config.ts';
import { DomainException } from '../../domain/errors.ts';
import { validatePushSubscription } from '../../domain/notifications.ts';
import type { InstantMs } from '../../domain/types.ts';
import {
  deleteSubscriptionById, getSubscriptionByEndpoint, getSubscriptionById, listSubscriptionsByStaff, trimSubscriptions, upsertSubscription,
} from '../../data/repos/push-subscriptions.ts';
import type { Viewer } from '../../data/repos/notifications.ts';

export function vapidKeyIdOf(publicKey: string): string {
  return publicKey.slice(0, 8);
}

export function createSubscription(sql: SqlStorage, viewer: Viewer, body: unknown, vapidPublicKey: string, now: InstantMs): number {
  const v = validatePushSubscription(body);
  if (!v.ok) throw new DomainException(v.error);
  const id = upsertSubscription(sql, { staffId: viewer.staffId, ...v.value, vapidKeyId: vapidKeyIdOf(vapidPublicKey) }, now);
  trimSubscriptions(sql, viewer.staffId, NOTIFICATION_RULES.maxPushDevicesPerStaff);
  return id;
}

export function listDevices(sql: SqlStorage, viewer: Viewer, endpoint: string | null): PushDeviceView[] {
  return listSubscriptionsByStaff(sql, viewer.staffId).map((r) => ({
    subscriptionId: r.subscription_id,
    uaLabel: r.ua_label,
    createdAt: r.created_at_utc,
    lastSuccessAt: r.last_success_at_utc,
    failureCount: r.failure_count,
    isThisDevice: endpoint !== null && r.endpoint === endpoint,
  }));
}

/** Another account's endpoint or an unknown one -> NOT_FOUND (does not reveal which). */
export function deleteSubscription(sql: SqlStorage, viewer: Viewer, body: unknown): void {
  const endpoint = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['endpoint'] : undefined;
  if (typeof endpoint !== 'string' || endpoint === '') throw new DomainException({ code: 'REQUIRED_FIELD', fieldErrors: { endpoint: 'REQUIRED_FIELD' } });
  const row = getSubscriptionByEndpoint(sql, endpoint);
  if (!row || row.staff_id !== viewer.staffId) throw new DomainException({ code: 'NOT_FOUND' });
  deleteSubscriptionById(sql, row.subscription_id);
}

/**
 * DELETE /api/staff/push/subscriptions/:id (gap d): remove one of the caller's OTHER devices from the settings
 * page (only the device itself knows its endpoint). Another account's id or an unknown id -> NOT_FOUND.
 */
export function deleteSubscriptionOfViewer(sql: SqlStorage, viewer: Viewer, rawId: string): void {
  const id = /^\d{1,12}$/.test(rawId) ? Number(rawId) : null;
  const row = id === null ? null : getSubscriptionById(sql, id);
  if (!row || row.staff_id !== viewer.staffId) throw new DomainException({ code: 'NOT_FOUND' });
  deleteSubscriptionById(sql, row.subscription_id);
}
