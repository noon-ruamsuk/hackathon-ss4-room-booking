// Special closed dates (H8, H20). Owner only. Setting a date never cancels bookings by itself (H8).
import type { ClosedDateView, StaffBookingView } from '../contracts/api-types.ts';
import { BOOKING_RULES } from '../domain/config.ts';
import { DomainException } from '../domain/errors.ts';
import { dayOfWeek, isValidLocalDate, todayOf } from '../domain/time.ts';
import type { InstantMs, LocalDate } from '../domain/types.ts';
import { deleteClosedDate, getClosedDate, insertClosedDate } from '../data/repos/closed-dates.ts';
import { inWriteTransaction } from '../data/transaction.ts';
import type { StaffActor } from './bookings.ts';
import type { ServiceDeps } from './deps.ts';
import { recordClosedDateEvent } from './events.ts';
import { affectedBookings, closedDateViewOf } from './queries.ts';

const REASON_MAX = 100;

function requireOwner(actor: StaffActor): void {
  if (actor.role !== 'OWNER') throw new DomainException({ code: 'FORBIDDEN' });
}

function dateOf(raw: unknown): LocalDate {
  if (raw === undefined || raw === null || raw === '') throw new DomainException({ code: 'REQUIRED_FIELD', fieldErrors: { date: 'REQUIRED_FIELD' } });
  if (!isValidLocalDate(raw)) throw new DomainException({ code: 'INVALID_FIELD', fieldErrors: { date: 'INVALID_FIELD' } });
  return raw;
}

/** The closed-date reason has no FieldName in the domain list, so its error names the field in details. */
function reasonOf(raw: unknown): string {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    throw new DomainException({ code: 'REQUIRED_FIELD', details: { field: 'reason' } });
  }
  if (typeof raw !== 'string' || raw.trim().length > REASON_MAX) throw new DomainException({ code: 'INVALID_FIELD', details: { field: 'reason', maxLength: REASON_MAX } });
  return raw.trim();
}

export function setClosedDate(
  deps: ServiceDeps,
  actor: StaffActor,
  body: unknown,
  now: InstantMs,
): { closedDate: ClosedDateView; affectedBookings: StaffBookingView[] } {
  requireOwner(actor);
  const raw = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const date = dateOf(raw['date']);
  const reason = reasonOf(raw['reason']);
  return inWriteTransaction(deps.storage, (sql) => {
    if (date < todayOf(now)) throw new DomainException({ code: 'PAST_TIME' });
    if (!(BOOKING_RULES.openDaysOfWeek as readonly number[]).includes(dayOfWeek(date))) throw new DomainException({ code: 'CLOSED_SUNDAY' });
    if (getClosedDate(sql, date)) throw new DomainException({ code: 'INVALID_STATE' });
    insertClosedDate(sql, date, reason, actor.staffId, now);
    const affected = affectedBookings(sql, date); // IT05: read inside the same transaction
    recordClosedDateEvent(sql, deps.events, { date, action: 'CLOSED', reason, actorStaffId: actor.staffId, affectedCount: affected.length, now });
    deps.faults.hit('beforeCommit');
    return { closedDate: closedDateViewOf(sql, date) as ClosedDateView, affectedBookings: affected };
  });
}

export function reopenClosedDate(deps: ServiceDeps, actor: StaffActor, rawDate: unknown, now: InstantMs): LocalDate {
  requireOwner(actor);
  const date = dateOf(rawDate);
  return inWriteTransaction(deps.storage, (sql) => {
    if (!getClosedDate(sql, date)) throw new DomainException({ code: 'NOT_FOUND' });
    if (date < todayOf(now)) throw new DomainException({ code: 'PAST_TIME' }); // today is allowed (Lead decision)
    deleteClosedDate(sql, date);
    recordClosedDateEvent(sql, deps.events, { date, action: 'REOPENED', reason: null, actorStaffId: actor.staffId, affectedCount: 0, now });
    return date;
  });
}
