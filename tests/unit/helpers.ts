// Shared fixtures for domain unit tests. Reference "today": Tuesday 15 Dec 2026, Asia/Bangkok.
import { BOOKING_RULES } from '../../src/domain/config.ts';
import type { ValidationContext } from '../../src/domain/booking-rules.ts';
import { buildScheduleSnapshot } from '../../src/domain/grid.ts';
import { expandSlots } from '../../src/domain/slots.ts';
import { localDateOf, toInstant } from '../../src/domain/time.ts';
import type { Booking, BookingStatus, Room, ScheduleAudience, ScheduleSnapshot, SlotClaim } from '../../src/domain/types.ts';

export const cfg = BOOKING_RULES;
export const TODAY = '2026-12-15'; // Tuesday

/** Local Bangkok date + time -> epoch ms. */
export const at = (date: string, time: string): number => toInstant(date, time, cfg);

export const ROOMS: Room[] = [
  { roomId: 'A', displayName: 'ห้อง A', capacity: 4, sortOrder: 1 },
  { roomId: 'B', displayName: 'ห้อง B', capacity: 6, sortOrder: 2 },
  { roomId: 'C', displayName: 'ห้อง C', capacity: 8, sortOrder: 3 },
  { roomId: 'D', displayName: 'ห้อง D', capacity: 12, sortOrder: 4 },
];

export const ACTIVE_STATUS: BookingStatus = { lifecycle: 'ACTIVE', approval: 'NOT_REQUIRED', confirmation: 'UNCONFIRMED', arrival: 'NOT_ARRIVED' };

let nextId = 100;
export function makeBooking(opts: {
  date?: string; start?: string; end?: string; roomId?: string; status?: Partial<BookingStatus>;
  bookingId?: number; createdAt?: number; version?: number;
} = {}): Booking {
  const date = opts.date ?? TODAY;
  const startsAt = at(date, opts.start ?? '14:00');
  const endsAt = at(date, opts.end ?? '15:00');
  return {
    bookingId: opts.bookingId ?? nextId++,
    publicRef: 'ABCDEFGH23',
    roomId: opts.roomId ?? 'A',
    startsAt,
    endsAt,
    localDate: localDateOf(startsAt, cfg),
    customerName: 'สมชาย ใจดี',
    phone: '0812345678',
    lineContact: null,
    notes: null,
    partySize: 3,
    source: 'WEB',
    status: { ...ACTIVE_STATUS, ...opts.status },
    version: opts.version ?? 1,
    createdAt: opts.createdAt ?? at(TODAY, '08:00'),
    updatedAt: opts.createdAt ?? at(TODAY, '08:00'),
    createdBy: null,
  };
}

export function claimsOf(b: Booking): SlotClaim[] {
  return expandSlots(b.startsAt, b.endsAt, cfg).map((s) => ({ ...s, roomId: b.roomId, bookingId: b.bookingId }));
}

/** A valid draft: Wed 16 Dec 10:00–11:00 room A. */
export function draft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    roomId: 'A', date: '2026-12-16', start: '10:00', end: '11:00',
    customerName: 'สมชาย ใจดี', phone: '081-234-5678', partySize: 3, ...overrides,
  };
}

export function vctx(over: Partial<ValidationContext> = {}): ValidationContext {
  return {
    now: at(TODAY, '09:00'),
    channel: 'WEB',
    rooms: ROOMS,
    isClosedDate: () => false,
    conflicts: { kind: 'none' },
    cfg,
    ...over,
  };
}

/** Claims-based conflict source from a list of bookings (only ACTIVE ones hold claims). */
export function claimsSource(bookings: readonly Booking[]): ValidationContext['conflicts'] {
  const claims = bookings.filter((b) => b.status.lifecycle === 'ACTIVE').flatMap(claimsOf);
  return { kind: 'claims', claimsOf: (roomId) => claims.filter((c) => c.roomId === roomId) };
}

export function snapshotFor(date: string, bookings: readonly Booking[], audience: ScheduleAudience = 'STAFF', closed: 'SPECIAL' | null = null): ScheduleSnapshot {
  const active = bookings.filter((b) => b.status.lifecycle === 'ACTIVE');
  return buildScheduleSnapshot(date, ROOMS, active.flatMap(claimsOf), new Map(active.map((b) => [b.bookingId, b])), closed, audience, cfg);
}
