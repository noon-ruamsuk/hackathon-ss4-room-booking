// Presentation model for the slot picker. Wraps the domain getStartOptions/getEndOptions (same rules as the
// server, evaluated at serverNow) and turns each reason into a short chip label, a tone and the full Thai
// message from messages.th.ts (docs/ux-flows.md §2.2, §2.3).
import {
  BOOKING_RULES, addDays, dayOfWeek, formatMinuteOfDay, getEndOptions, getStartOptions, minuteOfDayOf, todayOf, fromIso,
  maxAdvanceDays, type Channel, type LocalDate, type LocalTime, type ReasonCode, type ScheduleRoom, type ScheduleSnapshot,
} from '../../domain/index.ts';
import type { IconName, TileTone } from '../../ui/index.ts';
import { reasonText, type MessageParams } from '../copy/messages.th.ts';
import { formatDate, formatDayMonthYear } from '../format.ts';

export const DURATIONS: readonly number[] = (() => {
  const out: number[] = [];
  for (let m = BOOKING_RULES.minDurationMinutes; m <= BOOKING_RULES.maxDurationMinutes; m += BOOKING_RULES.slotMinutes) out.push(m);
  return out;
})();

export interface StartChip {
  start: LocalTime;
  available: boolean;
  reason: ReasonCode | null;
  tone: TileTone;
  icon: IconName | undefined;
  short: string;
  /** Full sentence for the InlineHint / aria (same text as the server error). */
  message: string | null;
}

export interface DurationChip {
  minutes: number;
  end: LocalTime;
  available: boolean;
  reason: ReasonCode | null;
  short: string;
  message: string | null;
}

export interface PickerOptions {
  channel: Channel;
  ignoreBookingId?: number | undefined;
}

function cellAt(room: ScheduleRoom | undefined, start: LocalTime) {
  return room?.cells.find((c) => c.start === start);
}

/** End of the contiguous claimed run that contains `start` (USE + CLEANING), for "ไม่ว่างช่วง {start}–{blockEnd}". */
function blockedRun(room: ScheduleRoom, start: LocalTime, ignore?: number): { from: LocalTime; to: LocalTime } {
  const cells = room.cells;
  const i = cells.findIndex((c) => c.start === start);
  const busy = (k: number) => {
    const c = cells[k];
    return !!c && c.state !== 'FREE' && (ignore === undefined || c.bookingId !== ignore);
  };
  let a = i;
  while (a > 0 && busy(a - 1)) a -= 1;
  let b = i;
  while (b < cells.length - 1 && busy(b + 1)) b += 1;
  const from = cells[a]?.start ?? start;
  const to = formatMinuteOfDay(minuteOfDayOf(cells[b]?.start ?? start) + BOOKING_RULES.slotMinutes);
  return { from, to };
}

/** First claimed cell at or after `start` (the "next booking" a range would hit). */
function nextBusyStart(room: ScheduleRoom, start: LocalTime, ignore?: number): LocalTime | null {
  const m = minuteOfDayOf(start);
  const c = room.cells.find((x) => minuteOfDayOf(x.start) >= m && x.state !== 'FREE' && (ignore === undefined || x.bookingId !== ignore));
  return c?.start ?? null;
}

export function earliestWebStart(serverNow: string, date: LocalDate): LocalTime | null {
  const now = fromIso(serverNow);
  if (todayOf(now) !== date) return null;
  const local = minuteOfDayOf(new Date(now + BOOKING_RULES.utcOffsetMinutes * 60_000).toISOString().slice(11, 16));
  const m = Math.ceil((local + BOOKING_RULES.webMinLeadMinutes) / BOOKING_RULES.slotMinutes) * BOOKING_RULES.slotMinutes;
  return m >= minuteOfDayOf(BOOKING_RULES.closeTime) ? null : formatMinuteOfDay(Math.max(m, minuteOfDayOf(BOOKING_RULES.openTime)));
}

export function lastBookableDate(today: LocalDate, channel: Channel): LocalDate {
  return addDays(today, maxAdvanceDays(channel, BOOKING_RULES));
}

