// Local (Asia/Bangkok) <-> UTC helpers. Pure: "now" is always passed in (docs/domain-contract.md §2.4).
// Thailand has no DST, so a fixed offset from config is exact.
import { BOOKING_RULES, type BookingRules } from './config.ts';
import type { InstantMs, IsoInstant, LocalDate, LocalTime } from './types.ts';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/;

export function minutes(n: number): number {
  return n * MINUTE_MS;
}

/** Parses 'YYYY-MM-DD' that is a real calendar date. */
export function parseLocalDate(date: string): { year: number; month: number; day: number } | null {
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return { year, month, day };
}

export function isValidLocalDate(date: unknown): date is LocalDate {
  return typeof date === 'string' && parseLocalDate(date) !== null;
}

/**
 * Parses 'HH:MM' or 'HH:MM:SS' (00:00–23:59:59). Seconds are kept so that '09:00:30' can be
 * rejected as INVALID_SLOT_MINUTE rather than as a malformed field (traceability V-SL3).
 */
export function parseLocalTime(time: string): { minuteOfDay: number; minute: number; second: number } | null {
  const m = TIME_RE.exec(time);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = m[3] === undefined ? 0 : Number(m[3]);
  if (hour > 23 || minute > 59 || second > 59) return null;
  return { minuteOfDay: hour * 60 + minute, minute, second };
}

export function isValidLocalTime(time: unknown): time is LocalTime {
  return typeof time === 'string' && parseLocalTime(time) !== null;
}

/** 'HH:MM' for a minute of the day (may exceed 24h only in callers that never do so). */
export function formatMinuteOfDay(minuteOfDay: number): LocalTime {
  const h = Math.floor(minuteOfDay / 60);
  const m = minuteOfDay % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function minuteOfDayOf(time: LocalTime): number {
  const parsed = parseLocalTime(time);
  if (!parsed) throw new Error(`Invalid local time: ${time}`);
  return parsed.minuteOfDay;
}

/** Local date + local time (Asia/Bangkok) -> epoch ms UTC. Throws on malformed input. */
export function toInstant(date: LocalDate, time: LocalTime, cfg: BookingRules = BOOKING_RULES): InstantMs {
  const d = parseLocalDate(date);
  const t = parseLocalTime(time);
  if (!d || !t) throw new Error(`Invalid local date/time: ${date} ${time}`);
  return Date.UTC(d.year, d.month - 1, d.day) + minutes(t.minuteOfDay) + t.second * 1000 - minutes(cfg.utcOffsetMinutes);
}

export function localDateOf(t: InstantMs, cfg: BookingRules = BOOKING_RULES): LocalDate {
  return new Date(t + minutes(cfg.utcOffsetMinutes)).toISOString().slice(0, 10);
}

export function localTimeOf(t: InstantMs, cfg: BookingRules = BOOKING_RULES): LocalTime {
  return new Date(t + minutes(cfg.utcOffsetMinutes)).toISOString().slice(11, 16);
}

export function todayOf(now: InstantMs, cfg: BookingRules = BOOKING_RULES): LocalDate {
  return localDateOf(now, cfg);
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: LocalDate): number {
  const d = parseLocalDate(date);
  if (!d) throw new Error(`Invalid local date: ${date}`);
  return new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
}

function dayNumber(date: LocalDate): number {
  const d = parseLocalDate(date);
  if (!d) throw new Error(`Invalid local date: ${date}`);
  return Date.UTC(d.year, d.month - 1, d.day) / DAY_MS;
}

/** Calendar days from a to b (H13): 15 Dec -> 14 Jan = 30. */
export function daysBetween(a: LocalDate, b: LocalDate): number {
  return dayNumber(b) - dayNumber(a);
}

export function addDays(date: LocalDate, n: number): LocalDate {
  return new Date((dayNumber(date) + n) * DAY_MS).toISOString().slice(0, 10);
}

/** Round down to the current 30-minute slot boundary (local slots; offset is a whole number of slots). */
export function slotFloor(now: InstantMs, cfg: BookingRules = BOOKING_RULES): InstantMs {
  const slot = minutes(cfg.slotMinutes);
  const offset = minutes(cfg.utcOffsetMinutes);
  return Math.floor((now + offset) / slot) * slot - offset;
}

/** 'YYYY-MM-DDTHH:MM:SSZ' (no milliseconds). Slot instants always end in ':00Z'. */
export function toIso(t: InstantMs): IsoInstant {
  return new Date(t).toISOString().slice(0, 19) + 'Z';
}

/** Parses an ISO UTC instant ('…Z'). Throws on anything else. */
export function fromIso(iso: IsoInstant): InstantMs {
  if (!ISO_RE.test(iso)) throw new Error(`Invalid ISO instant: ${iso}`);
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`Invalid ISO instant: ${iso}`);
  return t;
}
