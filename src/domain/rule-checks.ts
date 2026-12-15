// One rule per function; the arrays below are the ONLY source of check order
// (docs/domain-contract.md §2.4). validateBookingRequest, planReschedule and getStartOptions/getEndOptions
// all run these arrays, so the reason shown in the UI equals the error the server returns.
//
// Inputs are assumed well-formed (normalizeDraft has run): date is a real 'YYYY-MM-DD',
// times are 'HH:MM' or 'HH:MM:SS'.
import type { BookingRules } from './config.ts';
import type { ReasonCode } from './reason-codes.ts';
import { expandSlots, findConflicts } from './slots.ts';
import { dayOfWeek, daysBetween, localTimeOf, minutes, parseLocalTime, slotFloor, todayOf, toInstant } from './time.ts';
import type { Channel, InstantMs, IsClosedDate, LocalDate, ScheduleSnapshot, SlotClaim } from './types.ts';

/** Where checkConflict looks for existing claims. */
export type ConflictSource =
  /** Server: skip here; the service checks the DB under the DO's single-writer lock. */
  | { kind: 'none' }
  /** Claims already loaded for a room (tests, services). */
  | { kind: 'claims'; claimsOf: (roomId: string) => readonly SlotClaim[] }
  /** UI: the schedule snapshot from the API. Staff snapshots carry bookingId so ignoreBookingId works. */
  | { kind: 'snapshot'; schedule: ScheduleSnapshot };

export interface RuleContext {
  now: InstantMs;
  channel: Channel;
  isClosedDate: IsClosedDate;
  roomId: string;
  conflicts: ConflictSource;
  /** Reschedule: do not count the booking's own claims. */
  ignoreBookingId?: number;
  cfg: BookingRules;
}

export type DayCheck = (date: LocalDate, ctx: RuleContext) => ReasonCode | null;
export type StartCheck = (date: LocalDate, start: string, ctx: RuleContext) => ReasonCode | null;
export type RangeCheck = (date: LocalDate, start: string, end: string, ctx: RuleContext) => ReasonCode | null;

export function maxAdvanceDays(channel: Channel, cfg: BookingRules): number {
  return channel === 'WEB' ? cfg.webMaxAdvanceDays : cfg.staffMaxAdvanceDays;
}

// 1. CLOSED_SUNDAY / CLOSED_DATE (BR02, BR03)
export const checkClosed: DayCheck = (date, ctx) => {
  if (!(ctx.cfg.openDaysOfWeek as readonly number[]).includes(dayOfWeek(date))) return 'CLOSED_SUNDAY';
  if (ctx.isClosedDate(date)) return 'CLOSED_DATE';
  return null;
};

// 2. PAST_TIME for a date before today (H14)
export const checkPastDate: DayCheck = (date, ctx) => (date < todayOf(ctx.now, ctx.cfg) ? 'PAST_TIME' : null);

// 3. BEYOND_BOOKING_WINDOW: > 30 days (WEB) or > 365 days (STAFF), calendar days (H13, H20)
export const checkBookingWindow: DayCheck = (date, ctx) =>
  daysBetween(todayOf(ctx.now, ctx.cfg), date) > maxAdvanceDays(ctx.channel, ctx.cfg) ? 'BEYOND_BOOKING_WINDOW' : null;

function slotMinuteReason(time: string, cfg: BookingRules): ReasonCode | null {
  const t = parseLocalTime(time);
  if (!t) return 'INVALID_SLOT_MINUTE';
  return t.second !== 0 || t.minute % cfg.slotMinutes !== 0 ? 'INVALID_SLOT_MINUTE' : null;
}

// 4. INVALID_SLOT_MINUTE on start (BR05)
export const checkStartSlotMinute: StartCheck = (_date, start, ctx) => slotMinuteReason(start, ctx.cfg);

// 5. PAST_TIME: start before the current 30-minute slot, every channel (H14: at 11:40, 11:30 is allowed)
export const checkStartPast: StartCheck = (date, start, ctx) =>
  toInstant(date, start, ctx.cfg) < slotFloor(ctx.now, ctx.cfg) ? 'PAST_TIME' : null;

// 6. LEAD_TIME_TOO_SHORT: WEB only, start - now < 60 min (H2)
export const checkLeadTime: StartCheck = (date, start, ctx) =>
  ctx.channel === 'WEB' && toInstant(date, start, ctx.cfg) - ctx.now < minutes(ctx.cfg.webMinLeadMinutes)
    ? 'LEAD_TIME_TOO_SHORT'
    : null;

