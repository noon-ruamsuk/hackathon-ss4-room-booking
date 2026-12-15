// normalizeDraft + validateBookingRequest (docs/domain-contract.md §2.4).
import { BOOKING_RULES, SECURITY_RULES, type BookingRules } from './config.ts';
import { fail, fieldError, ok, type FieldErrors, type Result } from './errors.ts';
import type { ReasonCode } from './reason-codes.ts';
import { firstSlotReason, maxAdvanceDays, type ConflictSource, type RuleContext } from './rule-checks.ts';
import { expandSlots } from './slots.ts';
import { daysBetween, isValidLocalDate, isValidLocalTime, todayOf, toInstant } from './time.ts';
import type { Channel, InstantMs, IsClosedDate, LocalDate, Room, SlotRequest, ValidatedBooking } from './types.ts';

const DRAFT_KEYS = ['roomId', 'date', 'start', 'end', 'customerName', 'phone', 'partySize', 'lineContact', 'notes'] as const;
const PHONE_RE = /^0\d{8,9}$/;
const PARTY_RE = /^\d+$/;

export interface NormalizedDraft {
  roomId: string;
  date: LocalDate;
  start: string; // well-formed, slot minute not yet checked
  end: string;
  customerName: string;
  phone: string; // digits only
  partySize: number;
  lineContact: string | null;
  notes: string | null;
}

export interface NormalizeOptions {
  rooms: readonly Room[];
  /** Extra keys the caller handles itself (e.g. 'source' on the staff route). Any other key is INVALID_FIELD (BR11). */
  extraAllowedKeys?: readonly string[];
  cfg?: BookingRules;
}

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** Strips spaces and '-' then requires ^0\d{8,9}$. Returns the digits, or null when invalid. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/[\s-]/g, '');
  return PHONE_RE.test(digits) ? digits : null;
}

/** Integer 1..maxPartySize from a number or a numeric string. Returns null when invalid. */
export function normalizePartySize(raw: unknown, cfg: BookingRules = BOOKING_RULES): number | null {
  let n: number;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string' && PARTY_RE.test(raw.trim())) n = Number(raw.trim());
  else return null;
  return Number.isInteger(n) && n >= 1 && n <= cfg.maxPartySize ? n : null;
}

function optionalText(raw: unknown, maxLength: number): { value: string | null } | null {
  if (raw === undefined || raw === null) return { value: null };
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null };
  return trimmed.length <= maxLength ? { value: trimmed } : null;
}

/**
 * Validates every field and collects all field errors (AT03). Accepts unknown input so the API can pass
 * the parsed JSON body straight in. Unknown keys -> INVALID_FIELD with details.unknownFields (BR11).
 */
export function normalizeDraft(input: unknown, opts: NormalizeOptions): Result<NormalizedDraft> {
  const cfg = opts.cfg ?? BOOKING_RULES;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return fail('INVALID_FIELD');
  const raw = input as Record<string, unknown>;
  const errors: FieldErrors = {};

  const allowed = new Set<string>([...DRAFT_KEYS, ...(opts.extraAllowedKeys ?? [])]);
  const unknownFields = Object.keys(raw).filter((k) => !allowed.has(k)).sort();

  // roomId
  let roomId = '';
  if (isBlank(raw['roomId'])) errors.roomId = 'REQUIRED_FIELD';
  else if (typeof raw['roomId'] !== 'string' || !opts.rooms.some((r) => r.roomId === raw['roomId'])) errors.roomId = 'INVALID_FIELD';
  else roomId = raw['roomId'];

  // date + times: well-formed only; slot rules run later in rule-checks
  const date = raw['date'];
  if (isBlank(date)) errors.date = 'REQUIRED_FIELD';
  else if (!isValidLocalDate(date)) errors.date = 'INVALID_FIELD';
  const start = raw['start'];
  if (isBlank(start)) errors.start = 'REQUIRED_FIELD';
  else if (!isValidLocalTime(start)) errors.start = 'INVALID_FIELD';
  const end = raw['end'];
  if (isBlank(end)) errors.end = 'REQUIRED_FIELD';
  else if (!isValidLocalTime(end)) errors.end = 'INVALID_FIELD';

  // customerName: trimmed before checking (V-IN1)
  let customerName = '';
  if (isBlank(raw['customerName'])) errors.customerName = 'REQUIRED_FIELD';
  else if (typeof raw['customerName'] !== 'string' || raw['customerName'].trim().length > cfg.nameMaxLength) errors.customerName = 'INVALID_FIELD';
  else customerName = raw['customerName'].trim();

  // phone (V-IN2, V-IN3)
  let phone = '';
  if (isBlank(raw['phone'])) errors.phone = 'REQUIRED_FIELD';
  else {
    const p = normalizePhone(raw['phone']);
    if (p === null) errors.phone = 'INVALID_PHONE';
    else phone = p;
  }

  // partySize (H10)
  let partySize = 0;
  if (isBlank(raw['partySize'])) errors.partySize = 'REQUIRED_FIELD';
  else {
    const n = normalizePartySize(raw['partySize'], cfg);
    if (n === null) errors.partySize = 'INVALID_PARTY_SIZE';
    else partySize = n;
  }

  const line = optionalText(raw['lineContact'], cfg.lineMaxLength);
  if (line === null) errors.lineContact = 'INVALID_FIELD';
  const notes = optionalText(raw['notes'], cfg.notesMaxLength);
  if (notes === null) errors.notes = 'INVALID_FIELD';

  const details = unknownFields.length > 0 ? { unknownFields } : undefined;
  const fieldErr = fieldError(errors, details);
  if (fieldErr) return { ok: false, error: fieldErr };
  if (details) return fail('INVALID_FIELD', details);

  return ok({
    roomId,
    date: date as LocalDate,
    start: start as string,
    end: end as string,
    customerName,
    phone,
    partySize,
    lineContact: line?.value ?? null,
    notes: notes?.value ?? null,
  });
}

