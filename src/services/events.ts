// Core domain-event hook (docs/domain-contract.md §2.9.8). Use cases record events through here; features
// (e.g. notifications) register a hook once. Hooks run synchronously inside the same transaction, so a
// throw anywhere rolls back the booking change and everything the hooks wrote. The core never names a feature.
import type { Actor, Booking, EventAction, InstantMs, LocalDate, NoticeClass } from '../domain/types.ts';
import { insertBookingEvent } from '../data/repos/booking-events.ts';
import { insertClosedDateEvent } from '../data/repos/closed-dates.ts';

export interface BookingDomainEvent {
  kind: 'BOOKING';
  eventId: number;
  action: EventAction;
  actor: Actor;
  before: Booking | null;
  after: Booking;
  now: InstantMs;
}

export interface ClosedDateDomainEvent {
  kind: 'CLOSED_DATE';
  eventId: number;
  action: 'CLOSED' | 'REOPENED';
  date: LocalDate;
  affectedCount: number;
  actorStaffId: string;
  now: InstantMs;
}

export type DomainEvent = BookingDomainEvent | ClosedDateDomainEvent;
export type DomainEventHook = (sql: SqlStorage, event: DomainEvent) => void;

export interface EventBus {
  register(hook: DomainEventHook): () => void;
  emit(sql: SqlStorage, event: DomainEvent): void;
}

export function createEventBus(): EventBus {
  const hooks: DomainEventHook[] = [];
  return {
    register(hook) {
      hooks.push(hook);
      return () => {
        const i = hooks.indexOf(hook);
        if (i >= 0) hooks.splice(i, 1);
      };
    },
    emit(sql, event) {
      for (const hook of hooks) hook(sql, event);
    },
  };
}

export interface RecordBookingEventInput {
  action: EventAction;
  actor: Actor;
  before: Booking | null;
  after: Booking;
  reasonCode: string | null;
  noticeClass: NoticeClass | null;
  requestedAt: InstantMs; // H15
  recordedAt: InstantMs;
  changes: unknown;
}

export function recordBookingEvent(sql: SqlStorage, bus: EventBus, e: RecordBookingEventInput): number {
  const eventId = insertBookingEvent(sql, {
    bookingId: e.after.bookingId,
    action: e.action,
    reasonCode: e.reasonCode,
    noticeClass: e.noticeClass,
    requestedAt: e.requestedAt,
    recordedAt: e.recordedAt,
    actorType: e.actor.kind,
    actorRef: e.actor.kind === 'STAFF' ? e.actor.staffId : null,
    changes: e.changes,
  });
  bus.emit(sql, { kind: 'BOOKING', eventId, action: e.action, actor: e.actor, before: e.before, after: e.after, now: e.requestedAt });
  return eventId;
}

export function recordClosedDateEvent(
  sql: SqlStorage,
  bus: EventBus,
  e: { date: LocalDate; action: 'CLOSED' | 'REOPENED'; reason: string | null; actorStaffId: string; affectedCount: number; now: InstantMs },
): number {
  const eventId = insertClosedDateEvent(sql, e.date, e.action, e.reason, e.actorStaffId, e.now);
  bus.emit(sql, { kind: 'CLOSED_DATE', eventId, action: e.action, date: e.date, affectedCount: e.affectedCount, actorStaffId: e.actorStaffId, now: e.now });
  return eventId;
}
