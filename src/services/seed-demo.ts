// Demo bookings (docs/domain-contract.md §2.5 seed table). Only runs when APP_TEST_MODE reset asks for the
// 'demo' scenario or SEED_DEMO_DATA=1 on an empty database. Sample people only, never real customers.
// D0 = today (next open day if today is closed); D±n counts open days only.
import { publicRefFromRandom } from '../domain/booking-rules.ts';
import { BOOKING_RULES } from '../domain/config.ts';
import { expandSlots } from '../domain/slots.ts';
import { addDays, dayOfWeek, minutes, todayOf, toInstant } from '../domain/time.ts';
import { checkInWindow } from '../domain/transitions.ts';
import type { Approval, Arrival, BookingSource, Confirmation, InstantMs, Lifecycle, LocalDate } from '../domain/types.ts';
import { insertBookingEvent } from '../data/repos/booking-events.ts';
import { insertBooking, publicRefExists } from '../data/repos/bookings.ts';
import { insertClaims } from '../data/repos/claims.ts';
import { getClosedDate, insertClosedDate, insertClosedDateEvent } from '../data/repos/closed-dates.ts';
import { inWriteTransaction } from '../data/transaction.ts';
import type { ServiceDeps } from './deps.ts';

function isOpen(date: LocalDate): boolean {
  return (BOOKING_RULES.openDaysOfWeek as readonly number[]).includes(dayOfWeek(date));
}

/** n open days after (or before, n < 0) the open day `d0`. */
export function openDayOffset(d0: LocalDate, n: number): LocalDate {
  let d = d0;
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0; ) {
    d = addDays(d, step);
    if (isOpen(d)) left--;
  }
  return d;
}

export function demoDayZero(now: InstantMs): LocalDate {
  let d = todayOf(now);
  while (!isOpen(d)) d = addDays(d, 1);
  return d;
}

interface DemoRow {
  day: number;
  room: string;
  start: string;
  end: string;
  source: BookingSource;
  name: string;
  phone: string;
  party: number;
  lifecycle?: Lifecycle;
  approval?: Approval;
  confirmation?: Confirmation;
  arrival?: Arrival | 'IF_IN_WINDOW';
  createdHoursAgo?: number;
  event?: { action: 'CANCELLED' | 'RELEASED_NO_SHOW' | 'RESCHEDULED'; reason?: string; notice?: 'NORMAL' | 'SHORT_NOTICE'; from?: [string, string] };
}

const ROWS: readonly DemoRow[] = [
  { day: 0, room: 'A', start: '09:00', end: '11:00', source: 'WEB', name: 'สมชาย ใจดี (ตัวอย่าง)', phone: '0810000001', party: 3, confirmation: 'CONFIRMED', arrival: 'CHECKED_IN' },
  { day: 0, room: 'A', start: '13:00', end: '14:00', source: 'STAFF_PHONE', name: 'สมหญิง รักงาน (ตัวอย่าง)', phone: '0810000002', party: 2 },
  { day: 0, room: 'B', start: '10:00', end: '12:00', source: 'STAFF_LINE', name: 'บริษัท ตัวอย่าง จำกัด', phone: '0810000003', party: 5, confirmation: 'CONFIRMED' },
  { day: 0, room: 'C', start: '15:00', end: '17:00', source: 'WEB', name: 'วิภา ตั้งใจ (ตัวอย่าง)', phone: '0810000004', party: 6, arrival: 'IF_IN_WINDOW' },
  { day: 0, room: 'D', start: '18:00', end: '20:00', source: 'STAFF_PHONE', name: 'ชมรมตัวอย่าง', phone: '0810000005', party: 10, confirmation: 'CONFIRMED' },
  { day: 0, room: 'B', start: '14:00', end: '15:00', source: 'WEB', name: 'ประเสริฐ ทดสอบ (ตัวอย่าง)', phone: '0810000006', party: 2, lifecycle: 'CANCELLED', event: { action: 'CANCELLED', reason: 'CUSTOMER_BUSY', notice: 'SHORT_NOTICE' } },
  { day: -1, room: 'A', start: '10:00', end: '11:00', source: 'WEB', name: 'มานะ ไม่มา (ตัวอย่าง)', phone: '0810000007', party: 2, lifecycle: 'RELEASED_NO_SHOW', event: { action: 'RELEASED_NO_SHOW', reason: 'UNREACHABLE' } },
  { day: 2, room: 'C', start: '10:00', end: '12:00', source: 'WEB', name: 'อรุณ เช้าตรู่ (ตัวอย่าง)', phone: '0810000008', party: 4 },
  { day: 7, room: 'B', start: '13:00', end: '14:00', source: 'STAFF_PHONE', name: 'สุดา เลื่อนนัด (ตัวอย่าง)', phone: '0810000009', party: 3, event: { action: 'RESCHEDULED', notice: 'NORMAL', from: ['11:00', '12:00'] } },
  { day: 10, room: 'A', start: '10:00', end: '11:00', source: 'STAFF_PHONE', name: 'ปิดร้าน กระทบ (ตัวอย่าง)', phone: '0810000010', party: 2 },
  { day: 35, room: 'D', start: '09:00', end: '12:00', source: 'STAFF_PHONE', name: 'องค์กร รออนุมัติ (ตัวอย่าง)', phone: '0810000011', party: 12, approval: 'PENDING', createdHoursAgo: 3 },
  { day: 40, room: 'D', start: '13:00', end: '15:00', source: 'STAFF_PHONE', name: 'องค์กร อนุมัติแล้ว (ตัวอย่าง)', phone: '0810000012', party: 11, approval: 'APPROVED' },
];

