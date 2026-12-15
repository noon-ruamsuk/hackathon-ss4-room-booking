import { describe, expect, it } from 'vitest';
import { NOTIFICATION_RULES } from '../../src/domain/config.ts';
import {
  audienceOf, buildNotificationPayload, classifyPushResponse, decideForBookingEvent, decideForClosedDate, dedupeKey,
  dueTimeAlerts, initialPushStatus, isAllowedPushHost, isPushStale, nextSweepAt, NOTIFICATION_TYPES, pushHeadersFor,
  pushTopic, retentionCutoff, shouldRunDailyCleanup, validatePushSubscription,
} from '../../src/domain/notifications.ts';
import { closedDatePredicate, isApprovalOverdue } from '../../src/domain/queues.ts';
import { toIso } from '../../src/domain/time.ts';
import type { Actor, Booking } from '../../src/domain/types.ts';
import { at, makeBooking, TODAY } from './helpers.ts';

const WEB: Actor = { kind: 'CUSTOMER_WEB' };
const STAFF: Actor = { kind: 'STAFF', staffId: 'u-1', role: 'STAFF' };
const noClosed = () => false;
const types = (ds: { type: string }[]) => ds.map((d) => d.type);

describe('dedupeKey', () => {
  it('same input -> same key; length 8–120', () => {
    expect(dedupeKey('NEW_WEB_BOOKING', [12])).toBe('NEW_WEB_BOOKING:12');
    expect(dedupeKey('APPROVAL_REQUESTED', [12, 'v3'])).toBe(dedupeKey('APPROVAL_REQUESTED', [12, 'v3']));
    expect(() => dedupeKey('NEW_WEB_BOOKING', ['x'.repeat(120)])).toThrow();
  });
  it('UNCONFIRMED_SOON key changes when the start changes (AT-N3)', () => {
    const b = makeBooking({ start: '14:00', end: '15:00' });
    const moved = { ...b, startsAt: at(TODAY, '16:00'), endsAt: at(TODAY, '17:00') };
    const k1 = dueTimeAlerts(at(TODAY, '12:00'), [b], noClosed)[0]?.dedupeKey;
    const k2 = dueTimeAlerts(at(TODAY, '14:00'), [moved], noClosed)[0]?.dedupeKey;
    expect(k1).toBeDefined();
    expect(k2).toBeDefined();
    expect(k1).not.toBe(k2);
  });
});

