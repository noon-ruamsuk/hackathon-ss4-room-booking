// bookings table. Functions take SqlStorage and run inside the caller's transaction.
import { DomainException } from '../../domain/errors.ts';
import { fromIso, toIso } from '../../domain/time.ts';
import type {
  Approval, Arrival, Booking, BookingSource, Confirmation, InstantMs, Lifecycle, LocalDate,
} from '../../domain/types.ts';

export type BookingRow = {
  booking_id: number;
  public_ref: string;
  room_id: string;
  starts_at_utc: string;
  ends_at_utc: string;
  local_date: string;
  customer_name: string;
  phone: string;
  party_size: number;
  line_contact: string | null;
  notes: string | null;
  source: string;
  lifecycle: string;
  approval: string;
  confirmation: string;
  arrival: string;
  version: number;
  created_at_utc: string;
  updated_at_utc: string;
  created_by: string | null;
};

export function toBooking(r: BookingRow): Booking {
  return {
    bookingId: r.booking_id,
    publicRef: r.public_ref,
    roomId: r.room_id,
    startsAt: fromIso(r.starts_at_utc),
    endsAt: fromIso(r.ends_at_utc),
    localDate: r.local_date,
    customerName: r.customer_name,
    phone: r.phone,
    lineContact: r.line_contact,
    notes: r.notes,
    partySize: r.party_size,
    source: r.source as BookingSource,
    status: {
      lifecycle: r.lifecycle as Lifecycle,
      approval: r.approval as Approval,
      confirmation: r.confirmation as Confirmation,
      arrival: r.arrival as Arrival,
    },
    version: r.version,
    createdAt: fromIso(r.created_at_utc),
    updatedAt: fromIso(r.updated_at_utc),
    createdBy: r.created_by,
  };
}

export function getBooking(sql: SqlStorage, bookingId: number): Booking | null {
  const row = sql.exec<BookingRow>('SELECT * FROM bookings WHERE booking_id = ?', bookingId).toArray()[0];
  return row ? toBooking(row) : null;
}

export function getBookingByPublicRef(sql: SqlStorage, publicRef: string): Booking | null {
  const row = sql.exec<BookingRow>('SELECT * FROM bookings WHERE public_ref = ?', publicRef).toArray()[0];
  return row ? toBooking(row) : null;
}

export function publicRefExists(sql: SqlStorage, publicRef: string): boolean {
  return sql.exec('SELECT 1 FROM bookings WHERE public_ref = ?', publicRef).toArray().length > 0;
}

export function getBookingsByIds(sql: SqlStorage, ids: readonly number[]): Booking[] {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(',');
  return sql.exec<BookingRow>(`SELECT * FROM bookings WHERE booking_id IN (${placeholders})`, ...ids).toArray().map(toBooking);
}

export function listBookingsOnDate(sql: SqlStorage, date: LocalDate, lifecycle: Lifecycle | null = 'ACTIVE'): Booking[] {
  const rows = lifecycle === null
    ? sql.exec<BookingRow>('SELECT * FROM bookings WHERE local_date = ? ORDER BY starts_at_utc, room_id', date).toArray()
    : sql.exec<BookingRow>('SELECT * FROM bookings WHERE local_date = ? AND lifecycle = ? ORDER BY starts_at_utc, room_id', date, lifecycle).toArray();
  return rows.map(toBooking);
}

/** Candidates for the call queue (domain isInCallQueue makes the final decision). */
export function listCallQueueCandidates(sql: SqlStorage, startsAtOrBefore: InstantMs): Booking[] {
  return sql.exec<BookingRow>(
    `SELECT * FROM bookings WHERE lifecycle = 'ACTIVE' AND confirmation = 'UNCONFIRMED' AND arrival = 'NOT_ARRIVED'
       AND starts_at_utc <= ? ORDER BY starts_at_utc, room_id`,
    toIso(startsAtOrBefore),
  ).toArray().map(toBooking);
}

export function listPendingApproval(sql: SqlStorage): Booking[] {
  return sql.exec<BookingRow>(
    `SELECT * FROM bookings WHERE lifecycle = 'ACTIVE' AND approval = 'PENDING' ORDER BY created_at_utc, booking_id`,
  ).toArray().map(toBooking);
}

/** UNCONFIRMED_SOON candidates: ACTIVE + UNCONFIRMED + NOT_ARRIVED starting in (from, to]. */
export function listUnconfirmedStartingBetween(sql: SqlStorage, from: InstantMs, to: InstantMs): Booking[] {
  return sql.exec<BookingRow>(
    `SELECT * FROM bookings WHERE lifecycle = 'ACTIVE' AND confirmation = 'UNCONFIRMED' AND arrival = 'NOT_ARRIVED'
       AND starts_at_utc > ? AND starts_at_utc <= ? ORDER BY starts_at_utc`,
    toIso(from), toIso(to),
  ).toArray().map(toBooking);
}

