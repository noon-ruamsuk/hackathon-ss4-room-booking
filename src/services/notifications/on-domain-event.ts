// Writes notification rows in the SAME transaction as the booking change (§2.9.6). Pure decisions come from
// the domain (decideForBookingEvent / decideForClosedDate); this hook only inserts with dedupe.
import { buildNotificationPayload, decideForBookingEvent, decideForClosedDate, initialPushStatus, type NotificationDraft } from '../../domain/notifications.ts';
import type { InstantMs } from '../../domain/types.ts';
import { insertNotification } from '../../data/repos/notifications.ts';
import type { DomainEvent, DomainEventHook } from '../events.ts';

export function insertDrafts(sql: SqlStorage, drafts: readonly NotificationDraft[], pushEnabled: boolean, now: InstantMs): number {
  let created = 0;
  for (const draft of drafts) {
    const id = insertNotification(sql, draft, (nid) => buildNotificationPayload(nid, draft), initialPushStatus(pushEnabled), now);
    if (id !== null) created++;
  }
  return created;
}

function draftsFor(event: DomainEvent): NotificationDraft[] {
  if (event.kind === 'BOOKING') {
    return decideForBookingEvent({ eventId: event.eventId, action: event.action, actor: event.actor, before: event.before, after: event.after, now: event.now });
  }
  if (event.action === 'CLOSED') {
    return decideForClosedDate({ closedDateEventId: event.eventId, date: event.date, affectedCount: event.affectedCount, actorStaffId: event.actorStaffId });
  }
  return [];
}

export function createNotificationHook(pushEnabled: () => boolean): DomainEventHook {
  return (sql, event) => {
    insertDrafts(sql, draftsFor(event), pushEnabled(), event.now);
  };
}
