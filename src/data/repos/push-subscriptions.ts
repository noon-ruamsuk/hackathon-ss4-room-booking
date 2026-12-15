// push_subscriptions (§2.9.3, §2.9.4). Endpoints identify a device: never logged in full, never public.
import { toIso } from '../../domain/time.ts';
import type { InstantMs } from '../../domain/types.ts';

export type PushSubscriptionRow = {
  subscription_id: number;
  staff_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  ua_label: string | null;
  vapid_key_id: string;
  created_at_utc: string;
  last_success_at_utc: string | null;
  failure_count: number;
};

export function listSubscriptionsByStaff(sql: SqlStorage, staffId: string): PushSubscriptionRow[] {
  return sql.exec<PushSubscriptionRow>('SELECT * FROM push_subscriptions WHERE staff_id = ? ORDER BY subscription_id', staffId).toArray();
}

export function getSubscriptionByEndpoint(sql: SqlStorage, endpoint: string): PushSubscriptionRow | null {
  return sql.exec<PushSubscriptionRow>('SELECT * FROM push_subscriptions WHERE endpoint = ?', endpoint).toArray()[0] ?? null;
}

/** Same endpoint again = reassign to this account (the device changed hands) and refresh keys. */
export function upsertSubscription(
  sql: SqlStorage,
  s: { staffId: string; endpoint: string; p256dh: string; auth: string; uaLabel: string | null; vapidKeyId: string },
  now: InstantMs,
): number {
  return sql.exec<{ subscription_id: number }>(
    `INSERT INTO push_subscriptions (staff_id, endpoint, p256dh, auth, ua_label, vapid_key_id, created_at_utc, failure_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(endpoint) DO UPDATE SET staff_id = excluded.staff_id, p256dh = excluded.p256dh, auth = excluded.auth,
       ua_label = excluded.ua_label, vapid_key_id = excluded.vapid_key_id, failure_count = 0
     RETURNING subscription_id`,
    s.staffId, s.endpoint, s.p256dh, s.auth, s.uaLabel, s.vapidKeyId, toIso(now),
  ).one().subscription_id;
}

/** Keeps at most `max` devices: removes the ones whose last success is oldest (never succeeded = oldest). */
export function trimSubscriptions(sql: SqlStorage, staffId: string, max: number): void {
  sql.exec(
    `DELETE FROM push_subscriptions WHERE subscription_id IN (
       SELECT subscription_id FROM push_subscriptions WHERE staff_id = ?
       ORDER BY COALESCE(last_success_at_utc, created_at_utc) DESC, subscription_id DESC LIMIT -1 OFFSET ?)`,
    staffId, max,
  );
}

export function deleteSubscriptionById(sql: SqlStorage, id: number): void {
  sql.exec('DELETE FROM push_subscriptions WHERE subscription_id = ?', id);
}

export function deleteSubscriptionsOfStaff(sql: SqlStorage, staffId: string): void {
  sql.exec('DELETE FROM push_subscriptions WHERE staff_id = ?', staffId);
}

export function recordPushSuccess(sql: SqlStorage, id: number, now: InstantMs): void {
  sql.exec('UPDATE push_subscriptions SET last_success_at_utc = ?, failure_count = 0 WHERE subscription_id = ?', toIso(now), id);
}

export function recordPushFailure(sql: SqlStorage, id: number): void {
  sql.exec('UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE subscription_id = ?', id);
}

/**
 * Subscriptions of active staff in the given audience, excluding the actor and anyone who switched push off for
 * this notification type (push_preferences, §2.9.5).
 */
export function subscriptionsForAudience(
  sql: SqlStorage,
  audience: string,
  recipientStaffId: string | null,
  actorStaffId: string | null,
  type: string,
): PushSubscriptionRow[] {
  return sql.exec<PushSubscriptionRow>(
    `SELECT p.* FROM push_subscriptions p JOIN staff s ON s.staff_id = p.staff_id
     WHERE s.is_active = 1
       AND (? = 'ALL_STAFF' OR (? = 'OWNER_ONLY' AND s.role = 'OWNER') OR s.staff_id = ?)
       AND (? IS NULL OR s.staff_id <> ?)
       AND NOT EXISTS (SELECT 1 FROM push_preferences pp WHERE pp.staff_id = s.staff_id AND pp.type = ? AND pp.enabled = 0)
     ORDER BY p.subscription_id`,
    audience, audience, recipientStaffId, actorStaffId, actorStaffId, type,
  ).toArray();
}

export function getSubscriptionById(sql: SqlStorage, id: number): PushSubscriptionRow | null {
  return sql.exec<PushSubscriptionRow>('SELECT * FROM push_subscriptions WHERE subscription_id = ?', id).toArray()[0] ?? null;
}

/** Daily cleanup (§2.9.4): inactive accounts, and >= 5 failures with no success in 7 days. */
export function cleanupSubscriptions(sql: SqlStorage, now: InstantMs): number {
  const a = sql.exec('DELETE FROM push_subscriptions WHERE staff_id IN (SELECT staff_id FROM staff WHERE is_active = 0)').rowsWritten;
  const weekAgo = toIso(now - 7 * 24 * 3600_000);
  const b = sql.exec(
    'DELETE FROM push_subscriptions WHERE failure_count >= 5 AND (last_success_at_utc IS NULL OR last_success_at_utc < ?)',
    weekAgo,
  ).rowsWritten;
  return a + b;
}
