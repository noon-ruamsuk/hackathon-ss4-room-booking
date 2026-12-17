// State transition guards (docs/domain-contract.md §2.4 transitions.ts). Each guard checks its
// conditions in the documented order and returns the first failure. Services call the same guards
// inside the transaction; allowedActions() calls them with serverNow for the UI.
import { BOOKING_RULES, type BookingRules } from './config.ts';
import { fail, fieldError, ok, type FieldErrors, type Result } from './errors.ts';
import { ruleContextFor, slotErrorDetails, type ValidationContext } from './booking-rules.ts';
import type { ReasonCode } from './reason-codes.ts';
import { firstSlotReason } from './rule-checks.ts';
import { expandSlots } from './slots.ts';
import { daysBetween, isValidLocalDate, isValidLocalTime, minutes, todayOf, toInstant, toIso } from './time.ts';
import {
  RELEASE_REASONS, STAFF_CANCEL_REASONS, APPROVAL_DECISIONS,
  type Actor, type AllowedAction, type AllowedActions, type Approval, type ApprovalDecision, type Booking,
  type Confirmation, type InstantMs, type LocalDate, type NoticeClass, type PlannedSlot, type ReleaseReason,
  type SlotClaim, type SlotRequest, type StaffCancelReason,
} from './types.ts';

const APPROVAL_PENDING = { reason: 'APPROVAL_PENDING' } as const;

/**
 * BR13/BR15/BR16: requestedAt <= originalStart - 240 min -> NORMAL, otherwise SHORT_NOTICE.
 * requestedAt is the server time the request was received (H15).
 */
export function classifyNotice(originalStart: InstantMs, requestedAt: InstantMs, cfg: BookingRules = BOOKING_RULES): NoticeClass {
  return requestedAt <= originalStart - minutes(cfg.shortNoticeMinutes) ? 'NORMAL' : 'SHORT_NOTICE';
}

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

function reasonField<T extends string>(list: readonly T[], value: unknown): Result<T> {
  if (value === undefined || value === null || value === '') return { ok: false, error: { code: 'REQUIRED_FIELD', fieldErrors: { reasonCode: 'REQUIRED_FIELD' } } };
  if (!isOneOf(list, value)) return { ok: false, error: { code: 'INVALID_FIELD', fieldErrors: { reasonCode: 'INVALID_FIELD' } } };
  return ok(value);
}

/** State + time part of cancel (no reason). */
function cancelState(b: Booking, now: InstantMs): Result<null> {
  if (b.status.lifecycle !== 'ACTIVE') return fail('INVALID_STATE');
  if (!(now < b.startsAt)) return fail('ALREADY_STARTED'); // H12
  return ok(null);
}

/**
 * ACTIVE else INVALID_STATE · now < startsAt else ALREADY_STARTED (H12) ·
 * reason required (REQUIRED_FIELD) and in CANCEL_REASONS minus SHOP_REJECTED (INVALID_FIELD). SHOP_CLOSED is allowed (H20).
 */
export function checkCancel(b: Booking, now: InstantMs, reason: unknown, cfg: BookingRules = BOOKING_RULES): Result<{ noticeClass: NoticeClass; reason: StaffCancelReason }> {
  const state = cancelState(b, now);
  if (!state.ok) return state;
  const r = reasonField(STAFF_CANCEL_REASONS, reason);
  if (!r.ok) return r;
  return ok({ noticeClass: classifyNotice(b.startsAt, now, cfg), reason: r.value });
}

/** H11/H17: PENDING stays PENDING · new date > 30 days ahead -> PENDING · otherwise unchanged. */
export function approvalAfterReschedule(current: Approval, newDaysAhead: number, cfg: BookingRules = BOOKING_RULES): Approval {
  if (current === 'PENDING') return 'PENDING';
  if (newDaysAhead > cfg.approvalRequiredBeyondDays) return 'PENDING';
  return current;
}

function rescheduleState(b: Booking, now: InstantMs): Result<null> {
  if (b.status.lifecycle !== 'ACTIVE' || b.status.arrival !== 'NOT_ARRIVED') return fail('INVALID_STATE');
  if (!(now < b.startsAt)) return fail('ALREADY_STARTED'); // H12
  return ok(null);
}

export interface ReschedulePlan {
  next: { roomId: string; localDate: LocalDate; startsAt: InstantMs; endsAt: InstantMs; slots: PlannedSlot[] };
  noticeClass: NoticeClass; // from the ORIGINAL start (BR15/BR16)
  approval: Approval;
  confirmation: Confirmation; // unchanged (H17)
}

