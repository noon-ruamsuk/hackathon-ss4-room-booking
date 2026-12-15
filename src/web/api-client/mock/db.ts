// DEV-ONLY MOCK (never in the production bundle; loaded via import.meta.env.DEV in ../http.ts).
// In-memory stand-in for the Worker + Durable Object so the pages can be built and demoed before the
// API is ready. It reuses the pure domain rules, so reasons match the real server for the same data.
// State lives in sessionStorage so a reload keeps the demo session. Reset: sessionStorage.removeItem('ss4.mockDb').
import {
  BOOKING_RULES, addDays, dayOfWeek, expandSlots, toInstant, toIso, todayOf,
  type Booking, type Room, type SlotClaim, type StaffRole,
} from '../../../domain/index.ts';
import type { NotificationType } from '../../../domain/index.ts';

export interface MockStaff {
  staffId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  password: string;
  isActive: boolean;
  mustChangePassword: boolean;
}
export interface MockEvent {
  eventId: number;
  bookingId: number;
  action: string;
  reasonCode: string | null;
  noticeClass: string | null;
  at: number;
  actorStaffId: string | null;
  changes: { before: { roomId: string; date: string; start: string; end: string; approval?: string }; after: { roomId: string; date: string; start: string; end: string; approval?: string } } | null;
}
export interface MockNotification {
  notificationId: number;
  type: NotificationType;
  createdAt: number;
  readBy: string[];
  bookingId: number | null;
  data: { roomId?: string; localDate?: string; start?: string; end?: string; affectedCount?: number };
  ownerOnly: boolean;
}
export interface MockDevice {
  subscriptionId: number;
  staffId: string;
  endpoint: string;
  uaLabel: string | null;
  createdAt: number;
}
export interface MockClosedDate {
  date: string;
  reason: string;
  createdBy: string;
  createdAt: number;
}
export interface MockDb {
  v: 4;
  seq: number;
  bookings: Booking[];
  events: MockEvent[];
  closedDates: MockClosedDate[];
  staff: MockStaff[];
  sessionStaffId: string | null;
  notifications: MockNotification[];
  devices: MockDevice[];
  idempotency: Record<string, { status: number; body: unknown }>;
}

export const ROOMS: Room[] = [
  { roomId: 'A', displayName: 'ห้อง A', capacity: 4, sortOrder: 1 },
  { roomId: 'B', displayName: 'ห้อง B', capacity: 6, sortOrder: 2 },
  { roomId: 'C', displayName: 'ห้อง C', capacity: 8, sortOrder: 3 },
  { roomId: 'D', displayName: 'ห้อง D', capacity: 12, sortOrder: 4 },
];

const KEY = 'ss4.mockDb';

export function now(): number {
  return Date.now();
}

function nextOpenDay(from: string, skip = 0): string {
  let d = from;
  let n = skip;
  for (let i = 0; i < 14; i++) {
    if ((BOOKING_RULES.openDaysOfWeek as readonly number[]).includes(dayOfWeek(d))) {
      if (n === 0) return d;
      n -= 1;
    }
    d = addDays(d, 1);
  }
  return d;
}

