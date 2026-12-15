import { describe, expect, it } from 'vitest';
import { buildScheduleSnapshot, closedByFor, scheduleCellTimes } from '../../src/domain/grid.ts';
import { claimsOf, makeBooking, ROOMS } from './helpers.ts';

const DATE = '2026-12-16';

describe('buildScheduleSnapshot (FR01, AT01, NFR06)', () => {
  const booked = makeBooking({ date: DATE, start: '10:00', end: '11:00', roomId: 'B', bookingId: 1 });
  const pending = makeBooking({ date: DATE, start: '19:00', end: '20:00', roomId: 'D', bookingId: 2, status: { approval: 'PENDING' } });
  const all = [booked, pending];
  const build = (audience: 'PUBLIC' | 'STAFF') =>
    buildScheduleSnapshot(DATE, [...ROOMS].reverse(), all.flatMap(claimsOf), new Map(all.map((b) => [b.bookingId, b])), null, audience);

  it('25 cells 08:00–20:00 for all 4 rooms in sortOrder', () => {
    const s = build('STAFF');
    expect(s.rooms.map((r) => r.roomId)).toEqual(['A', 'B', 'C', 'D']);
    expect(s.rooms.every((r) => r.cells.length === 25)).toBe(true);
    expect(scheduleCellTimes()).toHaveLength(25);
    expect(scheduleCellTimes().at(-1)).toBe('20:00');
  });

  it('staff: BOOKED / CLEANING / PENDING_APPROVAL with bookingId, incl. cleaning at 20:00 (H1)', () => {
    const s = build('STAFF');
    const b = Object.fromEntries(s.rooms[1]!.cells.filter((c) => c.state !== 'FREE').map((c) => [c.start, c]));
    expect(b).toEqual({
      '10:00': { start: '10:00', state: 'BOOKED', bookingId: 1 },
      '10:30': { start: '10:30', state: 'BOOKED', bookingId: 1 },
      '11:00': { start: '11:00', state: 'CLEANING', bookingId: 1 },
    });
    const d = s.rooms[3]!.cells.filter((c) => c.state !== 'FREE').map((c) => `${c.start} ${c.state}`);
    expect(d).toEqual(['19:00 PENDING_APPROVAL', '19:30 PENDING_APPROVAL', '20:00 CLEANING']);
  });

  it('public: no bookingId and PENDING shows as BOOKED', () => {
    const s = build('PUBLIC');
    const cells = s.rooms.flatMap((r) => r.cells);
    expect(cells.some((c) => 'bookingId' in c)).toBe(false);
    expect(cells.some((c) => c.state === 'PENDING_APPROVAL')).toBe(false);
    expect(s.rooms[3]!.cells.find((c) => c.start === '19:00')?.state).toBe('BOOKED');
  });

  it('closedByFor: Sunday beats special', () => {
    expect(closedByFor('2026-12-20', true)).toBe('SUNDAY');
    expect(closedByFor('2026-12-22', true)).toBe('SPECIAL');
    expect(closedByFor('2026-12-22', false)).toBeNull();
  });
});
