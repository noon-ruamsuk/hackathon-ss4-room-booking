// Read use cases (docs/domain-contract.md §2.6). Each runs in one synchronous call, so all its queries see
// the same committed state (§2.7).
import type {
  ApprovalQueueEntry, BookingDetailResponse, CallQueueEntry, ClosedDateView, MetaResponse, PublicScheduleResult, ScheduleCounts,
  CustomerSuggestion, StaffBookingView, StaffScheduleResponse, WorkQueuesResponse,
} from '../contracts/api-types.ts';
import { validateLookupRequest, matchesPhoneLast4 } from '../domain/booking-rules.ts';
import { BOOKING_RULES } from '../domain/config.ts';
import { DomainException } from '../domain/errors.ts';
import { buildScheduleSnapshot, closedByFor } from '../domain/grid.ts';
import { businessMinutesBetween, closedDatePredicate, isApprovalOverdue, isInCallQueue, isReleasable } from '../domain/queues.ts';
import { isValidLocalDate, minutes, todayOf } from '../domain/time.ts';
import { allowedActions } from '../domain/transitions.ts';
import type { Actor, Booking, InstantMs, LocalDate, ScheduleAudience, ScheduleSnapshot } from '../domain/types.ts';
import {
  getBooking, getBookingByPublicRef, getBookingsByIds, listBookingsOnDate, listCallQueueCandidates, listPendingApproval,
  searchCustomers as searchCustomerRows,
} from '../data/repos/bookings.ts';
import { listEventsByBooking } from '../data/repos/booking-events.ts';
import { claimsOnDate } from '../data/repos/claims.ts';
import { allClosedDateValues, getClosedDate, listClosedDates as listClosedDateRows, type ClosedDateRow } from '../data/repos/closed-dates.ts';
import { listRooms } from '../data/repos/rooms.ts';
import { inReadTransaction } from '../data/transaction.ts';
import type { ServiceDeps, Viewer } from './deps.ts';
import { loadViewContext, toEventView, toStaffBookingView, type ViewContext } from './views.ts';

function requireDate(date: unknown): LocalDate {
  if (date === undefined || date === null || date === '') throw new DomainException({ code: 'REQUIRED_FIELD', fieldErrors: { date: 'REQUIRED_FIELD' } });
  if (!isValidLocalDate(date)) throw new DomainException({ code: 'INVALID_FIELD', fieldErrors: { date: 'INVALID_FIELD' } });
  return date;
}

export function getMeta(deps: ServiceDeps, now: InstantMs): Omit<MetaResponse, 'serverNow'> {
  const r = BOOKING_RULES;
  const rooms = inReadTransaction(deps.storage, (sql) => listRooms(sql));
  return {
    today: todayOf(now),
    timeZone: r.timeZone,
    rules: {
      timeZone: r.timeZone,
      openDaysOfWeek: [...r.openDaysOfWeek],
      openTime: r.openTime,
      closeTime: r.closeTime,
      slotMinutes: r.slotMinutes,
      minDurationMinutes: r.minDurationMinutes,
      maxDurationMinutes: r.maxDurationMinutes,
      cleaningMinutes: r.cleaningMinutes,
      webMaxAdvanceDays: r.webMaxAdvanceDays,
      webMinLeadMinutes: r.webMinLeadMinutes,
      maxPartySize: r.maxPartySize,
      nameMaxLength: r.nameMaxLength,
      notesMaxLength: r.notesMaxLength,
      lineMaxLength: r.lineMaxLength,
    },
    rooms: rooms.map((room) => ({ roomId: room.roomId, displayName: room.displayName, capacity: room.capacity })),
    assumptionIds: [...r.assumptionIds],
    shopContact: { ...r.shopContact },
    payment: { onSite: true, deposit: false },
  };
}

function snapshotFor(sql: SqlStorage, date: LocalDate, audience: ScheduleAudience): { schedule: ScheduleSnapshot; closed: ClosedDateRow | null } {
  const claims = claimsOnDate(sql, date);
  const ids = [...new Set(claims.map((c) => c.bookingId))];
  const byId = new Map(getBookingsByIds(sql, ids).map((b) => [b.bookingId, b] as const));
  const closed = getClosedDate(sql, date);
  const schedule = buildScheduleSnapshot(date, listRooms(sql), claims, byId, closedByFor(date, closed !== null), audience);
  return { schedule, closed };
}

/** Public day grid: no bookingId, PENDING shown as BOOKED (NFR06). */
export function getPublicSchedule(deps: ServiceDeps, rawDate: unknown): PublicScheduleResult {
  const date = requireDate(rawDate);
  return inReadTransaction(deps.storage, (sql) => {
    const { schedule, closed } = snapshotFor(sql, date, 'PUBLIC');
    return { schedule, closedLabel: closed ? closed.reason : null };
  });
}

function callQueue(sql: SqlStorage, now: InstantMs): Booking[] {
  return listCallQueueCandidates(sql, now + minutes(BOOKING_RULES.callQueueLeadMinutes)).filter((b) => isInCallQueue(b, now));
}

function counts(deps: ServiceDeps, sql: SqlStorage, viewer: Viewer, now: InstantMs): ScheduleCounts {
  const unread = deps.extensions.unreadCount?.(sql, viewer) ?? { unreadCount: 0, unreadCapped: false };
  return {
    callQueue: callQueue(sql, now).length,
    approvalQueue: listPendingApproval(sql).length,
    notificationsUnread: unread.unreadCount,
    notificationsUnreadCapped: unread.unreadCapped,
  };
}

