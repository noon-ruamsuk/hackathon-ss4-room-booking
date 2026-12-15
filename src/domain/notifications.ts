// Staff notifications: types, dedupe, payload allowlist, time-based alerts, push outcome rules
// (docs/domain-contract.md §2.9, H23, H24). Pure: no I/O, the store/services do the writing and sending.
import { BOOKING_RULES, NOTIFICATION_RULES, type BookingRules, type NotificationRules } from './config.ts';
import { fieldError, ok, type FieldErrors, type Result } from './errors.ts';
import { isApprovalOverdue } from './queues.ts';
import { addDays, localDateOf, localTimeOf, minutes, todayOf, toInstant, toIso } from './time.ts';
import type { Actor, Booking, EventAction, InstantMs, IsClosedDate, LocalDate, LocalTime } from './types.ts';

export const NOTIFICATION_TYPES = [
  'NEW_WEB_BOOKING', 'APPROVAL_REQUESTED', 'APPROVAL_OVERDUE',
  'UNCONFIRMED_SOON', 'BOOKING_CHANGED_BY_OTHER', 'CLOSED_DATE_IMPACT',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type Audience = 'ALL_STAFF' | 'OWNER_ONLY' | 'ONE_STAFF'; // ALL_STAFF includes OWNER
export type PushUrgency = 'very-low' | 'low' | 'normal' | 'high';
export type PushStatus = 'PENDING' | 'DONE' | 'SKIPPED';

export interface NotificationTypeSpec {
  audience: Audience;
  /** Push TTL in seconds, or 'UNTIL_START' = seconds until the booking starts (min 60). */
  ttl: number | 'UNTIL_START';
  urgency: PushUrgency;
}

/** Declared properties per type (§2.9.2 table). Behaviour reads this table, never the type name. */
export const NOTIFICATION_TYPE_SPECS: Readonly<Record<NotificationType, NotificationTypeSpec>> = {
  NEW_WEB_BOOKING: { audience: 'ALL_STAFF', ttl: 3600, urgency: 'normal' },
  APPROVAL_REQUESTED: { audience: 'OWNER_ONLY', ttl: 4 * 3600, urgency: 'normal' },
  APPROVAL_OVERDUE: { audience: 'ALL_STAFF', ttl: 2 * 3600, urgency: 'high' },
  UNCONFIRMED_SOON: { audience: 'ALL_STAFF', ttl: 'UNTIL_START', urgency: 'high' },
  BOOKING_CHANGED_BY_OTHER: { audience: 'ALL_STAFF', ttl: 3600, urgency: 'low' },
  CLOSED_DATE_IMPACT: { audience: 'ALL_STAFF', ttl: 12 * 3600, urgency: 'normal' },
};

export function audienceOf(type: NotificationType): Audience {
  return NOTIFICATION_TYPE_SPECS[type].audience;
}

/** `${type}:${parts.join(':')}`. Throws if the key is outside 8–120 chars (a programming error). */
export function dedupeKey(type: NotificationType, parts: readonly (string | number)[], cfg: NotificationRules = NOTIFICATION_RULES): string {
  const key = [type, ...parts].join(':');
  if (key.length < cfg.dedupeKeyMinLength || key.length > cfg.dedupeKeyMaxLength) throw new Error(`dedupe key length out of range: ${key}`);
  return key;
}

/** Data a notification row carries besides its id. Matches the payload allowlist. */
export interface NotificationData {
  roomId?: string;
  localDate?: LocalDate;
  start?: LocalTime;
  end?: LocalTime;
  affectedCount?: number; // CLOSED_DATE_IMPACT
}

/** A notification to INSERT … ON CONFLICT(dedupe_key) DO NOTHING. */
export interface NotificationDraft {
  type: NotificationType;
  audience: Audience;
  recipientStaffId: string | null; // only for ONE_STAFF
  actorStaffId: string | null; // never notified about their own action; null = system/customer
  bookingId: number | null;
  localDate: LocalDate | null;
  dedupeKey: string;
  data: NotificationData;
  /** Used for the UNTIL_START TTL. */
  startsAt: InstantMs | null;
}

export interface NotificationPayload extends NotificationData {
  v: 1;
  notificationId: number;
  type: NotificationType;
  bookingId: number | null;
}

function bookingData(b: Booking, cfg: BookingRules): NotificationData {
  return { roomId: b.roomId, localDate: b.localDate, start: localTimeOf(b.startsAt, cfg), end: localTimeOf(b.endsAt, cfg) };
}

function draftFor(type: NotificationType, b: Booking, key: string, actorStaffId: string | null, cfg: BookingRules): NotificationDraft {
  return {
    type,
    audience: audienceOf(type),
    recipientStaffId: null,
    actorStaffId,
    bookingId: b.bookingId,
    localDate: b.localDate,
    dedupeKey: key,
    data: bookingData(b, cfg),
    startsAt: b.startsAt,
  };
}

export interface BookingEventInput {
  eventId: number;
  action: EventAction;
  actor: Actor;
  before: Booking | null; // null for CREATED
  after: Booking;
  now: InstantMs;
}

const CHANGE_ACTIONS: readonly EventAction[] = ['RESCHEDULED', 'CANCELLED', 'RELEASED_NO_SHOW'];

/**
 * Notifications caused by one booking event (runs inside the same transaction as the event):
 * - CREATED by CUSTOMER_WEB -> NEW_WEB_BOOKING
 * - booking enters PENDING (staff create > 30 days, or reschedule that turns it PENDING) -> APPROVAL_REQUESTED.
 *   A booking already PENDING that is rescheduled does not count.
 * - notifyChangedByOther on: staff RESCHEDULED/CANCELLED/RELEASED_NO_SHOW of a booking dated today
 *   (before or after the change) -> BOOKING_CHANGED_BY_OTHER (the actor is excluded when reading).
 */
export function decideForBookingEvent(
  input: BookingEventInput,
  cfg: BookingRules = BOOKING_RULES,
  ncfg: NotificationRules = NOTIFICATION_RULES,
): NotificationDraft[] {
  const { action, actor, before, after } = input;
  const actorStaffId = actor.kind === 'STAFF' ? actor.staffId : null;
  const out: NotificationDraft[] = [];

  if (action === 'CREATED' && actor.kind === 'CUSTOMER_WEB') {
    out.push(draftFor('NEW_WEB_BOOKING', after, dedupeKey('NEW_WEB_BOOKING', [after.bookingId], ncfg), actorStaffId, cfg));
  }
  const enteredPending = after.status.approval === 'PENDING' && (before === null || before.status.approval !== 'PENDING');
  if (enteredPending && (action === 'CREATED' || action === 'RESCHEDULED')) {
    out.push(draftFor('APPROVAL_REQUESTED', after, dedupeKey('APPROVAL_REQUESTED', [after.bookingId, `v${after.version}`], ncfg), actorStaffId, cfg));
  }
  if (ncfg.notifyChangedByOther && actor.kind === 'STAFF' && CHANGE_ACTIONS.includes(action)) {
    const today = todayOf(input.now, cfg);
    if (after.localDate === today || before?.localDate === today) {
      out.push(draftFor('BOOKING_CHANGED_BY_OTHER', after, dedupeKey('BOOKING_CHANGED_BY_OTHER', [input.eventId], ncfg), actorStaffId, cfg));
    }
  }
  return out;
}

/** H8: setClosedDate with at least one affected booking -> CLOSED_DATE_IMPACT. */
export function decideForClosedDate(
  input: { closedDateEventId: number; date: LocalDate; affectedCount: number; actorStaffId: string | null },
  ncfg: NotificationRules = NOTIFICATION_RULES,
): NotificationDraft[] {
  if (input.affectedCount < 1) return [];
  return [{
    type: 'CLOSED_DATE_IMPACT',
    audience: audienceOf('CLOSED_DATE_IMPACT'),
    recipientStaffId: null,
    actorStaffId: input.actorStaffId,
    bookingId: null,
    localDate: input.date,
    dedupeKey: dedupeKey('CLOSED_DATE_IMPACT', [input.closedDateEventId], ncfg),
    data: { localDate: input.date, affectedCount: input.affectedCount },
    startsAt: null,
  }];
}

/** H24: ACTIVE, NOT_REQUIRED/APPROVED, UNCONFIRMED, NOT_ARRIVED and 0 < startsAt - now <= 120 min. */
export function isUnconfirmedSoon(b: Booking, now: InstantMs, cfg: BookingRules = BOOKING_RULES): boolean {
  const s = b.status;
  const lead = b.startsAt - now;
  return (
    s.lifecycle === 'ACTIVE' &&
    (s.approval === 'NOT_REQUIRED' || s.approval === 'APPROVED') &&
    s.confirmation === 'UNCONFIRMED' &&
    s.arrival === 'NOT_ARRIVED' &&
    lead > 0 &&
    lead <= minutes(cfg.unconfirmedSoonAlertMinutes)
  );
}

/**
 * Time-based alerts for one sweep. APPROVAL_OVERDUE uses isApprovalOverdue (the same function as the
 * queue's overdue badge). UNCONFIRMED_SOON's key includes starts_at so a rescheduled booking alerts again.
 */
export function dueTimeAlerts(
  now: InstantMs,
  bookings: readonly Booking[],
  isClosedDate: IsClosedDate,
  cfg: BookingRules = BOOKING_RULES,
  ncfg: NotificationRules = NOTIFICATION_RULES,
): NotificationDraft[] {
  const out: NotificationDraft[] = [];
  for (const b of bookings) {
    if (isApprovalOverdue(b, now, isClosedDate, cfg)) {
      out.push(draftFor('APPROVAL_OVERDUE', b, dedupeKey('APPROVAL_OVERDUE', [b.bookingId], ncfg), null, cfg));
    }
    if (isUnconfirmedSoon(b, now, cfg)) {
      out.push(draftFor('UNCONFIRMED_SOON', b, dedupeKey('UNCONFIRMED_SOON', [b.bookingId, toIso(b.startsAt)], ncfg), null, cfg));
    }
  }
  return out;
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

/**
 * Push/row payload from an allowlist only: never customer name, phone, LINE, notes, party size or publicRef
 * (the OS shows push text on the lock screen). Throws if it would exceed payloadMaxBytes.
 */
export function buildNotificationPayload(
  notificationId: number,
  draft: Pick<NotificationDraft, 'type' | 'bookingId' | 'data'>,
  ncfg: NotificationRules = NOTIFICATION_RULES,
): NotificationPayload {
  const payload: NotificationPayload = { v: 1, notificationId, type: draft.type, bookingId: draft.bookingId };
  const d = draft.data;
  if (d.roomId !== undefined) payload.roomId = d.roomId;
  if (d.localDate !== undefined) payload.localDate = d.localDate;
  if (d.start !== undefined) payload.start = d.start;
  if (d.end !== undefined) payload.end = d.end;
  if (d.affectedCount !== undefined) payload.affectedCount = d.affectedCount;
  if (utf8Length(JSON.stringify(payload)) > ncfg.payloadMaxBytes) throw new Error('notification payload too large');
  return payload;
}

/** New rows start PENDING when push can be sent, otherwise SKIPPED (the bell still shows them). */
export function initialPushStatus(pushEnabled: boolean): PushStatus {
  return pushEnabled ? 'PENDING' : 'SKIPPED';
}

/** Topic header / notification tag: b{bookingId} or d{yyyymmdd}. No customer data (§2.9.10). */
export function pushTopic(payload: Pick<NotificationPayload, 'bookingId' | 'localDate'>): string {
  if (payload.bookingId !== null) return `b${payload.bookingId}`;
  if (payload.localDate !== undefined) return `d${payload.localDate.replaceAll('-', '')}`;
  throw new Error('notification has neither bookingId nor localDate');
}

/** TTL (seconds) and Urgency for a push, from the type table. UNTIL_START is at least 60 s. */
export function pushHeadersFor(
  type: NotificationType,
  now: InstantMs,
  startsAt: InstantMs | null,
): { ttlSeconds: number; urgency: PushUrgency } {
  const spec = NOTIFICATION_TYPE_SPECS[type];
  if (spec.ttl !== 'UNTIL_START') return { ttlSeconds: spec.ttl, urgency: spec.urgency };
  const untilStart = startsAt === null ? 0 : Math.floor((startsAt - now) / 1000);
  return { ttlSeconds: Math.max(60, untilStart), urgency: spec.urgency };
}

export type PushOutcome = 'SENT' | 'GONE' | 'FAILED';
export interface PushResponseClass {
  outcome: PushOutcome;
  action: 'MARK_SUCCESS' | 'DELETE_SUBSCRIPTION' | 'INCREMENT_FAILURE';
  log: 'none' | 'warn' | 'error';
}

/**
 * §2.9.6 table: 2xx -> success · 404/410 -> delete subscription · 413 -> failure + error log ·
 * 400/403 -> failure + warn (VAPID) · 429/5xx/timeout/network -> failure, no retry this round.
 */
export function classifyPushResponse(status: number | 'TIMEOUT' | 'NETWORK_ERROR'): PushResponseClass {
  if (typeof status === 'number') {
    if (status >= 200 && status < 300) return { outcome: 'SENT', action: 'MARK_SUCCESS', log: 'none' };
    if (status === 404 || status === 410) return { outcome: 'GONE', action: 'DELETE_SUBSCRIPTION', log: 'none' };
    if (status === 413) return { outcome: 'FAILED', action: 'INCREMENT_FAILURE', log: 'error' };
    if (status === 400 || status === 403) return { outcome: 'FAILED', action: 'INCREMENT_FAILURE', log: 'warn' };
  }
  return { outcome: 'FAILED', action: 'INCREMENT_FAILURE', log: 'none' };
}

/** §2.9.4: a PENDING push older than 15 min or tried 3 times becomes SKIPPED. */
export function isPushStale(createdAt: InstantMs, attempts: number, now: InstantMs, ncfg: NotificationRules = NOTIFICATION_RULES): boolean {
  return attempts >= ncfg.pushMaxAttempts || now - createdAt > minutes(ncfg.pushPendingMaxAgeMinutes);
}

/** §2.9.4: rows created before this instant are deleted. */
export function retentionCutoff(now: InstantMs, cfg: BookingRules = BOOKING_RULES): InstantMs {
  return now - cfg.notificationRetentionDays * minutes(24 * 60);
}

/** Daily cleanup runs on the first sweep after 06:00 local of a day it has not run on yet. */
export function shouldRunDailyCleanup(now: InstantMs, lastCleanupDate: LocalDate | null, cfg: BookingRules = BOOKING_RULES, ncfg: NotificationRules = NOTIFICATION_RULES): boolean {
  const today = todayOf(now, cfg);
  return lastCleanupDate !== today && now >= toInstant(today, ncfg.dailyCleanupAfterLocal, cfg);
}

/**
 * When the next sweep alarm should fire: inside [06:00, 20:30) local -> now + 5 min;
 * otherwise the next 06:00 local (today's if it is still before 06:00).
 */
export function nextSweepAt(now: InstantMs, cfg: BookingRules = BOOKING_RULES, ncfg: NotificationRules = NOTIFICATION_RULES): InstantMs {
  const today = localDateOf(now, cfg);
  const [from, to] = ncfg.sweepWindowLocal;
  const windowStart = toInstant(today, from, cfg);
  const windowEnd = toInstant(today, to, cfg);
  if (now >= windowStart && now < windowEnd) return now + minutes(ncfg.sweepEveryMinutes);
  if (now < windowStart) return windowStart;
  return toInstant(addDays(today, 1), from, cfg);
}

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  uaLabel: string | null;
}

const B64URL_RE = /^[A-Za-z0-9_-]+$/;

/** true when host equals an allowlisted host, or is a subdomain of a '*.' entry. */
export function isAllowedPushHost(host: string, ncfg: NotificationRules = NOTIFICATION_RULES): boolean {
  const h = host.toLowerCase();
  return ncfg.pushEndpointHosts.some((entry) =>
    entry.startsWith('*.') ? h.endsWith(entry.slice(1)) && h.length > entry.length - 1 : h === entry,
  );
}

/**
 * §2.9.5: endpoint https + allowlisted host (SSRF guard) · p256dh 87 and auth 22 base64url chars
 * (after stripping '=') · uaLabel <= 60. Failures -> INVALID_FIELD (or REQUIRED_FIELD) with fieldErrors.
 */
export function validatePushSubscription(input: unknown, ncfg: NotificationRules = NOTIFICATION_RULES): Result<PushSubscriptionInput> {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const keys = (typeof raw['keys'] === 'object' && raw['keys'] !== null ? raw['keys'] : {}) as Record<string, unknown>;
  const errors: FieldErrors = {};

  let endpoint = '';
  if (typeof raw['endpoint'] !== 'string' || raw['endpoint'] === '') errors.endpoint = 'REQUIRED_FIELD';
  else {
    let url: URL | null = null;
    try {
      url = new URL(raw['endpoint']);
    } catch {
      url = null;
    }
    if (!url || url.protocol !== 'https:' || raw['endpoint'].length > 1024 || !isAllowedPushHost(url.hostname, ncfg)) errors.endpoint = 'INVALID_FIELD';
    else endpoint = raw['endpoint'];
  }
  const key = (v: unknown, len: number): string | null => {
    if (typeof v !== 'string') return null;
    const s = v.replace(/=+$/, '');
    return s.length === len && B64URL_RE.test(s) ? s : null;
  };
  const p256dh = key(keys['p256dh'], 87);
  if (p256dh === null) errors.p256dh = keys['p256dh'] === undefined ? 'REQUIRED_FIELD' : 'INVALID_FIELD';
  const auth = key(keys['auth'], 22);
  if (auth === null) errors.auth = keys['auth'] === undefined ? 'REQUIRED_FIELD' : 'INVALID_FIELD';
  let uaLabel: string | null = null;
  const ua = raw['uaLabel'];
  if (ua !== undefined && ua !== null) {
    if (typeof ua !== 'string' || ua.trim().length > ncfg.uaLabelMaxLength) errors.uaLabel = 'INVALID_FIELD';
    else uaLabel = ua.trim() === '' ? null : ua.trim();
  }
  const err = fieldError(errors);
  if (err) return { ok: false, error: err };
  return ok({ endpoint, p256dh: p256dh as string, auth: auth as string, uaLabel });
}

