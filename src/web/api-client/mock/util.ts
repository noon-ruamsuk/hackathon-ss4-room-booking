// DEV-ONLY MOCK helpers: responses, projections, route table.
import { BOOKING_RULES, closedDatePredicate, toIso, type Booking, type ReasonCode } from '../../../domain/index.ts';
import type { PublicBookingView, StaffBookingView } from '../../../contracts/api-types.ts';
import { ROOMS, db, isoNow, timeOf, type MockDb } from './db.ts';

export interface MockReq {
  method: string;
  path: string;
  query: URLSearchParams;
  params: Record<string, string>;
  body: unknown;
  idempotencyKey: string | null;
}
export interface MockRes {
  status: number;
  body?: unknown;
}
export type Handler = (req: MockReq) => MockRes;
export interface MockRoute {
  method: string;
  pattern: string;
  handler: Handler;
}

export function json(status: number, body: Record<string, unknown> = {}): MockRes {
  return { status, body: { serverNow: isoNow(), ...body } };
}
export function err(status: number, code: ReasonCode, extra: { fieldErrors?: unknown; details?: unknown } = {}): MockRes {
  return { status, body: { serverNow: isoNow(), error: { code, ...extra } } };
}
export const STATUS_OF: Partial<Record<ReasonCode, number>> = {
  REQUIRED_FIELD: 400, INVALID_PHONE: 400, INVALID_PARTY_SIZE: 400, INVALID_FIELD: 400,
  SLOT_CONFLICT: 409, STALE_VERSION: 409, INVALID_STATE: 409, IDEMPOTENCY_KEY_REUSED: 409,
  UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, RATE_LIMITED: 429, SERVER_ERROR: 500,
};
export function domainErr(e: { code: ReasonCode; fieldErrors?: unknown; details?: unknown }): MockRes {
  const extra: { fieldErrors?: unknown; details?: unknown } = {};
  if (e.fieldErrors) extra.fieldErrors = e.fieldErrors;
  if (e.details) extra.details = e.details;
  return err(STATUS_OF[e.code] ?? 422, e.code, extra);
}

export function roomName(roomId: string): string {
  return ROOMS.find((r) => r.roomId === roomId)?.displayName ?? roomId;
}

export function staffView(b: Booking, d: MockDb = db()): StaffBookingView {
  const room = ROOMS.find((r) => r.roomId === b.roomId);
  const creator = b.createdBy ? d.staff.find((s) => s.staffId === b.createdBy) : null;
  return {
    bookingId: b.bookingId,
    publicRef: b.publicRef,
    roomId: b.roomId,
    roomName: roomName(b.roomId),
    date: b.localDate,
    start: timeOf(b.startsAt),
    end: timeOf(b.endsAt),
    startsAt: toIso(b.startsAt),
    endsAt: toIso(b.endsAt),
    customerName: b.customerName,
    phone: b.phone,
    lineContact: b.lineContact,
    notes: b.notes,
    partySize: b.partySize,
    capacityWarning: room?.capacity != null && b.partySize > room.capacity,
    source: b.source,
    status: { ...b.status },
    version: b.version,
    createdAt: toIso(b.createdAt),
    updatedAt: toIso(b.updatedAt),
    createdBy: creator ? { staffId: creator.staffId, displayName: creator.displayName } : null,
  };
}

export function maskName(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((w) => `${w.slice(0, 1)}***`).join(' ');
}

export function publicView(b: Booking): PublicBookingView {
  return {
    publicRef: b.publicRef,
    roomId: b.roomId,
    roomName: roomName(b.roomId),
    date: b.localDate,
    start: timeOf(b.startsAt),
    end: timeOf(b.endsAt),
    partySize: b.partySize,
    customerNameMasked: maskName(b.customerName),
    status: { lifecycle: b.status.lifecycle, approval: b.status.approval, confirmation: b.status.confirmation },
  };
}

export function isClosed(d: MockDb) {
  return closedDatePredicate(d.closedDates.map((c) => c.date));
}

export const RULES = BOOKING_RULES;