export interface ValidationContext {
  now: InstantMs;
  channel: Channel;
  rooms: readonly Room[];
  isClosedDate: IsClosedDate;
  /** Server passes { kind: 'none' } and checks claims under lock; the UI passes its snapshot. */
  conflicts: ConflictSource;
  ignoreBookingId?: number;
  extraAllowedKeys?: readonly string[];
  cfg?: BookingRules;
}

export function ruleContextFor(roomId: string, ctx: Omit<ValidationContext, 'rooms' | 'extraAllowedKeys'>): RuleContext {
  const base: RuleContext = {
    now: ctx.now,
    channel: ctx.channel,
    isClosedDate: ctx.isClosedDate,
    roomId,
    conflicts: ctx.conflicts,
    cfg: ctx.cfg ?? BOOKING_RULES,
  };
  return ctx.ignoreBookingId === undefined ? base : { ...base, ignoreBookingId: ctx.ignoreBookingId };
}

/** Details attached to a slot-rule failure. */
export function slotErrorDetails(code: ReasonCode, channel: Channel, cfg: BookingRules): Record<string, unknown> | undefined {
  if (code === 'BEYOND_BOOKING_WINDOW') return { maxDays: maxAdvanceDays(channel, cfg), channel };
  return undefined;
}

/** H17: staff bookings more than approvalRequiredBeyondDays ahead are always PENDING; web can never be. */
export function approvalForNewBooking(channel: Channel, daysAhead: number, cfg: BookingRules = BOOKING_RULES): 'NOT_REQUIRED' | 'PENDING' {
  return channel === 'STAFF' && daysAhead > cfg.approvalRequiredBeyondDays ? 'PENDING' : 'NOT_REQUIRED';
}

/** H10: a party bigger than the room warns but does not block. */
export function isOverCapacity(room: Room | undefined, partySize: number): boolean {
  return room?.capacity != null && partySize > room.capacity;
}

/** Runs only the slot rules for a room/date/start/end (no customer fields). */
export function validateSlotRequest(req: SlotRequest, ctx: ValidationContext): Result<{ roomId: string; localDate: LocalDate; startsAt: InstantMs; endsAt: InstantMs }> {
  const cfg = ctx.cfg ?? BOOKING_RULES;
  const errors: FieldErrors = {};
  if (isBlank(req.roomId)) errors.roomId = 'REQUIRED_FIELD';
  else if (!ctx.rooms.some((r) => r.roomId === req.roomId)) errors.roomId = 'INVALID_FIELD';
  if (isBlank(req.date)) errors.date = 'REQUIRED_FIELD';
  else if (!isValidLocalDate(req.date)) errors.date = 'INVALID_FIELD';
  if (isBlank(req.start)) errors.start = 'REQUIRED_FIELD';
  else if (!isValidLocalTime(req.start)) errors.start = 'INVALID_FIELD';
  if (isBlank(req.end)) errors.end = 'REQUIRED_FIELD';
  else if (!isValidLocalTime(req.end)) errors.end = 'INVALID_FIELD';
  const fieldErr = fieldError(errors);
  if (fieldErr) return { ok: false, error: fieldErr };

  const reason = firstSlotReason(req.date, req.start, req.end, ruleContextFor(req.roomId, ctx));
  if (reason) return fail(reason, slotErrorDetails(reason, ctx.channel, cfg));
  return ok({
    roomId: req.roomId,
    localDate: req.date,
    startsAt: toInstant(req.date, req.start, cfg),
    endsAt: toInstant(req.date, req.end, cfg),
  });
}