export function messageFor(code: ReasonCode, ctx: { schedule: ScheduleSnapshot; roomId: string; date: LocalDate; start?: LocalTime | undefined; serverNow: string; channel: Channel; ignore?: number | undefined; closedLabel?: string | undefined }): string {
  const room = ctx.schedule.rooms.find((r) => r.roomId === ctx.roomId);
  const p: MessageParams = { date: formatDate(ctx.date), room: room?.displayName.replace(/^ห้อง\s*/, '') ?? ctx.roomId };
  if (ctx.closedLabel) p.label = ctx.closedLabel;
  const today = todayOf(fromIso(ctx.serverNow));
  p.lastDate = formatDayMonthYear(lastBookableDate(today, ctx.channel));
  if (code === 'LEAD_TIME_TOO_SHORT') {
    const e = earliestWebStart(ctx.serverNow, ctx.date);
    if (e) p.earliest = e;
  }
  if (code === 'SLOT_CONFLICT' && room && ctx.start) {
    const cell = cellAt(room, ctx.start);
    const ownCell = cell && ctx.ignore !== undefined && cell.bookingId === ctx.ignore;
    if (cell && cell.state !== 'FREE' && !ownCell) {
      const run = blockedRun(room, ctx.start, ctx.ignore);
      p.start = run.from;
      p.blockEnd = run.to;
    } else {
      const next = nextBusyStart(room, ctx.start, ctx.ignore);
      if (next) {
        p.nextStart = next;
        p.latestEnd = formatMinuteOfDay(minuteOfDayOf(next) - BOOKING_RULES.cleaningMinutes);
      }
    }
  }
  return reasonText(code, p, 'customer');
}

function startPresentation(reason: ReasonCode | null, cellState: string | undefined, own: boolean): { tone: TileTone; icon: IconName | undefined; short: string } {
  if (reason === null) return { tone: 'free', icon: undefined, short: 'ว่าง' };
  switch (reason) {
    case 'PAST_TIME': return { tone: 'past', icon: undefined, short: 'ผ่านแล้ว' };
    case 'LEAD_TIME_TOO_SHORT': return { tone: 'past', icon: 'lock', short: 'ปิดรับ' };
    case 'CLOSED_SUNDAY':
    case 'CLOSED_DATE': return { tone: 'closed', icon: 'calendarX', short: 'ปิด' };
    case 'BEYOND_BOOKING_WINDOW': return { tone: 'closed', icon: 'lock', short: 'เกินกำหนด' };
    case 'OUTSIDE_HOURS': return { tone: 'not-startable', icon: undefined, short: 'ว่างไม่พอ' };
    case 'SLOT_CONFLICT':
      if (!own && cellState === 'CLEANING') return { tone: 'cleaning', icon: 'sparkle', short: 'ทำความสะอาด' };
      if (!own && (cellState === 'BOOKED' || cellState === 'PENDING_APPROVAL')) return { tone: 'booked', icon: 'lock', short: 'ไม่ว่าง' };
      return { tone: 'not-startable', icon: undefined, short: 'ว่างไม่พอ' };
    default: return { tone: 'not-startable', icon: 'lock', short: 'เลือกไม่ได้' };
  }
}

export function startChips(schedule: ScheduleSnapshot, roomId: string, serverNow: string, opts: PickerOptions, closedLabel?: string): StartChip[] {
  const room = schedule.rooms.find((r) => r.roomId === roomId);
  const options = getStartOptions(schedule, roomId, schedule.date, serverNow, opts.channel, opts.ignoreBookingId === undefined ? undefined : { ignoreBookingId: opts.ignoreBookingId });
  return options.map((o) => {
    const cell = cellAt(room, o.start);
    const own = !!cell && opts.ignoreBookingId !== undefined && cell.bookingId === opts.ignoreBookingId;
    const pres = startPresentation(o.reason, cell?.state, own);
    return {
      start: o.start,
      available: o.available,
      reason: o.reason,
      ...pres,
      message: o.reason ? messageFor(o.reason, { schedule, roomId, date: schedule.date, start: o.start, serverNow, channel: opts.channel, ignore: opts.ignoreBookingId, closedLabel }) : null,
    };
  });
}

