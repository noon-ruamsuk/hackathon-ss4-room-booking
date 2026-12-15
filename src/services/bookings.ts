// Booking commands (docs/domain-contract.md §2.7). Each command is ONE transactionSync with no await inside,
// runs every rule with now = receivedAt (H15), and records its event through the core event bus.
import type { BookingMutationResponse, StaffBookingView } from '../contracts/api-types.ts';
import { publicRefFromRandom, validateBookingRequest, type ValidationContext } from '../domain/booking-rules.ts';
import { DomainException, fieldError, type DomainError, type FieldReason } from '../domain/errors.ts';
import { diffClaims, findConflicts } from '../domain/slots.ts';
import { localTimeOf } from '../domain/time.ts';
import {
  checkApproval, checkApprovalPermission, checkCancel, checkCheckIn, checkConfirm, checkRelease, claimsReleasedOnNoShow,
  planReschedule,
} from '../domain/transitions.ts';
import {
  STAFF_SOURCES, type Actor, type Booking, type BookingSource, type EventAction, type InstantMs, type NoticeClass,
  type PlannedSlot, type SlotClaim, type SlotRequest,
} from '../domain/types.ts';
import {
  getBooking, insertBooking, publicRefExists, updateWithVersion, type BookingPatch,
} from '../data/repos/bookings.ts';
import { getBookingEvent } from '../data/repos/booking-events.ts';
import {
  claimsByBooking, claimsInRoom, deleteClaims, deleteClaimsByBooking, insertClaims, retypeClaims,
} from '../data/repos/claims.ts';
import { isClosedDate } from '../data/repos/closed-dates.ts';
import { findRequest, insertRequest } from '../data/repos/requests.ts';
import { listRooms } from '../data/repos/rooms.ts';
import { inWriteTransaction } from '../data/transaction.ts';
import type { ServiceDeps } from './deps.ts';
import { recordBookingEvent } from './events.ts';
import { bookingChangeOf, loadViewContext, toEventView, toStaffBookingView, type ViewContext } from './views.ts';

export type StaffActor = Extract<Actor, { kind: 'STAFF' }>;

function fail(error: DomainError): never {
  throw new DomainException(error);
}

/** Idempotency scope (§2.6): web keys are global, staff keys are per account. */
export function idempotencyScope(actor: Actor): string {
  return actor.kind === 'STAFF' ? `STAFF:${actor.staffId}:create` : 'WEB:create';
}

/** SHA-256 of the request body, hex. Computed before the transaction (crypto.subtle is async). */
export async function hashPayload(body: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(body ?? null));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

function slotRange(slots: readonly PlannedSlot[]): { from: InstantMs; to: InstantMs } {
  const starts = slots.map((s) => s.slotStart);
  return { from: Math.min(...starts), to: Math.max(...starts) };
}

function conflictError(conflicts: readonly SlotClaim[]): DomainError {
  const conflictingSlots = [...new Set(conflicts.map((c) => localTimeOf(c.slotStart)))];
  return { code: 'SLOT_CONFLICT', details: { conflictingSlots } };
}

function newPublicRef(sql: SqlStorage, random: (n: number) => Uint8Array): string {
  for (let i = 0; i < 8; i++) {
    const ref = publicRefFromRandom(random(16));
    if (!publicRefExists(sql, ref)) return ref;
  }
  throw new Error('could not generate a unique publicRef');
}

function validationContext(sql: SqlStorage, now: InstantMs, actor: Actor): ValidationContext {
  const base: ValidationContext = {
    now,
    channel: actor.kind === 'STAFF' ? 'STAFF' : 'WEB',
    rooms: listRooms(sql),
    isClosedDate: (d) => isClosedDate(sql, d),
    conflicts: { kind: 'none' }, // checked below against the DB inside this transaction
  };
  return actor.kind === 'STAFF' ? { ...base, extraAllowedKeys: ['source'] } : base;
}