/**
 * ACTIVE + NOT_ARRIVED else INVALID_STATE · now < startsAt else ALREADY_STARTED · field format (REQUIRED_FIELD/INVALID_FIELD) ·
 * same room and times -> NO_CHANGE · slot rules with channel STAFF, ignoring the booking's own claims.
 * `ctx.channel` is forced to STAFF (reschedule is a staff-only action, BR12).
 */
export function planReschedule(b: Booking, req: SlotRequest, ctx: Omit<ValidationContext, 'channel' | 'ignoreBookingId'>): Result<ReschedulePlan> {
  const cfg = ctx.cfg ?? BOOKING_RULES;
  const state = rescheduleState(b, ctx.now);
  if (!state.ok) return state;

  const errors: FieldErrors = {};
  if (!req.roomId) errors.roomId = 'REQUIRED_FIELD';
  else if (!ctx.rooms.some((r) => r.roomId === req.roomId)) errors.roomId = 'INVALID_FIELD';
  if (!req.date) errors.date = 'REQUIRED_FIELD';
  else if (!isValidLocalDate(req.date)) errors.date = 'INVALID_FIELD';
  if (!req.start) errors.start = 'REQUIRED_FIELD';
  else if (!isValidLocalTime(req.start)) errors.start = 'INVALID_FIELD';
  if (!req.end) errors.end = 'REQUIRED_FIELD';
  else if (!isValidLocalTime(req.end)) errors.end = 'INVALID_FIELD';
  const fieldErr = fieldError(errors);
  if (fieldErr) return { ok: false, error: fieldErr };

  const startsAt = toInstant(req.date, req.start, cfg);
  const endsAt = toInstant(req.date, req.end, cfg);
  if (req.roomId === b.roomId && startsAt === b.startsAt && endsAt === b.endsAt) return fail('NO_CHANGE');

  const rule = ruleContextFor(req.roomId, { ...ctx, channel: 'STAFF', ignoreBookingId: b.bookingId });
  const reason = firstSlotReason(req.date, req.start, req.end, rule);
  if (reason) return fail(reason, slotErrorDetails(reason, 'STAFF', cfg));

  const newDaysAhead = daysBetween(todayOf(ctx.now, cfg), req.date);
  return ok({
    next: { roomId: req.roomId, localDate: req.date, startsAt, endsAt, slots: expandSlots(startsAt, endsAt, cfg) },
    noticeClass: classifyNotice(b.startsAt, ctx.now, cfg),
    approval: approvalAfterReschedule(b.status.approval, newDaysAhead, cfg),
    confirmation: b.status.confirmation,
  });
}

/** Approval is an owner-only action (BR09, FR11). Checked before state, like the API's requireRole. */
export function checkApprovalPermission(actor: Actor): Result<null> {
  return actor.kind === 'STAFF' && actor.role === 'OWNER' ? ok(null) : fail('FORBIDDEN');
}

/**
 * ACTIVE + PENDING else INVALID_STATE · now < startsAt else ALREADY_STARTED (H17: after start use release).
 * With a decision: must be APPROVED or REJECTED (REQUIRED_FIELD / INVALID_FIELD on `decision`).
 * APPROVED keeps confirmation; REJECTED -> CANCELLED + SHOP_REJECTED and frees the claims.
 */
export function checkApproval(b: Booking, now: InstantMs, decision?: unknown): Result<{ decision: ApprovalDecision | null }> {
  if (b.status.lifecycle !== 'ACTIVE' || b.status.approval !== 'PENDING') return fail('INVALID_STATE');
  if (!(now < b.startsAt)) return fail('ALREADY_STARTED');
  if (decision === undefined) return ok({ decision: null });
  if (decision === null || decision === '') return { ok: false, error: { code: 'REQUIRED_FIELD', fieldErrors: { decision: 'REQUIRED_FIELD' } } };
  if (!isOneOf(APPROVAL_DECISIONS, decision)) return { ok: false, error: { code: 'INVALID_FIELD', fieldErrors: { decision: 'INVALID_FIELD' } } };
  return ok({ decision });
}

/**
 * ACTIVE + UNCONFIRMED else INVALID_STATE · approval PENDING -> INVALID_STATE{reason:'APPROVAL_PENDING'} (H19) ·
 * now < endsAt else INVALID_STATE · not arrived and now >= startsAt + 30 -> INVALID_STATE{reason:'NO_SHOW_OVERDUE'}
 * (the booking is overdue: staff check the customer in or release the room instead).
 */