export function durationChips(schedule: ScheduleSnapshot, roomId: string, start: LocalTime, serverNow: string, opts: PickerOptions): DurationChip[] {
  const ends = getEndOptions(schedule, roomId, schedule.date, start, serverNow, opts.channel, opts.ignoreBookingId === undefined ? undefined : { ignoreBookingId: opts.ignoreBookingId });
  const byEnd = new Map(ends.map((e) => [e.end, e] as const));
  return DURATIONS.map((mins) => {
    const endMin = minuteOfDayOf(start) + mins;
    const end = formatMinuteOfDay(endMin);
    const opt = byEnd.get(end);
    const reason: ReasonCode | null = opt ? opt.reason : 'OUTSIDE_HOURS';
    const short = reason === null ? `ถึง ${end} น.` : reason === 'OUTSIDE_HOURS' ? 'เกิน 20:00 น.' : reason === 'SLOT_CONFLICT' ? 'ชนการจองถัดไป' : 'เลือกไม่ได้';
    return {
      minutes: mins,
      end,
      available: reason === null,
      reason,
      short,
      message: reason ? messageFor(reason, { schedule, roomId, date: schedule.date, start, serverNow, channel: opts.channel, ignore: opts.ignoreBookingId }) : null,
    };
  });
}

/** Number of start times that can begin a booking, per room (for "ว่างให้เริ่มจอง n ช่วง"). */
export function availableCounts(schedule: ScheduleSnapshot, serverNow: string, opts: PickerOptions): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of schedule.rooms) {
    out[r.roomId] = getStartOptions(schedule, r.roomId, schedule.date, serverNow, opts.channel, opts.ignoreBookingId === undefined ? undefined : { ignoreBookingId: opts.ignoreBookingId }).filter((o) => o.available).length;
  }
  return out;
}

export function isOpenWeekday(date: LocalDate): boolean {
  return (BOOKING_RULES.openDaysOfWeek as readonly number[]).includes(dayOfWeek(date));
}

/** Longest available duration <= wanted, else the longest available, else null. */
export function adjustDuration(chips: readonly DurationChip[], wanted: number | null): number | null {
  if (wanted !== null && chips.some((c) => c.minutes === wanted && c.available)) return wanted;
  const ok = chips.filter((c) => c.available);
  if (ok.length === 0) return null;
  const shorter = ok.filter((c) => wanted === null || c.minutes <= wanted);
  const pick = (shorter.length ? shorter : ok).reduce((a, b) => (b.minutes > a.minutes ? b : a));
  return pick.minutes;
}

export interface AltSlot { roomId: string; roomName: string; start: LocalTime; end: LocalTime }

/**
 * Up to 3 alternatives after a lost race (AT09): the same room at the nearest start times that still fit the
 * same duration, then other rooms at the same time.
 */
export function alternativeSlots(schedule: ScheduleSnapshot, serverNow: string, sel: { roomId: string; start: LocalTime; end: LocalTime }, channel: Channel): AltSlot[] {
  const dur = minuteOfDayOf(sel.end) - minuteOfDayOf(sel.start);
  const fits = (roomId: string, start: LocalTime): LocalTime | null => {
    const end = formatMinuteOfDay(minuteOfDayOf(start) + dur);
    const ok = getEndOptions(schedule, roomId, schedule.date, start, serverNow, channel).some((e) => e.end === end && e.available);
    return ok ? end : null;
  };
  const out: AltSlot[] = [];
  const room = schedule.rooms.find((r) => r.roomId === sel.roomId);
  if (room) {
    const starts = getStartOptions(schedule, room.roomId, schedule.date, serverNow, channel)
      .filter((o) => o.available && o.start !== sel.start)
      .sort((a, b) => Math.abs(minuteOfDayOf(a.start) - minuteOfDayOf(sel.start)) - Math.abs(minuteOfDayOf(b.start) - minuteOfDayOf(sel.start)));
    for (const o of starts) {
      const end = fits(room.roomId, o.start);
      if (end) out.push({ roomId: room.roomId, roomName: room.displayName, start: o.start, end });
      if (out.length >= 2) break;
    }
  }
  for (const r of schedule.rooms) {
    if (out.length >= 3) break;
    if (r.roomId === sel.roomId) continue;
    const okStart = getStartOptions(schedule, r.roomId, schedule.date, serverNow, channel).some((o) => o.start === sel.start && o.available);
    const end = okStart ? fits(r.roomId, sel.start) : null;
    if (end) out.push({ roomId: r.roomId, roomName: r.displayName, start: sel.start, end });
  }
  return out.slice(0, 3);
}
