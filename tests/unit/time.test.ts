import { describe, expect, it } from 'vitest';
import {
  addDays, dayOfWeek, daysBetween, fromIso, isValidLocalDate, isValidLocalTime, localDateOf, localTimeOf,
  parseLocalTime, slotFloor, toInstant, toIso, todayOf,
} from '../../src/domain/time.ts';

describe('time', () => {
  it('converts Bangkok local time to UTC (+07:00, no DST)', () => {
    expect(toIso(toInstant('2026-12-16', '09:00'))).toBe('2026-12-16T02:00:00Z');
    expect(toIso(toInstant('2026-12-16', '06:30'))).toBe('2026-12-15T23:30:00Z');
  });

  it('round-trips local date and time', () => {
    const t = toInstant('2027-01-14', '19:30');
    expect(localDateOf(t)).toBe('2027-01-14');
    expect(localTimeOf(t)).toBe('19:30');
  });

  it('todayOf uses Bangkok midnight, not UTC midnight', () => {
    expect(todayOf(fromIso('2026-12-15T16:59:59Z'))).toBe('2026-12-15'); // 23:59:59 local
    expect(todayOf(fromIso('2026-12-15T17:00:00Z'))).toBe('2026-12-16'); // 00:00 local
  });

  it('dayOfWeek: 0 = Sunday', () => {
    expect(dayOfWeek('2026-12-15')).toBe(2); // Tue
    expect(dayOfWeek('2026-12-20')).toBe(0); // Sun
    expect(dayOfWeek('2026-12-19')).toBe(6); // Sat
  });

  it('daysBetween counts calendar days (H13)', () => {
    expect(daysBetween('2026-12-15', '2027-01-14')).toBe(30);
    expect(daysBetween('2026-12-15', '2027-01-15')).toBe(31);
    expect(daysBetween('2026-12-15', '2026-12-14')).toBe(-1);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('slotFloor rounds down to the 30-minute slot', () => {
    expect(toIso(slotFloor(toInstant('2026-12-15', '11:40')))).toBe(toIso(toInstant('2026-12-15', '11:30')));
    expect(slotFloor(toInstant('2026-12-15', '11:30'))).toBe(toInstant('2026-12-15', '11:30'));
    expect(toIso(slotFloor(toInstant('2026-12-15', '11:29:59')))).toBe(toIso(toInstant('2026-12-15', '11:00')));
  });

  it('toIso keeps seconds and drops milliseconds; fromIso rejects non-UTC strings', () => {
    expect(toIso(fromIso('2026-12-16T03:12:45.678Z'))).toBe('2026-12-16T03:12:45Z');
    expect(() => fromIso('2026-12-16T10:00:00+07:00')).toThrow();
    expect(() => fromIso('2026-12-16')).toThrow();
  });

  it('validates date and time formats', () => {
    expect(isValidLocalDate('2026-02-29')).toBe(false);
    expect(isValidLocalDate('2028-02-29')).toBe(true);
    expect(isValidLocalDate('2026-12-16T09:00')).toBe(false);
    expect(isValidLocalTime('09:00')).toBe(true);
    expect(isValidLocalTime('09:00:30')).toBe(true); // well-formed; slot rule rejects it later
    expect(isValidLocalTime('24:00')).toBe(false);
    expect(isValidLocalTime('9:00')).toBe(false);
    expect(parseLocalTime('09:00:30')).toEqual({ minuteOfDay: 540, minute: 0, second: 30 });
  });
});
