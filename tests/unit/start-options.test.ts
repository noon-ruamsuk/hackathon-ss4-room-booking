import { describe, expect, it } from 'vitest';
import { validateBookingRequest } from '../../src/domain/booking-rules.ts';
import { getEndOptions, getStartOptions } from '../../src/domain/start-options.ts';
import { formatMinuteOfDay, minuteOfDayOf, toIso } from '../../src/domain/time.ts';
import type { Channel } from '../../src/domain/types.ts';
import { at, draft, makeBooking, snapshotFor, TODAY, vctx } from './helpers.ts';

const TOMORROW = '2026-12-16';
const unavailable = (opts: { start?: string; end?: string; available: boolean; reason: unknown }[]) =>
  Object.fromEntries(opts.filter((o) => !o.available).map((o) => [o.start ?? o.end, o.reason]));

describe('getStartOptions / getEndOptions shape', () => {
  const empty = snapshotFor(TOMORROW, []);
  const now = toIso(at(TODAY, '09:00'));

  it('24 starts 08:00–19:30; 19:30 is OUTSIDE_HOURS (V-HR5)', () => {
    const opts = getStartOptions(empty, 'A', TOMORROW, now, 'WEB');
    expect(opts).toHaveLength(24);
    expect(opts[0]?.start).toBe('08:00');
    expect(opts.at(-1)).toEqual({ start: '19:30', available: false, reason: 'OUTSIDE_HOURS' });
    expect(opts.filter((o) => o.available).map((o) => o.start)).toHaveLength(23);
  });

  it('ends run start+30 … 20:00 with duration reasons', () => {
    const ends = getEndOptions(empty, 'A', TOMORROW, '15:00', now, 'WEB');
    expect(ends.map((e) => e.end)).toEqual(['15:30', '16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00']);
    expect(unavailable(ends)).toEqual({ '15:30': 'DURATION_TOO_SHORT', '19:30': 'DURATION_TOO_LONG', '20:00': 'DURATION_TOO_LONG' });
    expect(getEndOptions(empty, 'A', TOMORROW, '19:30', now, 'WEB')).toEqual([{ end: '20:00', available: false, reason: 'DURATION_TOO_SHORT' }]);
  });

  it('a closed day gives every start the same reason (V-CL1)', () => {
    const sunday = snapshotFor('2026-12-20', []);
    expect(new Set(getStartOptions(sunday, 'A', '2026-12-20', now, 'WEB').map((o) => o.reason))).toEqual(new Set(['CLOSED_SUNDAY']));
    const special = snapshotFor('2026-12-22', [], 'PUBLIC', 'SPECIAL');
    expect(new Set(getStartOptions(special, 'A', '2026-12-22', now, 'STAFF').map((o) => o.reason))).toEqual(new Set(['CLOSED_DATE']));
    const far = snapshotFor('2027-01-15', []);
    expect(new Set(getStartOptions(far, 'A', '2027-01-15', now, 'WEB').map((o) => o.reason))).toEqual(new Set(['BEYOND_BOOKING_WINDOW']));
    expect(getStartOptions(far, 'A', '2027-01-15', now, 'STAFF').every((o) => o.start === '19:30' || o.available)).toBe(true);
  });

  it('today at 13:01 on the web: past slots, then lead time (V-LT4)', () => {
    const today = snapshotFor(TODAY, []);
    const opts = getStartOptions(today, 'A', TODAY, toIso(at(TODAY, '13:01')), 'WEB');
    const byStart = Object.fromEntries(opts.map((o) => [o.start, o.reason]));
    expect(byStart['12:30']).toBe('PAST_TIME');
    expect(byStart['13:00']).toBe('LEAD_TIME_TOO_SHORT');
    expect(byStart['14:00']).toBe('LEAD_TIME_TOO_SHORT');
    expect(byStart['14:30']).toBeNull();
    // staff at 11:40 may start 11:30 (H14)
    const staff = Object.fromEntries(getStartOptions(today, 'A', TODAY, toIso(at(TODAY, '11:40')), 'STAFF').map((o) => [o.start, o.reason]));
    expect(staff['11:00']).toBe('PAST_TIME');
    expect(staff['11:30']).toBeNull();
  });

  it('the start right before a booking shows SLOT_CONFLICT, and its end list stops before the cleaning (V-CF5)', () => {
    const b = makeBooking({ date: TOMORROW, start: '13:00', end: '14:00', roomId: 'A' });
    const snap = snapshotFor(TOMORROW, [b], 'PUBLIC');
    const starts = Object.fromEntries(getStartOptions(snap, 'A', TOMORROW, now, 'WEB').map((o) => [o.start, o.reason]));
    expect(starts['11:30']).toBeNull();
    expect(starts['12:00']).toBe('SLOT_CONFLICT');
    expect(starts['13:00']).toBe('SLOT_CONFLICT');
    expect(starts['14:00']).toBe('SLOT_CONFLICT'); // cleaning slot
    expect(starts['14:30']).toBeNull();
    const ends = getEndOptions(snap, 'A', TOMORROW, '11:00', now, 'WEB').filter((e) => e.available).map((e) => e.end);
    expect(ends).toEqual(['12:00', '12:30']);
  });

  it('reschedule ignores the booking itself on a staff snapshot', () => {
    const b = makeBooking({ date: TOMORROW, start: '13:00', end: '14:00', roomId: 'A', bookingId: 42 });
    const snap = snapshotFor(TOMORROW, [b], 'STAFF');
    const starts = Object.fromEntries(getStartOptions(snap, 'A', TOMORROW, now, 'STAFF', { ignoreBookingId: 42 }).map((o) => [o.start, o.reason]));
    expect(starts['13:00']).toBeNull();
    expect(starts['13:30']).toBeNull();
  });
});