// 7. INVALID_SLOT_MINUTE on end (BR05)
export const checkEndSlotMinute: RangeCheck = (_date, _start, end, ctx) => slotMinuteReason(end, ctx.cfg);

// 8. DURATION_TOO_SHORT (< 60, including end <= start) / DURATION_TOO_LONG (> 240) (BR04)
export const checkDuration: RangeCheck = (date, start, end, ctx) => {
  const durationMinutes = (toInstant(date, end, ctx.cfg) - toInstant(date, start, ctx.cfg)) / minutes(1);
  if (durationMinutes < ctx.cfg.minDurationMinutes) return 'DURATION_TOO_SHORT';
  if (durationMinutes > ctx.cfg.maxDurationMinutes) return 'DURATION_TOO_LONG';
  return null;
};

// 9. OUTSIDE_HOURS: start < 08:00 or end > 20:00. Cleaning may run past close (H1).
export const checkHours: RangeCheck = (date, start, end, ctx) => {
  const startsAt = toInstant(date, start, ctx.cfg);
  const endsAt = toInstant(date, end, ctx.cfg);
  if (startsAt < toInstant(date, ctx.cfg.openTime, ctx.cfg)) return 'OUTSIDE_HOURS';
  const close = toInstant(date, ctx.cfg.closeTime, ctx.cfg);
  const blockEnd = ctx.cfg.cleaningMayExtendPastClose ? endsAt : endsAt + minutes(ctx.cfg.cleaningMinutes);
  return blockEnd > close ? 'OUTSIDE_HOURS' : null;
};

// 10. SLOT_CONFLICT: another booking's claim inside [start, end + cleaning) (BR06, BR07)
export const checkConflict: RangeCheck = (date, start, end, ctx) => {
  const planned = expandSlots(toInstant(date, start, ctx.cfg), toInstant(date, end, ctx.cfg), ctx.cfg);
  const source = ctx.conflicts;
  if (source.kind === 'none') return null;
  if (source.kind === 'claims') {
    return findConflicts(planned, source.claimsOf(ctx.roomId), ctx.ignoreBookingId ?? null).length > 0 ? 'SLOT_CONFLICT' : null;
  }
  if (source.schedule.date !== date) return null; // a snapshot of another day says nothing about this one
  const room = source.schedule.rooms.find((r) => r.roomId === ctx.roomId);
  if (!room) return null;
  const cells = new Map(room.cells.map((c) => [c.start, c] as const));
  const clash = planned.some((p) => {
    const cell = cells.get(localTimeOf(p.slotStart, ctx.cfg));
    if (!cell || cell.state === 'FREE') return false;
    return !(ctx.ignoreBookingId !== undefined && cell.bookingId === ctx.ignoreBookingId);
  });
  return clash ? 'SLOT_CONFLICT' : null;
};

export const DAY_CHECKS = [checkClosed, checkPastDate, checkBookingWindow] as const satisfies readonly DayCheck[];
export const START_CHECKS = [checkStartSlotMinute, checkStartPast, checkLeadTime] as const satisfies readonly StartCheck[];
export const RANGE_CHECKS = [checkEndSlotMinute, checkDuration, checkHours, checkConflict] as const satisfies readonly RangeCheck[];

export function firstDayReason(date: LocalDate, ctx: RuleContext): ReasonCode | null {
  for (const check of DAY_CHECKS) {
    const reason = check(date, ctx);
    if (reason) return reason;
  }
  return null;
}

export function firstStartReason(date: LocalDate, start: string, ctx: RuleContext): ReasonCode | null {
  for (const check of START_CHECKS) {
    const reason = check(date, start, ctx);
    if (reason) return reason;
  }
  return null;
}

export function firstRangeReason(date: LocalDate, start: string, end: string, ctx: RuleContext): ReasonCode | null {
  for (const check of RANGE_CHECKS) {
    const reason = check(date, start, end, ctx);
    if (reason) return reason;
  }
  return null;
}

/** DAY -> START -> RANGE checks, stopping at the first failure. The single entry point for slot rules. */
export function firstSlotReason(date: LocalDate, start: string, end: string, ctx: RuleContext): ReasonCode | null {
  return firstDayReason(date, ctx) ?? firstStartReason(date, start, ctx) ?? firstRangeReason(date, start, end, ctx);
}
