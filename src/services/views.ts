// Staff-facing views (contracts). Public projections are made from these in src/api/projections.ts (NFR06).
import type { BookingChange, BookingEventView, StaffBookingView, StaffRef } from '../contracts/api-types.ts';
import { isOverCapacity } from '../domain/booking-rules.ts';
import { localTimeOf, toIso } from '../domain/time.ts';
import type { Booking, CancelReason, EventAction, NoticeClass, ReleaseReason, Room } from '../domain/types.ts';
import type { BookingEventRow } from '../data/repos/booking-events.ts';
import { listRooms } from '../data/repos/rooms.ts';
import { staffDisplayNames } from '../data/repos/staff.ts';

export interface ViewContext {
  rooms: Map<string, Room>;
  staffNames: Map<string, string>;
}

export function loadViewContext(sql: SqlStorage): ViewContext {
  return { rooms: new Map(listRooms(sql).map((r) => [r.roomId, r])), staffNames: staffDisplayNames(sql) };
}

function staffRef(ctx: ViewContext, staffId: string | null): StaffRef | null {
  if (staffId === null) return null;
  return { staffId, displayName: ctx.staffNames.get(staffId) ?? staffId };
}

export function toStaffBookingView(b: Booking, ctx: ViewContext): StaffBookingView {
  const room = ctx.rooms.get(b.roomId);
  return {
    bookingId: b.bookingId,
    publicRef: b.publicRef,
    roomId: b.roomId,
    roomName: room?.displayName ?? b.roomId,
    date: b.localDate,
    start: localTimeOf(b.startsAt),
    end: localTimeOf(b.endsAt),
    startsAt: toIso(b.startsAt),
    endsAt: toIso(b.endsAt),
    customerName: b.customerName,
    phone: b.phone,
    lineContact: b.lineContact,
    notes: b.notes,
    partySize: b.partySize,
    capacityWarning: isOverCapacity(room, b.partySize),
    source: b.source,
    status: { ...b.status },
    version: b.version,
    createdAt: toIso(b.createdAt),
    updatedAt: toIso(b.updatedAt),
    createdBy: staffRef(ctx, b.createdBy),
  };
}

export function bookingChangeOf(b: Booking): BookingChange {
  return { roomId: b.roomId, date: b.localDate, start: localTimeOf(b.startsAt), end: localTimeOf(b.endsAt), approval: b.status.approval };
}

export function toEventView(row: BookingEventRow, ctx: ViewContext): BookingEventView {
  const actorType = row.actor_type as BookingEventView['actor']['type'];
  return {
    eventId: row.event_id,
    action: row.action as EventAction,
    reasonCode: row.reason_code as CancelReason | ReleaseReason | null,
    noticeClass: row.notice_class as NoticeClass | null,
    requestedAt: row.requested_at_utc,
    recordedAt: row.recorded_at_utc,
    actor: { type: actorType, staff: staffRef(ctx, row.actor_ref) },
    changes: row.changes_json === null ? null : (JSON.parse(row.changes_json) as BookingEventView['changes']),
  };
}
