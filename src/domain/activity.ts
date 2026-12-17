// Activity log filter rules (feature: activity log). Pure: the caller passes `now`.
// The log lists booking_events across all bookings, filtered by the local date the action was recorded.
import { BOOKING_RULES, type BookingRules } from './config.ts';
import { fail, ok, type Result } from './errors.ts';
import { addDays, daysBetween, isValidLocalDate, toInstant, todayOf } from './time.ts';
import { EVENT_ACTIONS, type EventAction, type InstantMs, type LocalDate } from './types.ts';

export const ACTIVITY_RULES = {
  defaultDays: 30, // from = today - 29 days when no range is given
  maxDays: 366, // longest range a report may cover
  defaultLimit: 50,
  maxLimit: 200,
  queryMaxLength: 60,
  phoneMinDigits: 3, // shorter digit runs are treated as text only
  exportMaxRows: 10_000,
} as const;

/** "Who did it" filter: a staff id, or customers booking on the public web. */
export const ACTIVITY_ACTOR_WEB = 'CUSTOMER_WEB';

export interface ActivityFilter {
  from: LocalDate;
  to: LocalDate;
  /** [fromAt, toAt) in UTC: local midnight of `from` up to local midnight after `to`. */
  fromAt: InstantMs;
  toAt: InstantMs;
  actions: EventAction[]; // empty = all
  room: string | null;
  actor: string | null;
  q: string | null;
  qDigits: string | null; // set when q has enough digits to match a phone number
  limit: number;
  cursor: { recordedAt: string; eventId: number } | null;
}

export interface ActivityQueryInput {
  from?: unknown;
  to?: unknown;
  action?: unknown;
  room?: unknown;
  actor?: unknown;
  q?: unknown;
  limit?: unknown;
  cursor?: unknown;
}

const invalid = (field: string) => fail('INVALID_FIELD', { field });
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const CURSOR_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\|(\d{1,15})$/;

/** Validates the query of GET /api/staff/activity (and its CSV export). Unknown values are rejected, not ignored. */
export function parseActivityQuery(input: ActivityQueryInput, now: InstantMs, cfg: BookingRules = BOOKING_RULES): Result<ActivityFilter> {
  const today = todayOf(now, cfg);
  const toRaw = text(input.to);
  const fromRaw = text(input.from);
  if (toRaw !== null && !isValidLocalDate(toRaw)) return invalid('to');
  if (fromRaw !== null && !isValidLocalDate(fromRaw)) return invalid('from');
  const to = toRaw ?? today;
  const from = fromRaw ?? addDays(to, -(ACTIVITY_RULES.defaultDays - 1));
  if (daysBetween(from, to) < 0) return invalid('from');
  if (daysBetween(from, to) + 1 > ACTIVITY_RULES.maxDays) return fail('INVALID_FIELD', { field: 'from', maxDays: ACTIVITY_RULES.maxDays });

  const actions: EventAction[] = [];
  const actionRaw = text(input.action);
  if (actionRaw !== null) {
    for (const a of actionRaw.split(',')) {
      if (!(EVENT_ACTIONS as readonly string[]).includes(a)) return invalid('action');
      if (!actions.includes(a as EventAction)) actions.push(a as EventAction);
    }
  }

  const room = text(input.room);
  if (room !== null && !/^[A-Z]$/.test(room)) return invalid('room');
  const actor = text(input.actor);
  if (actor !== null && !/^[A-Za-z0-9_.-]{1,64}$/.test(actor)) return invalid('actor');

  const q = text(input.q);
  if (q !== null && q.length > ACTIVITY_RULES.queryMaxLength) return invalid('q');
  const digits = q?.replace(/\D/g, '') ?? '';

  const limitRaw = input.limit === undefined || input.limit === '' ? ACTIVITY_RULES.defaultLimit : Number(input.limit);
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > ACTIVITY_RULES.maxLimit) return invalid('limit');

  let cursor: ActivityFilter['cursor'] = null;
  const cursorRaw = text(input.cursor);
  if (cursorRaw !== null) {
    const m = CURSOR_RE.exec(cursorRaw);
    if (!m) return invalid('cursor');
    cursor = { recordedAt: m[1]!, eventId: Number(m[2]) };
  }

  return ok({
    from, to,
    fromAt: toInstant(from, '00:00', cfg),
    toAt: toInstant(addDays(to, 1), '00:00', cfg),
    actions, room, actor, q,
    qDigits: digits.length >= ACTIVITY_RULES.phoneMinDigits ? digits : null,
    limit: limitRaw,
    cursor,
  });
}

/** Opaque paging cursor: the last row's recorded time and event id (ties on time never skip or repeat rows). */
export function activityCursor(recordedAt: string, eventId: number): string {
  return `${recordedAt}|${eventId}`;
}