describe('contract: option reasons equal validateBookingRequest codes (§2.4)', () => {
  const bookings = [
    makeBooking({ date: TODAY, start: '10:00', end: '12:00', roomId: 'A', bookingId: 1 }),
    makeBooking({ date: TODAY, start: '15:00', end: '16:00', roomId: 'A', bookingId: 2, status: { approval: 'PENDING' } }),
    makeBooking({ date: TOMORROW, start: '08:00', end: '09:00', roomId: 'A', bookingId: 3 }),
    makeBooking({ date: TOMORROW, start: '18:00', end: '20:00', roomId: 'A', bookingId: 4 }),
  ];
  const special = '2026-12-22';
  const dates = ['2026-12-14', TODAY, TOMORROW, '2026-12-20', special, '2027-01-14', '2027-01-15'];
  const nows = [at(TODAY, '09:00'), at(TODAY, '13:01'), at(TODAY, '19:45')];
  const channels: Channel[] = ['WEB', 'STAFF'];

  it('for every date × start × end × now × channel', () => {
    let pairs = 0;
    for (const date of dates) {
      const snapshot = snapshotFor(date, bookings.filter((b) => b.localDate === date), 'STAFF', date === special ? 'SPECIAL' : null);
      const isClosedDate = (d: string) => d === special;
      for (const nowMs of nows) {
        for (const channel of channels) {
          const serverNow = toIso(nowMs);
          const ctx = vctx({ now: nowMs, channel, isClosedDate, conflicts: { kind: 'snapshot', schedule: snapshot } });
          const codeFor = (start: string, end: string) => {
            const r = validateBookingRequest(draft({ date, start, end }), ctx);
            return r.ok ? null : r.error.code;
          };
          for (const s of getStartOptions(snapshot, 'A', date, serverNow, channel)) {
            const ends = getEndOptions(snapshot, 'A', date, s.start, serverNow, channel);
            for (const e of ends) {
              expect(e.reason, `${date} ${s.start}-${e.end} ${channel} ${serverNow}`).toBe(codeFor(s.start, e.end));
              pairs++;
            }
            if (s.available) {
              expect(ends.some((e) => e.available)).toBe(true);
            } else {
              const shortest = formatMinuteOfDay(minuteOfDayOf(s.start) + 60);
              expect(s.reason, `${date} start ${s.start} ${channel} ${serverNow}`).toBe(codeFor(s.start, shortest));
            }
          }
        }
      }
    }
    expect(pairs).toBe(dates.length * nows.length * channels.length * 300);
  });
});
