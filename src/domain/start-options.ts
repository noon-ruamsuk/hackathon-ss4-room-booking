// getStartOptions / getEndOptions for the UI (docs/domain-contract.md §2.4, docs/ux-flows.md §2.0).
// They run the same rule arrays as validateBookingRequest, so for every (date, start, end, now, channel)
// the reason shown equals the code the server returns when the snapshot matches the DB.
import { BOOKING_RULES, type BookingRules } from './config.ts';
import type { ReasonCode } from './reason-codes.ts';
import { firstDayReason, firstRangeReason, firstStartReason, type RuleContext } from './rule-checks.ts';
import { formatMinuteOfDay, fromIso, minuteOfDayOf } from './time.ts';
import type { Channel, IsoInstant, LocalDate, LocalTime, ScheduleSnapshot } from './types.ts';

export interface StartOption {
  start: LocalTime;
  available: boolean;
  reason: ReasonCode | null;
}
export interface EndOption {
  end: LocalTime;
  available: boolean;
  reason: ReasonCode | null;
}
export interface OptionsConfig {
  /** Reschedule: ignore the booking's own claims (needs a STAFF snapshot, which carries bookingId). */
  ignoreBookingId?: number;
  cfg?: BookingRules;
}

function contextFor(
  schedule: ScheduleSnapshot, roomId: string, date: LocalDate, serverNow: IsoInstant, channel: Channel, options?: OptionsConfig,
): RuleContext {
  const ctx: RuleContext = {
    now: fromIso(serverNow),
    channel,
    // The snapshot is the UI's only source of special closed dates.
    isClosedDate: (d) => d === schedule.date && schedule.closedBy === 'SPECIAL',
    roomId,
    conflicts: { kind: 'snapshot', schedule },
    cfg: options?.cfg ?? BOOKING_RULES,
  };
  return options?.ignoreBookingId === undefined ? ctx : { ...ctx, ignoreBookingId: options.ignoreBookingId };
}

const startOption = (start: LocalTime, reason: ReasonCode | null): StartOption => ({ start, available: reason === null, reason });
const endOption = (end: LocalTime, reason: ReasonCode | null): EndOption => ({ end, available: reason === null, reason });

function endTimes(start: LocalTime, cfg: BookingRules): LocalTime[] {
  const out: LocalTime[] = [];
  const close = minuteOfDayOf(cfg.closeTime);
  for (let m = minuteOfDayOf(start) + cfg.slotMinutes; m <= close; m += cfg.slotMinutes) out.push(formatMinuteOfDay(m));
  return out;
}

/**
 * Every end from start+30 to closeTime. Each reason is the first failure of DAY -> START -> RANGE checks,
 * i.e. exactly what validateBookingRequest returns for (start, end) when the other fields are valid.
 */
export function getEndOptions(
  schedule: ScheduleSnapshot, roomId: string, date: LocalDate, start: LocalTime, serverNow: IsoInstant, channel: Channel,
  options?: OptionsConfig,
): EndOption[] {
  const ctx = contextFor(schedule, roomId, date, serverNow, channel, options);
  const early = firstDayReason(date, ctx) ?? firstStartReason(date, start, ctx);
  return endTimes(start, ctx.cfg).map((end) => endOption(end, early ?? firstRangeReason(date, start, end, ctx)));
}

/**
 * Every start from openTime to closeTime - 30 (24 options).
 * 1. A failing DAY check gives every start the same reason. 2. Otherwise START checks.
 * 3. A start is available when at least one end is available.
 * 4. Otherwise its reason is the RANGE reason of the shortest long-enough end (start + minDuration),
 *    e.g. 19:30 -> OUTSIDE_HOURS, a start right before another booking -> SLOT_CONFLICT.
 */
export function getStartOptions(
  schedule: ScheduleSnapshot, roomId: string, date: LocalDate, serverNow: IsoInstant, channel: Channel,
  options?: OptionsConfig,
): StartOption[] {
  const ctx = contextFor(schedule, roomId, date, serverNow, channel, options);
  const cfg = ctx.cfg;
  const starts: LocalTime[] = [];
  for (let m = minuteOfDayOf(cfg.openTime); m < minuteOfDayOf(cfg.closeTime); m += cfg.slotMinutes) starts.push(formatMinuteOfDay(m));

  const dayReason = firstDayReason(date, ctx);
  if (dayReason) return starts.map((s) => startOption(s, dayReason));

  return starts.map((start) => {
    const startReason = firstStartReason(date, start, ctx);
    if (startReason) return startOption(start, startReason);
    const anyEnd = endTimes(start, cfg).some((end) => firstRangeReason(date, start, end, ctx) === null);
    if (anyEnd) return startOption(start, null);
    const shortestEnd = formatMinuteOfDay(minuteOfDayOf(start) + cfg.minDurationMinutes);
    return startOption(start, firstRangeReason(date, start, shortestEnd, ctx) ?? 'OUTSIDE_HOURS');
  });
}