export function checkConfirm(b: Booking, now: InstantMs, cfg: BookingRules = BOOKING_RULES): Result<null> {
  if (b.status.lifecycle !== 'ACTIVE' || b.status.confirmation !== 'UNCONFIRMED') return fail('INVALID_STATE');
  if (b.status.approval === 'PENDING') return fail('INVALID_STATE', { ...APPROVAL_PENDING });
  if (!(now < b.endsAt)) return fail('INVALID_STATE');
  if (b.status.arrival === 'NOT_ARRIVED' && now >= releaseEligibleAt(b, cfg)) return fail('INVALID_STATE', { reason: 'NO_SHOW_OVERDUE' });
  return ok(null);
}

/** The check-in window [startsAt - 30 min, endsAt) (H18). */
export function checkInWindow(b: Pick<Booking, 'startsAt' | 'endsAt'>, cfg: BookingRules = BOOKING_RULES): { opensAt: InstantMs; closesAt: InstantMs } {
  return { opensAt: b.startsAt - minutes(cfg.checkInOpensMinutesBeforeStart), closesAt: b.endsAt };
}

/**
 * ACTIVE + NOT_ARRIVED else INVALID_STATE · approval PENDING -> INVALID_STATE{reason:'APPROVAL_PENDING'} ·
 * startsAt - 30 <= now < endsAt else OUTSIDE_CHECK_IN_WINDOW{opensAt, closesAt} (H18). Confirmation is not changed (H16).
 */
export function checkCheckIn(b: Booking, now: InstantMs, cfg: BookingRules = BOOKING_RULES): Result<null> {
  if (b.status.lifecycle !== 'ACTIVE' || b.status.arrival !== 'NOT_ARRIVED') return fail('INVALID_STATE');
  if (b.status.approval === 'PENDING') return fail('INVALID_STATE', { ...APPROVAL_PENDING });
  const w = checkInWindow(b, cfg);
  if (!(w.opensAt <= now && now < w.closesAt)) return fail('OUTSIDE_CHECK_IN_WINDOW', { opensAt: toIso(w.opensAt), closesAt: toIso(w.closesAt) });
  return ok(null);
}

/** When a no-show may be released: startsAt + 30 min (BR18). */
export function releaseEligibleAt(b: Pick<Booking, 'startsAt'>, cfg: BookingRules = BOOKING_RULES): InstantMs {
  return b.startsAt + minutes(cfg.noShowReleaseAfterMinutes);
}

/**
 * ACTIVE + NOT_ARRIVED else INVALID_STATE · now >= startsAt + 30 else RELEASE_TOO_EARLY{eligibleAt} ·
 * ignores confirmation and approval (H4). With a reason: REQUIRED_FIELD / INVALID_FIELD on `reasonCode`.
 */
export function checkRelease(b: Booking, now: InstantMs, reason?: unknown, cfg: BookingRules = BOOKING_RULES): Result<{ reason: ReleaseReason | null }> {
  if (b.status.lifecycle !== 'ACTIVE' || b.status.arrival !== 'NOT_ARRIVED') return fail('INVALID_STATE');
  const eligibleAt = releaseEligibleAt(b, cfg);
  if (now < eligibleAt) return fail('RELEASE_TOO_EARLY', { eligibleAt: toIso(eligibleAt) });
  if (reason === undefined) return ok({ reason: null });
  const r = reasonField(RELEASE_REASONS, reason);
  if (!r.ok) return r;
  return ok({ reason: r.value });
}

/** H5: a no-show release frees every claim (USE + CLEANING); keyed off config, not ids. */
export function claimsReleasedOnNoShow(claims: readonly SlotClaim[], cfg: BookingRules = BOOKING_RULES): SlotClaim[] {
  return cfg.noShowReleasesCleaning ? [...claims] : claims.filter((c) => c.kind === 'USE');
}

function toAllowed(r: Result<unknown>): AllowedAction {
  return r.ok ? { allowed: true, reason: null } : { allowed: false, reason: r.error.code as ReasonCode };
}

/**
 * allowedActions for booking detail (§2.6), computed with the same guards the services use.
 * Reasons/time-dependent fields only; reason codes for cancel/release are validated at submit time.
 */
export function allowedActions(b: Booking, now: InstantMs, actor: Actor, cfg: BookingRules = BOOKING_RULES): AllowedActions {
  const permission = checkApprovalPermission(actor);
  return {
    cancel: toAllowed(cancelState(b, now)),
    reschedule: toAllowed(rescheduleState(b, now)),
    confirm: toAllowed(checkConfirm(b, now, cfg)),
    checkIn: toAllowed(checkCheckIn(b, now, cfg)),
    release: toAllowed(checkRelease(b, now, undefined, cfg)),
    approve: toAllowed(permission.ok ? checkApproval(b, now) : permission),
  };
}