describe('decideForBookingEvent (§2.9.13)', () => {
  const ev = (over: Partial<Parameters<typeof decideForBookingEvent>[0]>) =>
    decideForBookingEvent({ eventId: 1, action: 'CREATED', actor: WEB, before: null, after: makeBooking(), now: at(TODAY, '09:00'), ...over });

  it('web create -> NEW_WEB_BOOKING for all staff (AT-N1)', () => {
    const out = ev({});
    expect(types(out)).toEqual(['NEW_WEB_BOOKING']);
    expect(out[0]).toMatchObject({ audience: 'ALL_STAFF', actorStaffId: null });
  });
  it('staff create +31 days -> APPROVAL_REQUESTED owner only; +30 -> nothing (AT-N2)', () => {
    const p = makeBooking({ date: '2027-01-15', status: { approval: 'PENDING' }, bookingId: 9, version: 1 });
    const out = ev({ actor: STAFF, after: p });
    expect(types(out)).toEqual(['APPROVAL_REQUESTED']);
    expect(out[0]).toMatchObject({ audience: 'OWNER_ONLY', dedupeKey: 'APPROVAL_REQUESTED:9:v1', actorStaffId: 'u-1' });
    expect(ev({ actor: STAFF, after: makeBooking({ date: '2027-01-14' }) })).toEqual([]);
  });
  it('APPROVED rescheduled to +38 days -> APPROVAL_REQUESTED; PENDING rescheduled -> nothing', () => {
    const before = makeBooking({ date: '2027-01-20', status: { approval: 'APPROVED' }, bookingId: 5, version: 2 });
    const after: Booking = { ...before, localDate: '2027-01-22', version: 3, status: { ...before.status, approval: 'PENDING' } };
    expect(ev({ action: 'RESCHEDULED', actor: STAFF, before, after }).map((d) => d.dedupeKey)).toEqual(['APPROVAL_REQUESTED:5:v3']);
    const stillPending = { ...after, version: 4 };
    expect(ev({ action: 'RESCHEDULED', actor: STAFF, before: after, after: stillPending })).toEqual([]);
  });
  it('BOOKING_CHANGED_BY_OTHER is on by default (Lead decision 16 Dec)', () => {
    const b = makeBooking();
    expect(ev({ action: 'CANCELLED', actor: STAFF, before: b, after: b }).map((d) => d.type)).toEqual(['BOOKING_CHANGED_BY_OTHER']);
  });
  it('when on: today only, any staff change action', () => {
    const on = { ...NOTIFICATION_RULES, notifyChangedByOther: true } as unknown as typeof NOTIFICATION_RULES;
    const today = makeBooking();
    const other = makeBooking({ date: '2026-12-16' });
    const run = (b: Booking, action: 'CANCELLED' | 'CONFIRMED') =>
      decideForBookingEvent({ eventId: 77, action, actor: STAFF, before: b, after: b, now: at(TODAY, '09:00') }, undefined, on);
    expect(run(today, 'CANCELLED').map((d) => [d.type, d.actorStaffId, d.dedupeKey])).toEqual([['BOOKING_CHANGED_BY_OTHER', 'u-1', 'BOOKING_CHANGED_BY_OTHER:77']]);
    expect(run(other, 'CANCELLED')).toEqual([]);
    expect(run(today, 'CONFIRMED')).toEqual([]);
  });
});

describe('decideForClosedDate (H8, AT-N5)', () => {
  it('only when at least one booking is affected', () => {
    const out = decideForClosedDate({ closedDateEventId: 3, date: '2026-12-22', affectedCount: 2, actorStaffId: 'u-owner' });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: 'CLOSED_DATE_IMPACT', bookingId: null, localDate: '2026-12-22', data: { affectedCount: 2 } });
    expect(decideForClosedDate({ closedDateEventId: 4, date: '2026-12-23', affectedCount: 0, actorStaffId: 'u-owner' })).toEqual([]);
  });
});

describe('dueTimeAlerts (H24, AT-N3, AT-N4)', () => {
  const b = makeBooking({ start: '14:00', end: '15:00' });
  it('UNCONFIRMED_SOON from 120 min before start (11:55 no, 12:00 yes)', () => {
    expect(dueTimeAlerts(at(TODAY, '11:55'), [b], noClosed)).toEqual([]);
    expect(dueTimeAlerts(at(TODAY, '11:59'), [b], noClosed)).toEqual([]); // 121 min
    expect(types(dueTimeAlerts(at(TODAY, '12:00'), [b], noClosed))).toEqual(['UNCONFIRMED_SOON']);
    expect(types(dueTimeAlerts(at(TODAY, '13:59'), [b], noClosed))).toEqual(['UNCONFIRMED_SOON']);
    expect(dueTimeAlerts(at(TODAY, '14:00'), [b], noClosed)).toEqual([]); // started
  });
  it('excludes PENDING, CONFIRMED, CHECKED_IN, CANCELLED', () => {
    const now = at(TODAY, '13:00');
    for (const status of [{ approval: 'PENDING' }, { confirmation: 'CONFIRMED' }, { arrival: 'CHECKED_IN' }, { lifecycle: 'CANCELLED' }] as const) {
      expect(dueTimeAlerts(now, [makeBooking({ start: '14:00', end: '15:00', status })], noClosed).filter((d) => d.type === 'UNCONFIRMED_SOON')).toEqual([]);
    }
  });
  it('APPROVAL_OVERDUE matches isApprovalOverdue in every H21 case', () => {
    const p = makeBooking({ date: '2027-01-20', status: { approval: 'PENDING' }, createdAt: at('2026-12-19', '19:00') });
    const cases: [number, (d: string) => boolean][] = [
      [at('2026-12-21', '08:59'), noClosed],
      [at('2026-12-21', '09:00'), noClosed],
      [at('2026-12-21', '07:00'), noClosed],
      [at('2026-12-20', '23:00'), noClosed],
      [at('2026-12-21', '19:00'), closedDatePredicate(['2026-12-21'])],
      [at('2026-12-22', '09:00'), closedDatePredicate(['2026-12-21'])],
    ];
    for (const [now, closed] of cases) {
      const fired = dueTimeAlerts(now, [p], closed).some((d) => d.type === 'APPROVAL_OVERDUE');
      expect(fired, toIso(now)).toBe(isApprovalOverdue(p, now, closed));
    }
    expect(dueTimeAlerts(at('2026-12-21', '09:00'), [p], noClosed)[0]).toMatchObject({ dedupeKey: `APPROVAL_OVERDUE:${p.bookingId}`, audience: 'ALL_STAFF' });
  });
});

