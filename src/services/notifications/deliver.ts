// Sends Web Push after commit (§2.9.6). Best effort: never throws, never blocks a booking response.
// One drain at a time per Durable Object (in-memory flag, because the DO can interleave requests at await).
import type { PushTestPayload } from '../../contracts/api-types.ts';
import { NOTIFICATION_RULES } from '../../domain/config.ts';
import {
  classifyPushResponse, isPushStale, pushHeadersFor, pushTopic, type NotificationPayload, type NotificationType,
  type PushOutcome,
} from '../../domain/notifications.ts';
import { fromIso, todayOf } from '../../domain/time.ts';
import {
  incrementPushAttempts, listPendingPush, setPushStatus, type NotificationRow, type Viewer,
} from '../../data/repos/notifications.ts';
import {
  deleteSubscriptionById, listSubscriptionsByStaff, recordPushFailure, recordPushSuccess, subscriptionsForAudience,
  type PushSubscriptionRow,
} from '../../data/repos/push-subscriptions.ts';
import { inWriteTransaction } from '../../data/transaction.ts';
import type { Clock } from '../clock.ts';
import type { Logger } from '../log.ts';
import type { PushGateway, PushMessage, PushSendResult } from './ports.ts';

export interface DeliverDeps {
  storage: DurableObjectStorage;
  clock: Clock;
  log: Logger;
  gateway: PushGateway;
}

export interface DrainState {
  running: boolean;
}

export interface DrainReport {
  fetches: number;
  done: number;
  skipped: number;
  leftPending: boolean;
}

const BATCH = 10;

function toTarget(s: PushSubscriptionRow) {
  return { subscriptionId: s.subscription_id, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth };
}

/** Runs `fn` over items with at most `limit` in flight. */
async function pool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  });
  await Promise.all(workers);
  return out;
}

async function sendOne(deps: DeliverDeps, sub: PushSubscriptionRow, message: PushMessage): Promise<{ outcome: PushOutcome; status: number | null }> {
  let result: PushSendResult;
  try {
    result = await deps.gateway.send(toTarget(sub), message);
  } catch (err) {
    deps.log.log('error', 'push_encrypt_failed', { subscriptionId: sub.subscription_id, endpoint: sub.endpoint, error: err });
    result = { status: 'NETWORK_ERROR' };
  }
  const cls = classifyPushResponse(result.status);
  const now = deps.clock.now();
  inWriteTransaction(deps.storage, (sql) => {
    if (cls.action === 'MARK_SUCCESS') recordPushSuccess(sql, sub.subscription_id, now);
    else if (cls.action === 'DELETE_SUBSCRIPTION') deleteSubscriptionById(sql, sub.subscription_id);
    else recordPushFailure(sql, sub.subscription_id);
  });
  if (cls.log !== 'none') deps.log.log(cls.log, 'push_response', { subscriptionId: sub.subscription_id, endpoint: sub.endpoint, status: result.status });
  return { outcome: cls.outcome, status: typeof result.status === 'number' ? result.status : null };
}

function messageFor(row: NotificationRow, now: number): PushMessage {
  const payload = JSON.parse(row.payload_json) as NotificationPayload;
  const h = pushHeadersFor(row.type as NotificationType, now, row.starts_at_utc === null ? null : fromIso(row.starts_at_utc));
  return { payload, ttlSeconds: h.ttlSeconds, urgency: h.urgency, topic: pushTopic(payload) };
}

/**
 * Sends PENDING rows in id order, at most `fetchCap` (40) fetches per run, 6 in flight. A row whose devices do
 * not fit in the remaining budget stays PENDING for the next alarm run (§2.9.6 step 5).
 */
export async function drainPush(deps: DeliverDeps, state: DrainState, fetchCap: number = NOTIFICATION_RULES.pushFetchCapPerInvocation): Promise<DrainReport> {
  const report: DrainReport = { fetches: 0, done: 0, skipped: 0, leftPending: false };
  if (state.running) return report;
  state.running = true;
  try {
    let budget = fetchCap;
    outer: for (;;) {
      const rows = inWriteTransaction(deps.storage, (sql) => listPendingPush(sql, BATCH));
      if (rows.length === 0) break;
      for (const row of rows) {
        const now = deps.clock.now();
        if (isPushStale(fromIso(row.created_at_utc), row.push_attempts, now)) {
          inWriteTransaction(deps.storage, (sql) => setPushStatus(sql, row.notification_id, 'SKIPPED'));
          report.skipped++;
          continue;
        }
        let subs = inWriteTransaction(deps.storage, (sql) => subscriptionsForAudience(sql, row.audience, row.recipient_staff_id, row.actor_staff_id, row.type));
        if (subs.length > budget) {
          if (budget < fetchCap) {
            report.leftPending = true;
            break outer;
          }
          subs = subs.slice(0, budget); // can never fit: send what the cap allows
        }
        inWriteTransaction(deps.storage, (sql) => incrementPushAttempts(sql, row.notification_id));
        const message = messageFor(row, now);
        await pool(subs, NOTIFICATION_RULES.pushConcurrency, (s) => sendOne(deps, s, message));
        budget -= subs.length;
        report.fetches += subs.length;
        inWriteTransaction(deps.storage, (sql) => setPushStatus(sql, row.notification_id, 'DONE'));
        report.done++;
      }
      if (rows.length < BATCH) break;
    }
  } catch (err) {
    deps.log.log('error', 'push_drain_failed', { error: err });
  } finally {
    state.running = false;
  }
  return report;
}

/** POST /api/staff/push/test: only the caller's devices; waits for the real results. */
export async function sendTestPush(
  deps: DeliverDeps,
  viewer: Viewer,
): Promise<{ subscriptionId: number; uaLabel: string | null; outcome: PushOutcome; status: number | null }[]> {
  const subs = inWriteTransaction(deps.storage, (sql) => listSubscriptionsByStaff(sql, viewer.staffId));
  const payload: PushTestPayload = { v: 1, type: 'TEST', notificationId: 0, bookingId: null };
  const message: PushMessage = { payload, ttlSeconds: 60, urgency: 'normal', topic: `test${todayOf(deps.clock.now()).replaceAll('-', '')}` };
  const results = await pool(subs, NOTIFICATION_RULES.pushConcurrency, (s) => sendOne(deps, s, message));
  return subs.map((s, i) => ({ subscriptionId: s.subscription_id, uaLabel: s.ua_label, outcome: results[i]!.outcome, status: results[i]!.status }));
}
