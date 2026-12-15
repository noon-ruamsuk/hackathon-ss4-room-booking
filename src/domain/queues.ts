// Staff work queues and business-minute counting (docs/domain-contract.md §2.4 queues.ts; H3, H7, H16, H19, H21).
import { BOOKING_RULES, type BookingRules } from './config.ts';
import { checkRelease } from './transitions.ts';
import { addDays, dayOfWeek, localDateOf, minutes, todayOf, toInstant } from './time.ts';
import type { Booking, InstantMs, IsClosedDate } from './types.ts';

/**
 * Call queue (FR08), all must hold:
 * ACTIVE, approval NOT_REQUIRED/APPROVED (H19: PENDING never), UNCONFIRMED, NOT_ARRIVED (H16: checked-in leaves),
 * localDate <= today and startsAt - now <= 60 min (H3: stays until staff act).
 */
export function isInCallQueue(b: Booking, now: InstantMs, cfg: BookingRules = BOOKING_RULES): boolean {
  const s = b.status;
  return (
    s.lifecycle === 'ACTIVE' &&
    (s.approval === 'NOT_REQUIRED' || s.approval === 'APPROVED') &&
    s.confirmation === 'UNCONFIRMED' &&
    s.arrival === 'NOT_ARRIVED' &&
    b.localDate <= todayOf(now, cfg) &&
    b.startsAt - now <= minutes(cfg.callQueueLeadMinutes)
  );
}

/** Per-entry flag shown in the call queue: may staff release this no-show now? */
export function isReleasable(b: Booking, now: InstantMs, cfg: BookingRules = BOOKING_RULES): boolean {
  return checkRelease(b, now, undefined, cfg).ok;
}

/** Approval queue (FR11): ACTIVE + PENDING, any date. */
export function isInApprovalQueue(b: Booking): boolean {
  return b.status.lifecycle === 'ACTIVE' && b.status.approval === 'PENDING';
}

/**
 * H21: minutes of [from, to) that fall inside opening hours (08:00–20:00) on open days,
 * skipping non-open weekdays and special closed dates. Whole minutes, rounded down.
 */
export function businessMinutesBetween(from: InstantMs, to: InstantMs, isClosedDate: IsClosedDate, cfg: BookingRules = BOOKING_RULES): number {
  if (!(to > from)) return 0;
  let totalMs = 0;
  const lastDay = localDateOf(to, cfg);
  for (let day = localDateOf(from, cfg); day <= lastDay; day = addDays(day, 1)) {
    if (!(cfg.openDaysOfWeek as readonly number[]).includes(dayOfWeek(day))) continue;
    if (isClosedDate(day)) continue;
    const open = toInstant(day, cfg.openTime, cfg);
    const close = toInstant(day, cfg.closeTime, cfg);
    const overlap = Math.min(to, close) - Math.max(from, open);
    if (overlap > 0) totalMs += overlap;
  }
  return Math.floor(totalMs / minutes(1));
}

/** H7 + H21: overdue when business minutes since creation >= 120 (exactly 120 counts, traceability H7). */
export function isApprovalOverdue(b: Booking, now: InstantMs, isClosedDate: IsClosedDate, cfg: BookingRules = BOOKING_RULES): boolean {
  return isInApprovalQueue(b) && businessMinutesBetween(b.createdAt, now, isClosedDate, cfg) >= cfg.approvalOverdueBusinessMinutes;
}

/** Turns a list of closed dates into the predicate the rules use. */
export function closedDatePredicate(dates: Iterable<string>): IsClosedDate {
  const set = new Set(dates);
  return (d) => set.has(d);
}