describe('buildNotificationPayload (AT-N9)', () => {
  const forbidden = ['customerName', 'phone', 'lineContact', 'notes', 'partySize', 'publicRef'];
  it('carries only allowlisted keys and stays under 512 bytes for every type', () => {
    const b = makeBooking({ start: '14:00', end: '15:00' });
    const drafts = [
      ...decideForBookingEvent({ eventId: 1, action: 'CREATED', actor: WEB, before: null, after: b, now: at(TODAY, '09:00') }),
      ...dueTimeAlerts(at(TODAY, '13:00'), [b], noClosed),
      ...decideForClosedDate({ closedDateEventId: 1, date: '2026-12-22', affectedCount: 3, actorStaffId: null }),
    ];
    // smuggle extra data in: it must not survive
    const tainted = { ...drafts[0]!, data: { ...drafts[0]!.data, customerName: 'X', phone: '0812345678' } as never };
    for (const d of [...drafts, tainted]) {
      const p = buildNotificationPayload(123456, d);
      for (const k of forbidden) expect(Object.keys(p)).not.toContain(k);
      expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThanOrEqual(512);
      expect(p.v).toBe(1);
    }
    expect(buildNotificationPayload(1, drafts[0]!)).toEqual({ v: 1, notificationId: 1, type: 'NEW_WEB_BOOKING', bookingId: b.bookingId, roomId: 'A', localDate: TODAY, start: '14:00', end: '15:00' });
  });
});

describe('push rules', () => {
  it('classifyPushResponse (§2.9.6)', () => {
    expect(classifyPushResponse(201)).toEqual({ outcome: 'SENT', action: 'MARK_SUCCESS', log: 'none' });
    expect(classifyPushResponse(404).action).toBe('DELETE_SUBSCRIPTION');
    expect(classifyPushResponse(410)).toEqual({ outcome: 'GONE', action: 'DELETE_SUBSCRIPTION', log: 'none' });
    expect(classifyPushResponse(413)).toEqual({ outcome: 'FAILED', action: 'INCREMENT_FAILURE', log: 'error' });
    expect(classifyPushResponse(403).log).toBe('warn');
    for (const s of [429, 500, 503, 'TIMEOUT', 'NETWORK_ERROR'] as const) expect(classifyPushResponse(s).action).toBe('INCREMENT_FAILURE');
  });
  it('topic and headers from the type table', () => {
    expect(pushTopic({ bookingId: 12, localDate: TODAY })).toBe('b12');
    expect(pushTopic({ bookingId: null, localDate: '2026-12-22' })).toBe('d20261222');
    expect(pushHeadersFor('APPROVAL_OVERDUE', 0, null)).toEqual({ ttlSeconds: 7200, urgency: 'high' });
    expect(pushHeadersFor('UNCONFIRMED_SOON', at(TODAY, '12:00'), at(TODAY, '14:00'))).toEqual({ ttlSeconds: 7200, urgency: 'high' });
    expect(pushHeadersFor('UNCONFIRMED_SOON', at(TODAY, '13:59:30'), at(TODAY, '14:00')).ttlSeconds).toBe(60);
    expect(NOTIFICATION_TYPES.every((t) => ['ALL_STAFF', 'OWNER_ONLY'].includes(audienceOf(t)))).toBe(true);
    expect(initialPushStatus(true)).toBe('PENDING');
    expect(initialPushStatus(false)).toBe('SKIPPED');
  });
  it('stale PENDING pushes and retention', () => {
    const created = at(TODAY, '10:00');
    expect(isPushStale(created, 0, at(TODAY, '10:15'))).toBe(false);
    expect(isPushStale(created, 0, at(TODAY, '10:16'))).toBe(true);
    expect(isPushStale(created, 3, at(TODAY, '10:01'))).toBe(true);
    expect(toIso(retentionCutoff(at(TODAY, '10:00')))).toBe(toIso(at('2026-11-15', '10:00')));
  });
});

