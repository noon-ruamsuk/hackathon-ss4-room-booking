// Time-based alerts + housekeeping, run by the Durable Object alarm (§2.9.6). Idempotent: dedupe keys make a
// repeated or retried alarm safe. Never changes a booking (no auto approve/cancel, SA line 566).
import { BOOKING_RULES, NOTIFICATION_RULES } from '../../domain/config.ts';
import { dueTimeAlerts, retentionCutoff, shouldRunDailyCleanup } from '../../domain/notifications.ts';
import { closedDatePredicate } from '../../domain/queues.ts';
import { minutes, todayOf, toIso } from '../../domain/time.ts';
import type { Booking, InstantMs } from '../../domain/types.ts';
import { listPendingApproval, listUnconfirmedStartingBetween } from '../../data/repos/bookings.ts';
import { allClosedDateValues } from '../../data/repos/closed-dates.ts';
import { getMeta, setMeta } from '../../data/repos/meta.ts';
import { deleteNotificationsBefore } from '../../data/repos/notifications.ts';
import { cleanupSubscriptions } from '../../data/repos/push-subscriptions.ts';
import { inWriteTransaction } from '../../data/transaction.ts';
import { insertDrafts } from './on-domain-event.ts';

const CLEANUP_META_KEY = 'notifications.lastCleanupDate';

export interface SweepReport {
  created: number;
  staleSkipped: number;
  cleanup: { notificationsDeleted: number; subscriptionsDeleted: number } | null;
}

export function runSweep(storage: DurableObjectStorage, now: InstantMs, pushEnabled: boolean): SweepReport {
  const created = inWriteTransaction(storage, (sql) => {
    const byId = new Map<number, Booking>();
    for (const b of listPendingApproval(sql)) byId.set(b.bookingId, b);
    for (const b of listUnconfirmedStartingBetween(sql, now, now + minutes(BOOKING_RULES.unconfirmedSoonAlertMinutes))) byId.set(b.bookingId, b);
    const drafts = dueTimeAlerts(now, [...byId.values()], closedDatePredicate(allClosedDateValues(sql)));
    return insertDrafts(sql, drafts, pushEnabled, now);
  });

  // PENDING pushes that are too old or tried too often become SKIPPED (still shown in the bell).
  const staleSkipped = inWriteTransaction(storage, (sql) =>
    sql.exec(
      `UPDATE notifications SET push_status = 'SKIPPED'
       WHERE push_status = 'PENDING' AND (push_attempts >= ? OR created_at_utc < ?)`,
      NOTIFICATION_RULES.pushMaxAttempts, toIso(now - minutes(NOTIFICATION_RULES.pushPendingMaxAgeMinutes)),
    ).rowsWritten,
  );

  const cleanup = inWriteTransaction(storage, (sql) => {
    if (!shouldRunDailyCleanup(now, getMeta(sql, CLEANUP_META_KEY))) return null;
    const notificationsDeleted = deleteNotificationsBefore(sql, retentionCutoff(now), NOTIFICATION_RULES.cleanupBatchSize);
    const subscriptionsDeleted = cleanupSubscriptions(sql, now);
    setMeta(sql, CLEANUP_META_KEY, todayOf(now));
    return { notificationsDeleted, subscriptionsDeleted };
  });

  return { created, staleSkipped, cleanup };
}
