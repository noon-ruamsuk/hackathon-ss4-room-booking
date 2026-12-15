// buildScheduleSnapshot: one day grid for public and staff (docs/domain-contract.md §2.3, §2.4).
// Cells say only whether a slot is claimed. "Past" and "closed for this channel" depend on serverNow
// and are computed by getStartOptions, so a snapshot never goes stale as time passes.
import { BOOKING_RULES, type BookingRules } from './config.ts';
import { dayOfWeek, formatMinuteOfDay, minuteOfDayOf, toInstant } from './time.ts';
import type {
  Booking, CellState, ClosedBy, LocalDate, LocalTime, Room, ScheduleAudience, ScheduleCell, ScheduleSnapshot, SlotClaim,
} from './types.ts';

/** Cell start times: openTime … closeTime inclusive (08:00–20:00 = 25 cells; 20:00 can only hold cleaning, H1). */
export function scheduleCellTimes(cfg: BookingRules = BOOKING_RULES): LocalTime[] {
  const times: LocalTime[] = [];
  for (let m = minuteOfDayOf(cfg.openTime); m <= minuteOfDayOf(cfg.closeTime); m += cfg.slotMinutes) times.push(formatMinuteOfDay(m));
  return times;
}

/** 'SUNDAY' when the weekday is not open, 'SPECIAL' when the date is in closed_dates, else null. */
export function closedByFor(date: LocalDate, isSpecialClosed: boolean, cfg: BookingRules = BOOKING_RULES): ClosedBy {
  if (!(cfg.openDaysOfWeek as readonly number[]).includes(dayOfWeek(date))) return 'SUNDAY';
  return isSpecialClosed ? 'SPECIAL' : null;
}

export function buildScheduleSnapshot(
  date: LocalDate,
  rooms: readonly Room[],
  claims: readonly SlotClaim[],
  bookingsById: ReadonlyMap<number, Pick<Booking, 'status'>>,
  closedBy: ClosedBy,
  audience: ScheduleAudience,
  cfg: BookingRules = BOOKING_RULES,
): ScheduleSnapshot {
  const times = scheduleCellTimes(cfg);
  const claimAt = new Map<string, SlotClaim>();
  for (const c of claims) claimAt.set(`${c.roomId}@${c.slotStart}`, c);

  const sortedRooms = [...rooms].sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    date,
    closedBy,
    rooms: sortedRooms.map((room) => ({
      roomId: room.roomId,
      displayName: room.displayName,
      capacity: room.capacity,
      cells: times.map((start): ScheduleCell => {
        const claim = claimAt.get(`${room.roomId}@${toInstant(date, start, cfg)}`);
        if (!claim) return { start, state: 'FREE' };
        let state: CellState;
        if (claim.kind === 'CLEANING') state = 'CLEANING';
        else if (audience === 'STAFF' && bookingsById.get(claim.bookingId)?.status.approval === 'PENDING') state = 'PENDING_APPROVAL';
        else state = 'BOOKED'; // public sees PENDING as BOOKED (NFR06)
        return audience === 'STAFF' ? { start, state, bookingId: claim.bookingId } : { start, state };
      }),
    })),
  };
}
