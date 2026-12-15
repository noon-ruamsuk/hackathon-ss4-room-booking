// 30-minute slot claims: use + cleaning block (BR05–BR07, docs/domain-contract.md §2.4).
import { BOOKING_RULES, type BookingRules } from './config.ts';
import { minutes } from './time.ts';
import type { InstantMs, PlannedSlot, SlotClaim } from './types.ts';

export interface InstantRange {
  start: InstantMs;
  end: InstantMs; // exclusive
}

/** The range a booking blocks: [start, end + cleaning). */
export function blockRange(start: InstantMs, end: InstantMs, cfg: BookingRules = BOOKING_RULES): InstantRange {
  return { start, end: end + minutes(cfg.cleaningMinutes) };
}

/** Every slot in [start, end) as USE, then [end, end + cleaning) as CLEANING. 10:00–12:00 -> 5 slots. */
export function expandSlots(start: InstantMs, end: InstantMs, cfg: BookingRules = BOOKING_RULES): PlannedSlot[] {
  const step = minutes(cfg.slotMinutes);
  const slots: PlannedSlot[] = [];
  for (let t = start; t < end; t += step) slots.push({ slotStart: t, kind: 'USE' });
  const cleaningEnd = end + minutes(cfg.cleaningMinutes);
  for (let t = end; t < cleaningEnd; t += step) slots.push({ slotStart: t, kind: 'CLEANING' });
  return slots;
}

/** Half-open overlap. Used as the test oracle for findConflicts. */
export function rangesOverlap(a: InstantRange, b: InstantRange): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * Claims (already filtered to one room) that sit on any planned slot and belong to another booking.
 * Sorted by slotStart.
 */
export function findConflicts(
  planned: readonly PlannedSlot[],
  claims: readonly SlotClaim[],
  selfBookingId: number | null,
): SlotClaim[] {
  const wanted = new Set(planned.map((p) => p.slotStart));
  return claims
    .filter((c) => wanted.has(c.slotStart) && c.bookingId !== selfBookingId)
    .sort((a, b) => a.slotStart - b.slotStart);
}

export interface ClaimDiff {
  keep: SlotClaim[];
  retype: SlotClaim[]; // same slot, new kind (value = the new claim)
  release: SlotClaim[];
  add: SlotClaim[];
}

function byRoomThenSlot(a: SlotClaim, b: SlotClaim): number {
  return a.roomId < b.roomId ? -1 : a.roomId > b.roomId ? 1 : a.slotStart - b.slotStart;
}

/**
 * Plans the claim changes for a reschedule. Same room: computed from the intersection of both sets.
 * Different room: release everything, then add everything. Each list is sorted by (roomId, slotStart).
 * `bookingId` defaults to the id on the current claims.
 */
export function diffClaims(
  current: readonly SlotClaim[],
  nextRoomId: string,
  next: readonly PlannedSlot[],
  bookingId: number | undefined = current[0]?.bookingId,
): ClaimDiff {
  if (bookingId === undefined) throw new Error('diffClaims needs a bookingId when there are no current claims');
  const toClaim = (p: PlannedSlot): SlotClaim => ({ roomId: nextRoomId, bookingId, slotStart: p.slotStart, kind: p.kind });
  const sameRoom = current.every((c) => c.roomId === nextRoomId);
  if (!sameRoom) {
    return { keep: [], retype: [], release: [...current].sort(byRoomThenSlot), add: next.map(toClaim).sort(byRoomThenSlot) };
  }
  const nextBySlot = new Map(next.map((p) => [p.slotStart, p] as const));
  const currentSlots = new Set(current.map((c) => c.slotStart));
  const keep: SlotClaim[] = [];
  const retype: SlotClaim[] = [];
  const release: SlotClaim[] = [];
  for (const c of current) {
    const n = nextBySlot.get(c.slotStart);
    if (n === undefined) release.push(c);
    else if (n.kind === c.kind) keep.push(c);
    else retype.push({ ...c, kind: n.kind });
  }
  const add = next.filter((p) => !currentSlots.has(p.slotStart)).map(toClaim);
  return {
    keep: keep.sort(byRoomThenSlot),
    retype: retype.sort(byRoomThenSlot),
    release: release.sort(byRoomThenSlot),
    add: add.sort(byRoomThenSlot),
  };
}