export function getStaffSchedule(deps: ServiceDeps, viewer: Viewer, rawDate: unknown, now: InstantMs): Omit<StaffScheduleResponse, 'serverNow'> {
  const date = requireDate(rawDate);
  return inReadTransaction(deps.storage, (sql) => {
    const { schedule, closed } = snapshotFor(sql, date, 'STAFF');
    const ctx = loadViewContext(sql);
    return {
      schedule,
      closed: closed ? { date: closed.local_date, reason: closed.reason } : null,
      bookings: listBookingsOnDate(sql, date, 'ACTIVE').map((b) => toStaffBookingView(b, ctx)),
      counts: counts(deps, sql, viewer, now),
    };
  });
}

export function getWorkQueues(deps: ServiceDeps, actor: Actor, now: InstantMs): Omit<WorkQueuesResponse, 'serverNow'> {
  return inReadTransaction(deps.storage, (sql) => {
    const ctx = loadViewContext(sql);
    const isClosed = closedDatePredicate(allClosedDateValues(sql));
    const calls: CallQueueEntry[] = callQueue(sql, now).map((b) => ({ ...toStaffBookingView(b, ctx), releasable: isReleasable(b, now) }));
    const approvals: ApprovalQueueEntry[] = listPendingApproval(sql).map((b) => ({
      ...toStaffBookingView(b, ctx),
      overdue: isApprovalOverdue(b, now, isClosed),
      businessMinutesWaiting: businessMinutesBetween(b.createdAt, now, isClosed),
      allowedActions: allowedActions(b, now, actor),
    }));
    return { callQueue: calls, approvalQueue: approvals };
  });
}

const CUSTOMER_QUERY_MIN = 2;
const CUSTOMER_QUERY_MAX = 60;
const CUSTOMER_SUGGESTIONS = 8;

/**
 * Past customers for the staff "ชื่อผู้จอง" suggestions: name contains q, or (q has 3+ digits) phone contains those digits.
 * Staff-only (the caller resolves the session). q shorter than 2 characters returns nothing; longer than 60 is cut.
 */
export function searchCustomers(deps: ServiceDeps, rawQ: unknown): CustomerSuggestion[] {
  const q = (typeof rawQ === 'string' ? rawQ : '').trim().slice(0, CUSTOMER_QUERY_MAX);
  if (q.length < CUSTOMER_QUERY_MIN) return [];
  const digits = q.replace(/\D/g, '');
  return inReadTransaction(deps.storage, (sql) =>
    searchCustomerRows(sql, q, digits.length >= 3 ? digits : null, CUSTOMER_SUGGESTIONS).map((r) => ({
      customerName: r.customer_name,
      phone: r.phone,
      lineContact: r.line_contact,
      bookings: r.bookings,
      lastBookedAt: r.last_at,
    })));
}

export function getBookingDetail(deps: ServiceDeps, actor: Actor, bookingId: number, now: InstantMs): Omit<BookingDetailResponse, 'serverNow'> {
  return inReadTransaction(deps.storage, (sql) => {
    const b = getBooking(sql, bookingId);
    if (!b) throw new DomainException({ code: 'NOT_FOUND' });
    const ctx = loadViewContext(sql);
    return {
      booking: toStaffBookingView(b, ctx),
      events: listEventsByBooking(sql, bookingId).map((e) => toEventView(e, ctx)),
      allowedActions: allowedActions(b, now, actor),
    };
  });
}

/**
 * Public status lookup (AC-02): both publicRef and the last 4 phone digits must match. A missing ref and a
 * wrong phone give the same NOT_FOUND, so the response never says whether a ref exists.
 */
export function lookupBooking(deps: ServiceDeps, body: unknown): StaffBookingView {
  const input = validateLookupRequest(body);
  if (!input.ok) throw new DomainException(input.error);
  return inReadTransaction(deps.storage, (sql) => {
    const b = getBookingByPublicRef(sql, input.value.publicRef);
    const match = b !== null && matchesPhoneLast4(b.phone, input.value.phoneLast4);
    if (!b || !match) throw new DomainException({ code: 'NOT_FOUND' });
    return toStaffBookingView(b, loadViewContext(sql));
  });
}

function toClosedDateView(row: ClosedDateRow, ctx: ViewContext): ClosedDateView {
  return {
    date: row.local_date,
    reason: row.reason,
    createdBy: { staffId: row.created_by, displayName: ctx.staffNames.get(row.created_by) ?? row.created_by },
    createdAt: row.created_at_utc,
  };
}

export function listClosedDates(deps: ServiceDeps, rawFrom: unknown, rawTo: unknown): ClosedDateView[] {
  const from = rawFrom === undefined || rawFrom === null || rawFrom === '' ? null : requireDate(rawFrom);
  const to = rawTo === undefined || rawTo === null || rawTo === '' ? null : requireDate(rawTo);
  return inReadTransaction(deps.storage, (sql) => {
    const ctx = loadViewContext(sql);
    return listClosedDateRows(sql, from, to).map((r) => toClosedDateView(r, ctx));
  });
}

export function closedDateViewOf(sql: SqlStorage, date: LocalDate): ClosedDateView | null {
  const row = getClosedDate(sql, date);
  return row ? toClosedDateView(row, loadViewContext(sql)) : null;
}

export function affectedBookings(sql: SqlStorage, date: LocalDate): StaffBookingView[] {
  const ctx = loadViewContext(sql);
  return listBookingsOnDate(sql, date, 'ACTIVE').map((b) => toStaffBookingView(b, ctx));
}

export function getClosedDateImpact(deps: ServiceDeps, rawDate: unknown): StaffBookingView[] {
  const date = requireDate(rawDate);
  return inReadTransaction(deps.storage, (sql) => affectedBookings(sql, date));
}
