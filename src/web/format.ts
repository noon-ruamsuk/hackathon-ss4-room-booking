// Thai date/time formatting (docs/ux-guidelines.md §2, §15; docs/ux-flows.md §2.0).
// Buddhist-era years, Asia/Bangkok, Arabic digits, 24h times, en dash ranges with " น.".
import { BOOKING_RULES, fromIso, localDateOf, localTimeOf, minuteOfDayOf, parseLocalDate } from '../domain/index.ts';
import type { IsoInstant, LocalDate, LocalTime } from '../domain/index.ts';

const TZ = BOOKING_RULES.timeZone;
const CAL = 'th-TH-u-ca-buddhist-nu-latn';

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(CAL, { timeZone: TZ, ...opts });
    fmtCache.set(key, f);
  }
  return f;
}

/** Noon UTC of a local date: safe to format in Asia/Bangkok without shifting the day. */
function dateAnchor(date: LocalDate): Date {
  const d = parseLocalDate(date);
  if (!d) return new Date(NaN);
  return new Date(Date.UTC(d.year, d.month - 1, d.day, 5, 0, 0));
}

/** "ส. 20 ธ.ค. 2569" */
export function formatDate(date: LocalDate): string {
  return fmt('dwy', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(dateAnchor(date));
}
/** "ส. 20 ธ.ค." (no year) */
export function formatDateShort(date: LocalDate): string {
  return fmt('dw', { weekday: 'short', day: 'numeric', month: 'short' }).format(dateAnchor(date));
}
/** "20 ธ.ค." */
export function formatDayMonth(date: LocalDate): string {
  return fmt('dm', { day: 'numeric', month: 'short' }).format(dateAnchor(date));
}
/** "20 ธ.ค. 2569" */
export function formatDayMonthYear(date: LocalDate): string {
  return fmt('dmy', { day: 'numeric', month: 'short', year: 'numeric' }).format(dateAnchor(date));
}
/** "วันเสาร์ที่ 20 ธันวาคม 2569" style long date for aria labels. */
export function formatDateLong(date: LocalDate): string {
  return fmt('long', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dateAnchor(date));
}
/** "ส." */
export function formatWeekdayShort(date: LocalDate): string {
  return fmt('w', { weekday: 'short' }).format(dateAnchor(date));
}
export function dayOfMonth(date: LocalDate): number {
  return parseLocalDate(date)?.day ?? 0;
}

/** "10:00–12:00 น." */
export function formatTimeRange(start: LocalTime, end: LocalTime): string {
  return `${start}–${end}\u00a0น.`;
}
/** "10:00 ถึง 12:00 น." (aria) */
export function ariaTimeRange(start: LocalTime, end: LocalTime): string {
  return `${start} ถึง ${end} น.`;
}
/** Duration minutes -> "1.5 ชม." */
export function formatDuration(mins: number): string {
  const h = mins / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} ชม.`;
}
/** Duration minutes -> "1.5 ชั่วโมง" / "1 ชั่วโมง 30 นาที" for aria. */
export function ariaDuration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} ชั่วโมง` : h === 0 ? `${m} นาที` : `${h} ชั่วโมง ${m} นาที`;
}
export function minutesBetween(start: LocalTime, end: LocalTime): number {
  return minuteOfDayOf(end) - minuteOfDayOf(start);
}

/** ISO instant -> local "HH:MM". */
export function timeOfIso(iso: IsoInstant): LocalTime {
  return localTimeOf(fromIso(iso));
}
/** ISO instant -> local date. */
export function dateOfIso(iso: IsoInstant): LocalDate {
  return localDateOf(fromIso(iso));
}
/** ISO instant -> "16 ธ.ค. 2569 14:05 น." */
export function formatInstant(iso: IsoInstant): string {
  return `${formatDayMonthYear(dateOfIso(iso))} ${timeOfIso(iso)} น.`;
}

/** Relative time for the bell: "5 นาทีที่แล้ว", "เมื่อวาน 16:20 น.", "13 ธ.ค. 18:22 น.". */
export function formatRelative(iso: IsoInstant, nowIso: IsoInstant): string {
  const t = fromIso(iso);
  const now = fromIso(nowIso);
  const diffMin = Math.floor((now - t) / 60_000);
  const today = localDateOf(now);
  const day = localDateOf(t);
  if (diffMin < 1) return 'เมื่อสักครู่';
  if (diffMin < 60 && day === today) return `${diffMin} นาทีที่แล้ว`;
  if (day === today) return `${Math.floor(diffMin / 60)} ชม.ที่แล้ว`;
  const yesterday = localDateOf(now - 86_400_000);
  if (day === yesterday) return `เมื่อวาน ${localTimeOf(t)} น.`;
  return `${formatDayMonth(day)} ${localTimeOf(t)} น.`;
}

/** Phone digits -> "081 234 5678" / "02 000 0000" for display (input stays digits). */
export function formatPhone(digits: string): string {
  const d = digits.replace(/\D/g, '');
  if (d.length === 10) return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
  if (d.length === 9) return `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;
  return digits;
}

/** Truncate a name for toasts/headers: n chars + "…". */
export function truncate(text: string, n: number): string {
  return text.length > n ? `${text.slice(0, n)}…` : text;
}

/** Count display "999+" cap (docs/ux-flows.md §2.5). */
export function capCount(n: number, cap = 999): string {
  return n > cap ? `${cap}+` : String(n);
}
