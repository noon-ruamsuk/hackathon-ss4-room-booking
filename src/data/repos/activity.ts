// Activity log (feature: activity log): booking_events across all bookings with their booking, newest first.
// Read-only. Uses the existing tables; no schema change. Filters come from domain/activity.ts (already validated).
import { toIso } from '../../domain/time.ts';
import { ACTIVITY_ACTOR_WEB, type ActivityFilter } from '../../domain/activity.ts';
import type { BookingEventRow } from './booking-events.ts';
import type { BookingRow } from './bookings.ts';

/** One event with its booking (columns of both tables; booking_id is the same in each). */
export type ActivityRow = BookingEventRow & BookingRow;
export type ActivityCountRow = { action: string; notice_class: string | null; n: number };

function where(f: ActivityFilter, withCursor: boolean): { sql: string; args: (string | number | null)[] } {
  const parts = ['e.recorded_at_utc >= ?', 'e.recorded_at_utc < ?'];
  const args: (string | number | null)[] = [toIso(f.fromAt), toIso(f.toAt)];
  if (f.actions.length > 0) {
    parts.push(`e.action IN (${f.actions.map(() => '?').join(', ')})`);
    args.push(...f.actions);
  }
  if (f.room !== null) {
    parts.push('b.room_id = ?');
    args.push(f.room);
  }
  if (f.actor === ACTIVITY_ACTOR_WEB) parts.push(`e.actor_type = 'CUSTOMER_WEB'`);
  else if (f.actor !== null) {
    parts.push('e.actor_ref = ?');
    args.push(f.actor);
  }
  if (f.q !== null) {
    // instr(), not LIKE: Durable Object SQLite rejects LIKE patterns over 50 bytes ("pattern too complex").
    // lower() folds ASCII only, which matches LIKE's case rule.
    parts.push(`(instr(lower(b.customer_name), lower(?)) > 0 OR instr(lower(b.public_ref), lower(?)) > 0${f.qDigits ? ' OR instr(b.phone, ?) > 0' : ''})`);
    args.push(f.q, f.q);
    if (f.qDigits) args.push(f.qDigits);
  }
  if (withCursor && f.cursor) {
    parts.push('(e.recorded_at_utc < ? OR (e.recorded_at_utc = ? AND e.event_id < ?))');
    args.push(f.cursor.recordedAt, f.cursor.recordedAt, f.cursor.eventId);
  }
  return { sql: parts.join(' AND '), args };
}

/** Newest first; `limit` rows after the cursor. */
export function listActivity(sql: SqlStorage, f: ActivityFilter, limit: number): ActivityRow[] {
  const w = where(f, true);
  return sql.exec<ActivityRow>(
    `SELECT b.*, e.* FROM booking_events e JOIN bookings b ON b.booking_id = e.booking_id
      WHERE ${w.sql}
      ORDER BY e.recorded_at_utc DESC, e.event_id DESC
      LIMIT ?`,
    ...w.args, limit,
  ).toArray();
}

/** Counts per action (and notice class) for the whole filtered range, ignoring the cursor. */
export function countActivity(sql: SqlStorage, f: ActivityFilter): ActivityCountRow[] {
  const w = where(f, false);
  return sql.exec<ActivityCountRow>(
    `SELECT e.action, e.notice_class, COUNT(*) AS n FROM booking_events e JOIN bookings b ON b.booking_id = e.booking_id
      WHERE ${w.sql}
      GROUP BY e.action, e.notice_class`,
    ...w.args,
  ).toArray();
}