describe('sweep schedule (§2.9.6)', () => {
  it('every 5 min inside 06:00–20:30, else the next 06:00', () => {
    expect(nextSweepAt(at(TODAY, '06:00'))).toBe(at(TODAY, '06:05'));
    expect(nextSweepAt(at(TODAY, '20:29'))).toBe(at(TODAY, '20:34'));
    expect(nextSweepAt(at(TODAY, '20:30'))).toBe(at('2026-12-16', '06:00'));
    expect(nextSweepAt(at(TODAY, '02:00'))).toBe(at(TODAY, '06:00'));
  });
  it('daily cleanup: first sweep after 06:00 of a new day', () => {
    expect(shouldRunDailyCleanup(at(TODAY, '05:59'), '2026-12-14')).toBe(false);
    expect(shouldRunDailyCleanup(at(TODAY, '06:00'), '2026-12-14')).toBe(true);
    expect(shouldRunDailyCleanup(at(TODAY, '06:05'), TODAY)).toBe(false);
    expect(shouldRunDailyCleanup(at(TODAY, '06:00'), null)).toBe(true);
  });
});

describe('validatePushSubscription (§2.9.5, AT-N10)', () => {
  const good = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }, uaLabel: 'Android · Chrome' };
  it('accepts allowlisted https hosts', () => {
    expect(validatePushSubscription(good)).toEqual({ ok: true, value: { endpoint: good.endpoint, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22), uaLabel: 'Android · Chrome' } });
    expect(validatePushSubscription({ ...good, endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'B'.repeat(87) + '=', auth: 'a'.repeat(22) + '==' } }).ok).toBe(true);
    expect(isAllowedPushHost('updates.push.services.mozilla.com')).toBe(true);
    expect(isAllowedPushHost('wns2-sg2p.notify.windows.com')).toBe(true);
  });
  it('rejects http, unknown hosts and look-alike hosts (SSRF guard)', () => {
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.example.com/x', 'https://push.apple.com.evil.com/x', 'https://evilpush.apple.com/x', 'not a url']) {
      const r = validatePushSubscription({ ...good, endpoint });
      expect(!r.ok && r.error.fieldErrors?.endpoint, endpoint).toBe('INVALID_FIELD');
    }
    expect(isAllowedPushHost('push.apple.com')).toBe(false);
  });
  it('checks key lengths, base64url and uaLabel', () => {
    const r = validatePushSubscription({ ...good, keys: { p256dh: 'B'.repeat(86), auth: 'a+'.repeat(11) }, uaLabel: 'x'.repeat(61) });
    expect(!r.ok && r.error.fieldErrors).toEqual({ p256dh: 'INVALID_FIELD', auth: 'INVALID_FIELD', uaLabel: 'INVALID_FIELD' });
    const missing = validatePushSubscription({});
    expect(!missing.ok && missing.error.fieldErrors).toEqual({ endpoint: 'REQUIRED_FIELD', p256dh: 'REQUIRED_FIELD', auth: 'REQUIRED_FIELD' });
  });
});