/** Staff create needs a STAFF_* source; WEB can never be chosen by a client (AC-04). */
function staffSource(body: unknown): { source: BookingSource | null; error: FieldReason | null } {
  const raw = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['source'] : undefined;
  if (raw === undefined || raw === null || raw === '') return { source: null, error: 'REQUIRED_FIELD' };
  if (typeof raw !== 'string' || !(STAFF_SOURCES as readonly string[]).includes(raw)) return { source: null, error: 'INVALID_FIELD' };
  return { source: raw as BookingSource, error: null };
}

export interface CreateBookingInput {
  actor: Actor;
  idempotencyKey: string;
  payloadHash: string;
  body: unknown;
  receivedAt: InstantMs;
}

export interface CreateBookingResult {
  booking: StaffBookingView;
  capacityWarning: boolean;
  replayed: boolean;
}

export function createBooking(deps: ServiceDeps, input: CreateBookingInput): CreateBookingResult {
  const { actor, receivedAt: now } = input;
  const scope = idempotencyScope(actor);
  return inWriteTransaction(deps.storage, (sql) => {
    const prior = findRequest(sql, scope, input.idempotencyKey);
    if (prior) {
      if (prior.payload_hash !== input.payloadHash) fail({ code: 'IDEMPOTENCY_KEY_REUSED' });
      const existing = getBooking(sql, prior.booking_id as number) as Booking;
      const view = toStaffBookingView(existing, loadViewContext(sql));
      return { booking: view, capacityWarning: view.capacityWarning, replayed: true };
    }

    const ctx = validationContext(sql, now, actor);
    let source: BookingSource = 'WEB';
    let sourceError: FieldReason | null = null;
    if (actor.kind === 'STAFF') {
      const s = staffSource(input.body);
      sourceError = s.error;
      if (s.source) source = s.source;
    }
    const v = validateBookingRequest(input.body, ctx);
    if (!v.ok) {
      if (sourceError && v.error.fieldErrors) {
        const merged = fieldError({ ...v.error.fieldErrors, source: sourceError }, v.error.details);
        fail(merged ?? v.error);
      }
      fail(v.error);
    }
    if (sourceError) fail(fieldError({ source: sourceError }) as DomainError);
    const value = v.value;

    const range = slotRange(value.slots);
    const conflicts = findConflicts(value.slots, claimsInRoom(sql, value.roomId, range.from, range.to), null);
    if (conflicts.length > 0) fail(conflictError(conflicts));

    const bookingId = insertBooking(sql, {
      publicRef: newPublicRef(sql, deps.random),
      roomId: value.roomId,
      startsAt: value.startsAt,
      endsAt: value.endsAt,
      localDate: value.localDate,
      customerName: value.customerName,
      phone: value.phone,
      partySize: value.partySize,
      lineContact: value.lineContact,
      notes: value.notes,
      source,
      approval: value.approval,
      createdAt: now,
      createdBy: actor.kind === 'STAFF' ? actor.staffId : null,
    });
    insertClaims(sql, value.roomId, bookingId, value.slots); // PK is the second line of defence
    deps.faults.hit('afterClaimsWritten');

    const after = getBooking(sql, bookingId) as Booking;
    recordBookingEvent(sql, deps.events, {
      action: 'CREATED', actor, before: null, after, reasonCode: null, noticeClass: null,
      requestedAt: now, recordedAt: deps.clock.now(), changes: null,
    });
    insertRequest(sql, scope, input.idempotencyKey, input.payloadHash, bookingId, now);
    deps.faults.hit('beforeCommit');
    return { booking: toStaffBookingView(after, loadViewContext(sql)), capacityWarning: value.capacityWarning, replayed: false };
  });
}

// ---------------------------------------------------------------------------------------------
// Mutations of an existing booking
// ---------------------------------------------------------------------------------------------

export const BOOKING_OPERATIONS = ['approval', 'confirmation', 'check-in', 'reschedule', 'cancel', 'release'] as const;
export type BookingOperation = (typeof BOOKING_OPERATIONS)[number];

export type MutationResult = Omit<BookingMutationResponse, 'serverNow'>;

export interface MutationInput {
  actor: StaffActor;
  bookingId: number;
  body: unknown;
  receivedAt: InstantMs;
  /** Optional Idempotency-Key (§2.6): a resend with the same key + body returns the first answer, replayed. */
  request?: { key: string; payloadHash: string } | null;
}

