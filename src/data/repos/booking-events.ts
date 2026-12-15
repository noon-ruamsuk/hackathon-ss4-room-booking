// booking_events: the booking audit trail (NFR11, IR-01 for booking actions).
import { toIso } from '../../domain/time.ts';
import type { EventAction, InstantMs, NoticeClass } from '../../domain/types.ts';

export type BookingEventRow = {
  event_id: number;
  booking_id: number;
  action: string;
  reason_code: string | null;
  notice_class: string | null;
  requested_at_utc: string;
  recorded_at_utc: string;
  actor_type: string;
  actor_ref: string | null;
  changes_json: string | null;
};

export interface NewBookingEvent {
  bookingId: number;
  action: EventAction;
  reasonCode: string | null;
  noticeClass: NoticeClass | null;
  requestedAt: InstantMs; // H15: receivedAt
  recordedAt: InstantMs; // commit time
  actorType: 'CUSTOMER_WEB' | 'STAFF' | 'SYSTEM_SEED';
  actorRef: string | null;
  changes: unknown;
}

export function insertBookingEvent(sql: SqlStorage, e: NewBookingEvent): number {
  return sql.exec<{ event_id: number }>(
    `INSERT INTO booking_events (booking_id, action, reason_code, notice_class, requested_at_utc, recorded_at_utc, actor_type, actor_ref, changes_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING event_id`,
    e.bookingId, e.action, e.reasonCode, e.noticeClass, toIso(e.requestedAt), toIso(e.recordedAt), e.actorType, e.actorRef,
    e.changes === null || e.changes === undefined ? null : JSON.stringify(e.changes),
  ).one().event_id;
}

export function listEventsByBooking(sql: SqlStorage, bookingId: number): BookingEventRow[] {
  return sql.exec<BookingEventRow>('SELECT * FROM booking_events WHERE booking_id = ? ORDER BY recorded_at_utc, event_id', bookingId).toArray();
}

export function getBookingEvent(sql: SqlStorage, eventId: number): BookingEventRow | null {
  return sql.exec<BookingEventRow>('SELECT * FROM booking_events WHERE event_id = ?', eventId).toArray()[0] ?? null;
}