export interface NewBooking {
  publicRef: string;
  roomId: string;
  startsAt: InstantMs;
  endsAt: InstantMs;
  localDate: LocalDate;
  customerName: string;
  phone: string;
  partySize: number;
  lineContact: string | null;
  notes: string | null;
  source: BookingSource;
  approval: Approval;
  lifecycle?: Lifecycle;
  confirmation?: Confirmation;
  arrival?: Arrival;
  createdAt: InstantMs;
  createdBy: string | null;
}

export function insertBooking(sql: SqlStorage, b: NewBooking): number {
  const row = sql.exec<{ booking_id: number }>(
    `INSERT INTO bookings (public_ref, room_id, starts_at_utc, ends_at_utc, local_date, customer_name, phone, party_size,
       line_contact, notes, source, lifecycle, approval, confirmation, arrival, version, created_at_utc, updated_at_utc, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?) RETURNING booking_id`,
    b.publicRef, b.roomId, toIso(b.startsAt), toIso(b.endsAt), b.localDate, b.customerName, b.phone, b.partySize,
    b.lineContact, b.notes, b.source, b.lifecycle ?? 'ACTIVE', b.approval, b.confirmation ?? 'UNCONFIRMED',
    b.arrival ?? 'NOT_ARRIVED', toIso(b.createdAt), toIso(b.createdAt), b.createdBy,
  ).one();
  return row.booking_id;
}

export interface BookingPatch {
  roomId?: string;
  startsAt?: InstantMs;
  endsAt?: InstantMs;
  localDate?: LocalDate;
  lifecycle?: Lifecycle;
  approval?: Approval;
  confirmation?: Confirmation;
  arrival?: Arrival;
}

const PATCH_COLUMNS: Record<keyof BookingPatch, string> = {
  roomId: 'room_id',
  startsAt: 'starts_at_utc',
  endsAt: 'ends_at_utc',
  localDate: 'local_date',
  lifecycle: 'lifecycle',
  approval: 'approval',
  confirmation: 'confirmation',
  arrival: 'arrival',
};

/**
 * Optimistic update (§2.7): UPDATE … WHERE version = expected. A version mismatch writes 0 rows and does not
 * throw by itself, so rowsWritten is checked here and turned into STALE_VERSION.
 */
export function updateWithVersion(sql: SqlStorage, bookingId: number, expectedVersion: number, patch: BookingPatch, now: InstantMs): void {
  const sets: string[] = [];
  const values: (string | number)[] = [];
  for (const key of Object.keys(patch) as (keyof BookingPatch)[]) {
    const v = patch[key];
    if (v === undefined) continue;
    sets.push(`${PATCH_COLUMNS[key]} = ?`);
    values.push(key === 'startsAt' || key === 'endsAt' ? toIso(v as number) : (v as string));
  }
  sets.push('version = version + 1', 'updated_at_utc = ?');
  values.push(toIso(now));
  const cursor = sql.exec(`UPDATE bookings SET ${sets.join(', ')} WHERE booking_id = ? AND version = ?`, ...values, bookingId, expectedVersion);
  if (cursor.rowsWritten < 1) throw new DomainException({ code: 'STALE_VERSION' });
}

export function countBookings(sql: SqlStorage): number {
  return sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM bookings').one().n;
}

export type CustomerMatchRow = { customer_name: string; phone: string; line_contact: string | null; last_at: string; bookings: number };

/**
 * Past customers whose name or phone contains `needle` (case-insensitive for Latin letters), newest first.
 * One row per (name, phone): the LINE contact is the one from their latest booking. LIKE wildcards are escaped.
 */
export function searchCustomers(sql: SqlStorage, needle: string, digits: string | null, limit: number): CustomerMatchRow[] {
  const like = `%${needle.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const phoneLike = digits ? `%${digits}%` : null;
  return sql.exec<CustomerMatchRow>(
    `SELECT b.customer_name, b.phone,
            (SELECT x.line_contact FROM bookings x WHERE x.customer_name = b.customer_name AND x.phone = b.phone
              ORDER BY x.created_at_utc DESC, x.booking_id DESC LIMIT 1) AS line_contact,
            MAX(b.created_at_utc) AS last_at, MAX(b.booking_id) AS last_id, COUNT(*) AS bookings
       FROM bookings b
      WHERE b.customer_name LIKE ? ESCAPE '\\' OR (? IS NOT NULL AND b.phone LIKE ?)
      GROUP BY b.customer_name, b.phone
      ORDER BY last_at DESC, last_id DESC
      LIMIT ?`,
    like, phoneLike, phoneLike, limit,
  ).toArray();
}