/**
 * 1. normalizeDraft (all field errors), 2. DAY -> START -> RANGE checks (first failure wins),
 * 3. approval (H17) and capacityWarning (H10).
 */
export function validateBookingRequest(draft: unknown, ctx: ValidationContext): Result<ValidatedBooking> {
  const cfg = ctx.cfg ?? BOOKING_RULES;
  const normOpts: NormalizeOptions = ctx.extraAllowedKeys === undefined
    ? { rooms: ctx.rooms, cfg }
    : { rooms: ctx.rooms, cfg, extraAllowedKeys: ctx.extraAllowedKeys };
  const norm = normalizeDraft(draft, normOpts);
  if (!norm.ok) return norm;
  const d = norm.value;

  const reason = firstSlotReason(d.date, d.start, d.end, ruleContextFor(d.roomId, ctx));
  if (reason) return fail(reason, slotErrorDetails(reason, ctx.channel, cfg));

  const startsAt = toInstant(d.date, d.start, cfg);
  const endsAt = toInstant(d.date, d.end, cfg);
  const daysAhead = daysBetween(todayOf(ctx.now, cfg), d.date);
  const room = ctx.rooms.find((r) => r.roomId === d.roomId);
  return ok({
    roomId: d.roomId,
    localDate: d.date,
    startsAt,
    endsAt,
    customerName: d.customerName,
    phone: d.phone,
    partySize: d.partySize,
    lineContact: d.lineContact,
    notes: d.notes,
    slots: expandSlots(startsAt, endsAt, cfg),
    approval: approvalForNewBooking(ctx.channel, daysAhead, cfg),
    capacityWarning: isOverCapacity(room, d.partySize),
  });
}


// ---- Public status lookup (POST /api/public/bookings/lookup) ----

/** Unambiguous upper-case alphabet for publicRef (no 0/O/1/I/L/U). */
export const PUBLIC_REF_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const PUBLIC_REF_RE = /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{8,16}$/;

/** Builds a publicRef from random bytes supplied by the caller (crypto lives outside the domain). */
export function publicRefFromRandom(bytes: Uint8Array, length: number = SECURITY_RULES.publicRefLength): string {
  if (bytes.length < length) throw new Error('not enough random bytes for publicRef');
  let out = '';
  for (let i = 0; i < length; i++) out += PUBLIC_REF_ALPHABET[(bytes[i] as number) % PUBLIC_REF_ALPHABET.length];
  return out;
}

/** Last 4 digits of the stored (digits-only) phone must match. */
export function matchesPhoneLast4(phone: string, last4: string): boolean {
  return phone.length >= 4 && phone.slice(-4) === last4;
}

/**
 * Lookup input: publicRef (8–16 chars of PUBLIC_REF_ALPHABET, case-insensitive, spaces/'-' ignored)
 * and phoneLast4 (exactly 4 digits). Bad input -> REQUIRED_FIELD / INVALID_FIELD with fieldErrors.
 */
export function validateLookupRequest(input: unknown): Result<{ publicRef: string; phoneLast4: string }> {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const errors: FieldErrors = {};
  let publicRef = '';
  if (isBlank(raw['publicRef'])) errors.publicRef = 'REQUIRED_FIELD';
  else if (typeof raw['publicRef'] !== 'string') errors.publicRef = 'INVALID_FIELD';
  else {
    publicRef = raw['publicRef'].replace(/[\s-]/g, '').toUpperCase();
    if (!PUBLIC_REF_RE.test(publicRef)) errors.publicRef = 'INVALID_FIELD';
  }
  let phoneLast4 = '';
  if (isBlank(raw['phoneLast4'])) errors.phoneLast4 = 'REQUIRED_FIELD';
  else if (typeof raw['phoneLast4'] !== 'string' || !/^\d{4}$/.test(raw['phoneLast4'].trim())) errors.phoneLast4 = 'INVALID_FIELD';
  else phoneLast4 = raw['phoneLast4'].trim();
  const err = fieldError(errors);
  if (err) return { ok: false, error: err };
  return ok({ publicRef, phoneLast4 });
}