export function seedDemoData(deps: ServiceDeps, now: InstantMs, staffId: string): void {
  const d0 = demoDayZero(now);
  inWriteTransaction(deps.storage, (sql) => {
    for (const r of ROWS) {
      const date = r.day === 0 ? d0 : openDayOffset(d0, r.day);
      const startsAt = toInstant(date, r.start);
      const endsAt = toInstant(date, r.end);
      const createdAt = now - minutes(60 * (r.createdHoursAgo ?? 24));
      let arrival: Arrival = 'NOT_ARRIVED';
      if (r.arrival === 'CHECKED_IN') arrival = 'CHECKED_IN';
      if (r.arrival === 'IF_IN_WINDOW') {
        const w = checkInWindow({ startsAt, endsAt });
        arrival = w.opensAt <= now && now < w.closesAt ? 'CHECKED_IN' : 'NOT_ARRIVED';
      }
      let ref = publicRefFromRandom(deps.random(16));
      while (publicRefExists(sql, ref)) ref = publicRefFromRandom(deps.random(16));
      const lifecycle = r.lifecycle ?? 'ACTIVE';
      const isStaff = r.source !== 'WEB';
      const id = insertBooking(sql, {
        publicRef: ref, roomId: r.room, startsAt, endsAt, localDate: date, customerName: r.name, phone: r.phone, partySize: r.party,
        lineContact: null, notes: null, source: r.source, approval: r.approval ?? 'NOT_REQUIRED', lifecycle,
        confirmation: r.confirmation ?? 'UNCONFIRMED', arrival, createdAt, createdBy: isStaff ? staffId : null,
      });
      if (lifecycle === 'ACTIVE') insertClaims(sql, r.room, id, expandSlots(startsAt, endsAt));
      const base = { bookingId: id, requestedAt: createdAt, recordedAt: createdAt, actorType: 'SYSTEM_SEED' as const, actorRef: null };
      insertBookingEvent(sql, { ...base, action: 'CREATED', reasonCode: null, noticeClass: null, changes: null });
      if (r.event) {
        const at = Math.min(now, startsAt);
        const changes = r.event.from
          ? { before: { roomId: r.room, date, start: r.event.from[0], end: r.event.from[1] }, after: { roomId: r.room, date, start: r.start, end: r.end } }
          : null;
        insertBookingEvent(sql, { ...base, requestedAt: at, recordedAt: at, action: r.event.action, reasonCode: r.event.reason ?? null, noticeClass: r.event.notice ?? null, changes });
      }
    }
    const closed = openDayOffset(d0, 10);
    if (!getClosedDate(sql, closed)) {
      insertClosedDate(sql, closed, 'วันหยุดพิเศษ (ตัวอย่าง)', staffId, now);
      insertClosedDateEvent(sql, closed, 'CLOSED', 'วันหยุดพิเศษ (ตัวอย่าง)', staffId, now);
    }
  });
}