/** Staff mutation keys are per account, operation and booking. */
export function mutationScope(actor: StaffActor, op: BookingOperation, bookingId: number): string {
  return `STAFF:${actor.staffId}:${op}:${bookingId}`;
}

function bodyOf(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function expectedVersionOf(body: Record<string, unknown>): number {
  const v = body['expectedVersion'];
  if (v === undefined || v === null || v === '') fail({ code: 'REQUIRED_FIELD', fieldErrors: { expectedVersion: 'REQUIRED_FIELD' } });
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) fail({ code: 'INVALID_FIELD', fieldErrors: { expectedVersion: 'INVALID_FIELD' } });
  return v;
}

/** NOT_FOUND, then STALE_VERSION with the current view (IT03). */
function loadForUpdate(sql: SqlStorage, ctx: ViewContext, bookingId: number, expectedVersion: number): Booking {
  const b = getBooking(sql, bookingId);
  if (!b) fail({ code: 'NOT_FOUND' });
  if (b.version !== expectedVersion) fail({ code: 'STALE_VERSION', details: { current: toStaffBookingView(b, ctx) } });
  return b;
}

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: DomainError }): T {
  if (!r.ok) fail(r.error);
  return r.value;
}

interface Finish {
  action: EventAction;
  reasonCode: string | null;
  noticeClass: NoticeClass | null;
  changes: unknown;
}

function finish(deps: ServiceDeps, sql: SqlStorage, ctx: ViewContext, input: MutationInput & { op: BookingOperation }, before: Booking, f: Finish): MutationResult {
  const after = getBooking(sql, before.bookingId) as Booking;
  const eventId = recordBookingEvent(sql, deps.events, {
    action: f.action, actor: input.actor, before, after, reasonCode: f.reasonCode, noticeClass: f.noticeClass,
    requestedAt: input.receivedAt, recordedAt: deps.clock.now(), changes: f.changes,
  });
  if (input.request) {
    insertRequest(sql, mutationScope(input.actor, input.op, before.bookingId), input.request.key, input.request.payloadHash, before.bookingId, input.receivedAt, eventId);
  }
  deps.faults.hit('beforeCommit');
  const event = toEventView(getBookingEvent(sql, eventId) as NonNullable<ReturnType<typeof getBookingEvent>>, ctx);
  const result: MutationResult = { booking: toStaffBookingView(after, ctx), event, replayed: false };
  if (f.noticeClass !== null) result.noticeClass = f.noticeClass;
  return result;
}

/** The first answer of a staff mutation, rebuilt from its stored event (current booking state). */
function replayMutation(sql: SqlStorage, ctx: ViewContext, scope: string, req: { key: string; payloadHash: string }): MutationResult | null {
  const prior = findRequest(sql, scope, req.key);
  if (!prior) return null;
  if (prior.payload_hash !== req.payloadHash) fail({ code: 'IDEMPOTENCY_KEY_REUSED' });
  const booking = getBooking(sql, prior.booking_id as number) as Booking;
  const row = prior.event_id === null ? null : getBookingEvent(sql, prior.event_id);
  if (!row) fail({ code: 'IDEMPOTENCY_KEY_REUSED' }); // a create key sent to a mutation route
  const event = toEventView(row, ctx);
  const result: MutationResult = { booking: toStaffBookingView(booking, ctx), event, replayed: true };
  if (event.noticeClass !== null) result.noticeClass = event.noticeClass;
  return result;
}