function seed(): MockDb {
  const t = now();
  const today = todayOf(t);
  const open0 = nextOpenDay(today);
  const open1 = nextOpenDay(addDays(open0, 1));
  const far = nextOpenDay(addDays(today, 40));
  const db: MockDb = {
    v: 4, seq: 100, bookings: [], events: [], closedDates: [], sessionStaffId: null, notifications: [], devices: [], idempotency: {},
    staff: [
      { staffId: 'owner', username: 'owner', displayName: 'คุณนูญ (เจ้าของ)', role: 'OWNER', password: 'owner-password', isActive: true, mustChangePassword: false },
      { staffId: 's1', username: 'staff', displayName: 'คุณแพร', role: 'STAFF', password: 'staff-password', isActive: true, mustChangePassword: false },
      { staffId: 's2', username: 'newbie', displayName: 'คุณต้น', role: 'STAFF', password: 'temp-password', isActive: true, mustChangePassword: true },
    ],
  };
  const add = (roomId: string, date: string, start: string, end: string, name: string, extra: Partial<Omit<Booking, 'status'>> & { status?: Partial<Booking['status']> } = {}) => {
    const id = ++db.seq;
    const startsAt = toInstant(date, start);
    const endsAt = toInstant(date, end);
    const b: Booking = {
      bookingId: id,
      publicRef: `RB${String(id).padStart(6, '7')}K`,
      roomId, startsAt, endsAt, localDate: date,
      customerName: name, phone: '0812345678', lineContact: null, notes: null, partySize: 4,
      source: 'WEB',
      version: 1, createdAt: t - 3 * 3600_000, updatedAt: t - 3 * 3600_000, createdBy: null,
      ...extra,
      status: { lifecycle: 'ACTIVE', approval: 'NOT_REQUIRED', confirmation: 'UNCONFIRMED', arrival: 'NOT_ARRIVED', ...extra.status },
    };
    db.bookings.push(b);
    db.events.push({ eventId: ++db.seq, bookingId: id, action: 'CREATED', reasonCode: null, noticeClass: null, at: b.createdAt, actorStaffId: b.createdBy, changes: null });
    return b;
  };
  // Today (or the next open day): a spread of states so every badge shows up.
  const hourNow = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', hour12: false }).format(t));
  // Live 'today' only when there is room around the current hour; otherwise a fixed 10:00-based spread.
  const isToday = open0 === today && hourNow >= 10 && hourNow <= 15;
  const h = (offset: number) => `${String((isToday ? hourNow : 11) + offset).padStart(2, '0')}:00`;
  const h30 = (offset: number) => `${String((isToday ? hourNow : 11) + offset).padStart(2, '0')}:30`;
  add('A', open0, h(-1), h(1), 'คุณสมชาย ใจดี', { partySize: 3, status: { confirmation: 'UNCONFIRMED' } });
  add('B', open0, h(0), h(2), 'บริษัทเทคโนโลยีสารสนเทศและการสื่อสารแห่งประเทศไทยจำกัดมหาชนสำนักงานใหญ่', { partySize: 8, lineContact: 'tech.th', notes: 'ขอปลั๊กพ่วง 3 ตัวและไวท์บอร์ด', source: 'STAFF_LINE', createdBy: 's1', status: { confirmation: 'CONFIRMED' } });
  add('C', open0, h30(-2), h30(-1), 'คุณกานต์', { partySize: 5, source: 'STAFF_PHONE', createdBy: 'owner', status: { confirmation: 'CONFIRMED', arrival: 'CHECKED_IN' } });
  add('D', open0, h(1), h(3), 'คุณวิภา', { partySize: 10 });
  add('A', open0, h(3), h(4), 'คุณมานะ', { partySize: 2, source: 'STAFF_WALK_IN', createdBy: 's1' });
  add('B', open1, '10:00', '12:00', 'คุณปรีชา', { partySize: 6 });
  add('C', open1, '13:00', '15:30', 'คุณอรุณี', { partySize: 7, status: { confirmation: 'CONFIRMED' } });
  const pending = add('D', far, '09:00', '12:00', 'สมาคมผู้ประกอบการ', { partySize: 12, source: 'STAFF_PHONE', createdBy: 's1', createdAt: t - 26 * 3600_000, status: { approval: 'PENDING' } });
  db.closedDates.push({ date: nextOpenDay(addDays(today, 5)), reason: 'หยุดปีใหม่', createdBy: 'owner', createdAt: t - 86400_000 });

  const n = (type: NotificationType, b: Booking | null, minutesAgo: number, ownerOnly = false, read = false, data?: MockNotification['data']) => {
    db.notifications.push({
      notificationId: ++db.seq, type, createdAt: t - minutesAgo * 60_000, readBy: read ? ['owner', 's1'] : [],
      bookingId: b?.bookingId ?? null, ownerOnly,
      data: data ?? (b ? { roomId: b.roomId, localDate: b.localDate, start: timeOf(b.startsAt), end: timeOf(b.endsAt) } : {}),
    });
  };
  const [b1, , , b4] = db.bookings;
  if (b1) n('NEW_WEB_BOOKING', b1, 5);
  if (b4) n('UNCONFIRMED_SOON', b4, 12);
  n('APPROVAL_REQUESTED', pending, 60 * 26, true, true);
  n('APPROVAL_OVERDUE', pending, 90);
  n('CLOSED_DATE_IMPACT', null, 60 * 30, false, true, { localDate: db.closedDates[0]?.date ?? today, affectedCount: 0 });
  return db;
}

export function timeOf(instant: number): string {
  return new Date(instant + BOOKING_RULES.utcOffsetMinutes * 60_000).toISOString().slice(11, 16);
}

let cache: MockDb | null = null;

export function db(): MockDb {
  if (cache) return cache;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MockDb;
      if (parsed.v === 4) {
        cache = parsed;
        return parsed;
      }
    }
  } catch {
    // fall through to seed
  }
  cache = seed();
  save();
  return cache;
}

export function save(): void {
  if (cache) window.sessionStorage.setItem(KEY, JSON.stringify(cache));
}

export function nextId(): number {
  const d = db();
  d.seq += 1;
  return d.seq;
}

export function claimsOf(d: MockDb): SlotClaim[] {
  const out: SlotClaim[] = [];
  for (const b of d.bookings) {
    if (b.status.lifecycle !== 'ACTIVE') continue;
    for (const s of expandSlots(b.startsAt, b.endsAt)) out.push({ ...s, roomId: b.roomId, bookingId: b.bookingId });
  }
  return out;
}

export function isoNow(): string {
  return toIso(now());
}