export function mutateBooking(deps: ServiceDeps, op: BookingOperation, mutation: MutationInput): MutationResult {
  const input = { ...mutation, op };
  const now = input.receivedAt;
  const body = bodyOf(input.body);
  // Owner-only check first, like requireRole('OWNER') before the booking is loaded (AC-03).
  if (op === 'approval') unwrap(checkApprovalPermission(input.actor));
  const expectedVersion = expectedVersionOf(body);

  return inWriteTransaction(deps.storage, (sql) => {
    const ctx = loadViewContext(sql);
    if (input.request) {
      const replayed = replayMutation(sql, ctx, mutationScope(input.actor, op, input.bookingId), input.request);
      if (replayed) return replayed;
    }
    const b = loadForUpdate(sql, ctx, input.bookingId, expectedVersion);
    const update = (patch: BookingPatch) => updateWithVersion(sql, b.bookingId, expectedVersion, patch, now);

    switch (op) {
      case 'approval': {
        const { decision } = unwrap(checkApproval(b, now, body['decision'] ?? null));
        if (decision === 'APPROVED') {
          update({ approval: 'APPROVED' });
          return finish(deps, sql, ctx, input, b, { action: 'APPROVED', reasonCode: null, noticeClass: null, changes: null });
        }
        update({ approval: 'REJECTED', lifecycle: 'CANCELLED' });
        deleteClaimsByBooking(sql, b.bookingId);
        return finish(deps, sql, ctx, input, b, { action: 'REJECTED', reasonCode: 'SHOP_REJECTED', noticeClass: null, changes: null });
      }
      case 'confirmation': {
        unwrap(checkConfirm(b, now));
        update({ confirmation: 'CONFIRMED' });
        return finish(deps, sql, ctx, input, b, { action: 'CONFIRMED', reasonCode: null, noticeClass: null, changes: null });
      }
      case 'check-in': {
        unwrap(checkCheckIn(b, now)); // H16: confirmation unchanged
        update({ arrival: 'CHECKED_IN' });
        return finish(deps, sql, ctx, input, b, { action: 'CHECKED_IN', reasonCode: null, noticeClass: null, changes: null });
      }
      case 'cancel': {
        const { noticeClass, reason } = unwrap(checkCancel(b, now, body['reasonCode'] ?? null));
        update({ lifecycle: 'CANCELLED' });
        deleteClaimsByBooking(sql, b.bookingId); // BR14: only its own slots
        return finish(deps, sql, ctx, input, b, { action: 'CANCELLED', reasonCode: reason, noticeClass, changes: null });
      }
      case 'release': {
        const { reason } = unwrap(checkRelease(b, now, body['reasonCode'] ?? null));
        update({ lifecycle: 'RELEASED_NO_SHOW' });
        deleteClaims(sql, b.bookingId, claimsReleasedOnNoShow(claimsByBooking(sql, b.bookingId))); // H5
        return finish(deps, sql, ctx, input, b, { action: 'RELEASED_NO_SHOW', reasonCode: reason, noticeClass: null, changes: null });
      }
      case 'reschedule': {
        const req: SlotRequest = {
          roomId: body['roomId'] as string,
          date: body['date'] as string,
          start: body['start'] as string,
          end: body['end'] as string,
        };
        const vctx = validationContext(sql, now, input.actor);
        const plan = unwrap(planReschedule(b, req, { now, rooms: vctx.rooms, isClosedDate: vctx.isClosedDate, conflicts: { kind: 'none' } }));
        const current = claimsByBooking(sql, b.bookingId);
        const d = diffClaims(current, plan.next.roomId, plan.next.slots, b.bookingId);
        if (d.add.length > 0) {
          const range = slotRange(d.add);
          const conflicts = findConflicts(d.add, claimsInRoom(sql, plan.next.roomId, range.from, range.to), b.bookingId);
          if (conflicts.length > 0) fail(conflictError(conflicts)); // rollback: the old slots stay (BR17)
        }
        // Immediate FK on claims: delete old -> update booking room -> retype -> insert new (§2.7).
        deleteClaims(sql, b.bookingId, d.release);
        update({
          roomId: plan.next.roomId, startsAt: plan.next.startsAt, endsAt: plan.next.endsAt, localDate: plan.next.localDate,
          approval: plan.approval, // confirmation unchanged (H17)
        });
        retypeClaims(sql, b.bookingId, d.retype);
        insertClaims(sql, plan.next.roomId, b.bookingId, d.add);
        deps.faults.hit('afterClaimsWritten');
        const after = getBooking(sql, b.bookingId) as Booking;
        return finish(deps, sql, ctx, input, b, {
          action: 'RESCHEDULED', reasonCode: null, noticeClass: plan.noticeClass,
          changes: { before: bookingChangeOf(b), after: bookingChangeOf(after) },
        });
      }
    }
  });
}
