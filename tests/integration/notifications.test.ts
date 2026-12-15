// Notifications (§2.9), Web Push through a fake PushGateway, and the alarm sweep with a pinned test clock.
// AT-N rows from docs/traceability.md: rows in the same transaction, unread counts, read marks, push cleanup
// on 404/410, the 40-fetch cap, APPROVAL_OVERDUE / UNCONFIRMED_SOON from the sweep, retention cleanup.
import { runDurableObjectAlarm } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PushGateway, PushMessage, PushSendResult, PushTarget } from '../../src/services/notifications/ports.ts';
import {
  api, createStaff, DRAFT, expectInvariants, inStore, loginOwner, mutate, reset, setClock, setFault, sqlAll, staffBook, store, sweep, webBook,
} from './helpers.ts';

const P256DH = 'B'.repeat(87);
const AUTH = 'A'.repeat(22);

interface FakeGateway extends PushGateway {
  sent: { endpoint: string; message: PushMessage }[];
}

/** Fake push service: status per endpoint suffix (default 201). Lives inside the DO isolate. */
function fakeGateway(statusFor: Record<string, number | 'TIMEOUT'> = {}): FakeGateway {
  const sent: FakeGateway['sent'] = [];
  return {
    vapidPublicKey: 'B'.repeat(87),
    sent,
    async send(target: PushTarget, message: PushMessage): Promise<PushSendResult> {
      sent.push({ endpoint: target.endpoint, message });
      const key = Object.keys(statusFor).find((k) => target.endpoint.endsWith(k));
      const s = key ? statusFor[key] : 201;
      return s === 'TIMEOUT' ? { status: 'TIMEOUT' } : { status: s as number };
    },
  };
}

let gateway: FakeGateway;
async function useGateway(statusFor: Record<string, number | 'TIMEOUT'> = {}): Promise<void> {
  gateway = fakeGateway(statusFor);
  await inStore((s) => s.setPushGatewayForTest(gateway));
}

function subscribe(cookie: string, name: string) {
  return api('/api/staff/push/subscriptions', { cookie, body: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: P256DH, auth: AUTH }, uaLabel: name } });
}

/** Holds background drains (waitUntil) so the test decides when push runs. */
function holdDrains(hold: boolean): Promise<void> {
  return inStore((s) => {
    (s as unknown as { drainState: { running: boolean } }).drainState.running = hold;
  });
}

let owner: string;
beforeEach(async () => {
  await reset();
  owner = await loginOwner();
});
afterEach(async () => {
  await setFault(null);
  await expectInvariants();
});

describe('in-app notifications', () => {
  it('AT-N1: a web booking writes NEW_WEB_BOOKING; unread count, list and read marks work per user', async () => {
    const staff = await createStaff(owner);
    expect((await webBook()).status).toBe(201);
    const unread = await api('/api/staff/notifications/unread-count', { cookie: owner });
    expect(unread.body).toMatchObject({ unreadCount: 1, unreadCapped: false, latestId: expect.any(Number) });
    const list = await api('/api/staff/notifications', { cookie: owner });
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ type: 'NEW_WEB_BOOKING', read: false, customerName: 'สมชาย ใจดี' });
    const id: number = list.body.items[0].notificationId;
    const marked = await api('/api/staff/notifications/read', { cookie: owner, body: { ids: [id, 999999] } });
    expect(marked.body).toMatchObject({ unreadCount: 0 });
    expect((await api('/api/staff/notifications/unread-count', { cookie: staff.cookie })).body.unreadCount).toBe(1); // per user
    const all = await api('/api/staff/notifications/read', { cookie: staff.cookie, body: { all: true, upToId: id } });
    expect(all.body.unreadCount).toBe(0);
    const sched = await api('/api/staff/schedule?date=2026-12-16', { cookie: owner });
    expect(sched.body.counts).toMatchObject({ notificationsUnread: 0, notificationsUnreadCapped: false });
  });

  it('AT-N2: notification rows roll back with the booking on a fault', async () => {
    await setFault('beforeCommit');
    expect((await webBook()).status).toBe(500);
    await setFault(null);
    expect(await sqlAll('SELECT * FROM notifications')).toHaveLength(0);
  });

  it('AT-N3: an idempotent replay creates one notification only', async () => {
    const key = 'replay-key-0000000001';
    await webBook(DRAFT, key);
    await webBook(DRAFT, key);
    expect(await sqlAll('SELECT * FROM notifications')).toHaveLength(1);
  });

  it('AT-N4: a +31 day staff booking -> APPROVAL_REQUESTED for the owner only, not for the actor', async () => {
    const staff = await createStaff(owner);
    await staffBook(staff.cookie, { ...DRAFT, date: '2027-01-15' });
    const ownerList = (await api('/api/staff/notifications', { cookie: owner })).body.items;
    expect(ownerList.map((n: { type: string }) => n.type)).toEqual(['APPROVAL_REQUESTED']);
    expect((await api('/api/staff/notifications', { cookie: staff.cookie })).body.items).toHaveLength(0);
  });

  it('AT-N5: BOOKING_CHANGED_BY_OTHER reaches other accounts, not the one who made the change', async () => {
    const staff = await createStaff(owner, 'changer');
    const b = (await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '14:00', end: '15:00' })).body.booking;
    await mutate(staff.cookie, b.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'OTHER' });
    expect(await sqlAll(`SELECT * FROM notifications WHERE type = 'BOOKING_CHANGED_BY_OTHER'`)).toHaveLength(1);
    const typesFor = async (cookie: string) =>
      ((await api('/api/staff/notifications', { cookie })).body.items as { type: string }[]).map((n) => n.type);
    expect(await typesFor(owner)).toContain('BOOKING_CHANGED_BY_OTHER');
    expect(await typesFor(staff.cookie)).not.toContain('BOOKING_CHANGED_BY_OTHER');
  });

  it('AT-N6: closing a date with bookings -> CLOSED_DATE_IMPACT with affectedCount', async () => {
    await staffBook(owner, { ...DRAFT, date: '2026-12-22' });
    const staff = await createStaff(owner);
    await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-22', reason: 'x' } });
    const items = (await api('/api/staff/notifications', { cookie: staff.cookie })).body.items;
    expect(items.find((n: { type: string }) => n.type === 'CLOSED_DATE_IMPACT')).toMatchObject({ data: { localDate: '2026-12-22', affectedCount: 1 } });
  });
});

describe('alarm sweep (injected clock)', () => {
  it('AT-N7: APPROVAL_OVERDUE after 120 business minutes, once (dedupe)', async () => {
    await staffBook(owner, { ...DRAFT, date: '2027-01-15' }); // created 09:00
    await sweep('2026-12-15T03:59:00Z'); // 10:59
    expect(await sqlAll(`SELECT * FROM notifications WHERE type = 'APPROVAL_OVERDUE'`)).toHaveLength(0);
    await sweep('2026-12-15T04:00:00Z'); // 11:00
    await sweep('2026-12-15T04:05:00Z');
    expect(await sqlAll(`SELECT * FROM notifications WHERE type = 'APPROVAL_OVERDUE'`)).toHaveLength(1);
  });

  it('AT-N8: the DO alarm itself runs the sweep with the pinned clock and re-arms', async () => {
    await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '14:00', end: '15:00' });
    await setClock('2026-12-15T05:00:00Z'); // 12:00 -> start in 120 min
    expect(await runDurableObjectAlarm(store())).toBe(true);
    const rows = await sqlAll<{ type: string; starts_at_utc: string }>(`SELECT type, starts_at_utc FROM notifications WHERE type = 'UNCONFIRMED_SOON'`);
    expect(rows).toEqual([{ type: 'UNCONFIRMED_SOON', starts_at_utc: '2026-12-15T07:00:00Z' }]);
    const next = await inStore((_s, state) => state.storage.getAlarm());
    expect(next).toBeGreaterThan(Date.parse('2026-12-15T05:00:00Z'));
  });

  it('AT-N9: daily cleanup removes rows older than 30 days', async () => {
    await webBook();
    expect(await sqlAll('SELECT * FROM notifications')).toHaveLength(1);
    await sweep('2027-01-16T02:00:00Z');
    expect(await sqlAll('SELECT * FROM notifications')).toHaveLength(0);
  });
});

describe('web push (fake gateway)', () => {
  it('AT-N10: subscribe validates the push host (BE-04) and keys; unknown nested keys are refused', async () => {
    await useGateway();
    expect((await api('/api/staff/push/vapid-public-key', { cookie: owner })).body).toMatchObject({ enabled: true, publicKey: 'B'.repeat(87) });
    const evil = await api('/api/staff/push/subscriptions', { cookie: owner, body: { endpoint: 'https://evil.example/x', keys: { p256dh: P256DH, auth: AUTH } } });
    expect(evil.status).toBe(400);
    expect(evil.body.error.fieldErrors.endpoint).toBe('INVALID_FIELD');
    const http = await api('/api/staff/push/subscriptions', { cookie: owner, body: { endpoint: 'http://fcm.googleapis.com/x', keys: { p256dh: P256DH, auth: AUTH } } });
    expect(http.status).toBe(400);
    const extra = await api('/api/staff/push/subscriptions', { cookie: owner, body: { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: P256DH, auth: AUTH, extra: 'x' } } });
    expect(extra.body.error.details.unknownFields).toEqual(['keys.extra']);
    const ok = await subscribe(owner, 'phone');
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const devices = await api('/api/staff/push/subscriptions?endpoint=https://fcm.googleapis.com/fcm/send/phone', { cookie: owner });
    expect(devices.body.devices).toHaveLength(1);
    expect(devices.body.devices[0].isThisDevice).toBe(true);
  });

  it('AT-N11: push is sent after commit with no customer data; 410 and 404 delete the device, 500 keeps it', async () => {
    await useGateway({ '/gone': 410, '/missing': 404, '/broken': 500 });
    for (const n of ['ok', 'gone', 'missing', 'broken']) expect((await subscribe(owner, n)).status).toBe(201);
    await holdDrains(true);
    await webBook();
    await holdDrains(false);
    const report = await inStore((s) => s.drainForTest());
    expect(report).toMatchObject({ fetches: 4, done: 1 });
    expect(gateway.sent).toHaveLength(4);
    const body = JSON.stringify(gateway.sent[0]?.message.payload);
    expect(body).not.toMatch(/สมชาย|0812345678|5678/);
    expect(gateway.sent[0]?.message.payload).toMatchObject({ v: 1, type: 'NEW_WEB_BOOKING' });
    const left = await sqlAll<{ endpoint: string; failure_count: number }>('SELECT endpoint, failure_count FROM push_subscriptions ORDER BY endpoint');
    expect(left.map((r) => r.endpoint.split('/').pop())).toEqual(['broken', 'ok']);
    expect(left.find((r) => r.endpoint.endsWith('broken'))?.failure_count).toBe(1);
    expect(await sqlAll(`SELECT * FROM notifications WHERE push_status = 'PENDING'`)).toHaveLength(0);
  });

  it('AT-N12: one run sends at most 40 pushes; the rest waits for the next run', async () => {
    await useGateway();
    const a = await createStaff(owner);
    const b = await createStaff(owner);
    for (let i = 0; i < 5; i++) {
      await subscribe(a.cookie, `a${i}`);
      await subscribe(b.cookie, `b${i}`);
    }
    await holdDrains(true);
    for (let i = 0; i < 5; i++) await webBook({ ...DRAFT, roomId: ['A', 'B', 'C', 'D', 'A'][i], start: i === 4 ? '15:00' : '10:00', end: i === 4 ? '16:00' : '12:00' });
    await holdDrains(false);
    // each web booking -> 1 row x (owner has no device) 10 devices; the owner is not the actor here
    const first = await inStore((s) => s.drainForTest());
    expect(first).toMatchObject({ fetches: 40, done: 4, leftPending: true });
    expect(await sqlAll(`SELECT * FROM notifications WHERE push_status = 'PENDING'`)).toHaveLength(1);
    const second = await inStore((s) => s.drainForTest());
    expect(second).toMatchObject({ fetches: 10, done: 1, leftPending: false });
  });

  it('AT-N13: the actor gets no push for their own change (CLOSED_DATE_IMPACT goes to all staff but the owner who closed)', async () => {
    await useGateway();
    const staff = await createStaff(owner);
    await subscribe(owner, 'owner-phone');
    await subscribe(staff.cookie, 'staff-phone');
    await holdDrains(true);
    await staffBook(owner, { ...DRAFT, date: '2026-12-22' });
    await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-22', reason: 'x' } });
    await holdDrains(false);
    await inStore((s) => s.drainForTest());
    expect(gateway.sent.map((x) => x.endpoint.split('/').pop())).toEqual(['staff-phone']);
    expect(gateway.sent[0]?.message.payload).toMatchObject({ type: 'CLOSED_DATE_IMPACT', affectedCount: 1 });
  });

  it('AT-N14: test push reports per device; rate limited to one per 30 s; push off -> 404', async () => {
    await useGateway({ '/gone': 410 });
    await subscribe(owner, 'ok');
    await subscribe(owner, 'gone');
    const r = await api('/api/staff/push/test', { cookie: owner, body: {} });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.results.map((x: { outcome: string }) => x.outcome).sort()).toEqual(['GONE', 'SENT']);
    expect((await api('/api/staff/push/test', { cookie: owner, body: {} })).status).toBe(429);
    await inStore((s) => s.setPushGatewayForTest(null));
    expect((await api('/api/staff/push/subscriptions', { cookie: owner })).status).toBe(404);
    expect((await api('/api/staff/push/vapid-public-key', { cookie: owner })).body).toMatchObject({ enabled: false, publicKey: null });
  });

  it('a sweep marks stale PENDING rows SKIPPED (older than 15 min)', async () => {
    await useGateway();
    await subscribe(owner, 'x');
    await holdDrains(true);
    await webBook();
    await sweep('2026-12-15T02:16:00Z');
    await holdDrains(false);
    expect(await sqlAll(`SELECT push_status FROM notifications`)).toEqual([{ push_status: 'SKIPPED' }]);
  });
});

describe('per-type push preferences (gap c) and removing a device by id (gap d)', () => {
  it('GET returns every type on by default; STAFF cannot receive owner-only types', async () => {
    const staff = await createStaff(owner);
    const mine = await api('/api/staff/notifications/preferences', { cookie: owner });
    expect(mine.status).toBe(200);
    expect(Object.values(mine.body.preferences).every((v) => v === true)).toBe(true);
    const theirs = await api('/api/staff/notifications/preferences', { cookie: staff.cookie });
    expect(theirs.body.preferences).toMatchObject({ NEW_WEB_BOOKING: true, APPROVAL_REQUESTED: false });
    expect(theirs.body.available).toMatchObject({ NEW_WEB_BOOKING: true, APPROVAL_REQUESTED: false });
    const forbidden = await api('/api/staff/notifications/preferences', { method: 'PUT', cookie: staff.cookie, body: { type: 'APPROVAL_REQUESTED', enabled: true } });
    expect(forbidden.status).toBe(403);
  });

  it('PUT validates, is stored per staff, and the drain skips devices of staff who turned the type off', async () => {
    await useGateway();
    const staff = await createStaff(owner);
    await subscribe(owner, 'owner-phone');
    await subscribe(staff.cookie, 'staff-phone');
    const bad = await api('/api/staff/notifications/preferences', { method: 'PUT', cookie: staff.cookie, body: { type: 'NOPE', enabled: 'yes' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fieldErrors).toEqual({ type: 'INVALID_FIELD', enabled: 'INVALID_FIELD' });
    const extra = await api('/api/staff/notifications/preferences', { method: 'PUT', cookie: staff.cookie, body: { type: 'NEW_WEB_BOOKING', enabled: false, x: 1 } });
    expect(extra.status).toBe(400);
    const off = await api('/api/staff/notifications/preferences', { method: 'PUT', cookie: staff.cookie, body: { type: 'NEW_WEB_BOOKING', enabled: false } });
    expect(off.status).toBe(200);
    expect(off.body.preferences.NEW_WEB_BOOKING).toBe(false);
    expect((await api('/api/staff/notifications/preferences', { cookie: owner })).body.preferences.NEW_WEB_BOOKING).toBe(true); // per staff
    expect((await api('/api/staff/notifications/preferences', { cookie: null })).status).toBe(401);

    await holdDrains(true);
    await webBook();
    await holdDrains(false);
    await inStore((s) => s.drainForTest());
    expect(gateway.sent.map((x) => x.endpoint.split('/').pop())).toEqual(['owner-phone']);
    // The bell is never filtered by the preference.
    expect((await api('/api/staff/notifications/unread-count', { cookie: staff.cookie })).body.unreadCount).toBe(1);

    const on = await api('/api/staff/notifications/preferences', { method: 'PUT', cookie: staff.cookie, body: { type: 'NEW_WEB_BOOKING', enabled: true } });
    expect(on.body.preferences.NEW_WEB_BOOKING).toBe(true);
    await holdDrains(true);
    await webBook({ ...DRAFT, roomId: 'B' });
    await holdDrains(false);
    await inStore((s) => s.drainForTest());
    expect(gateway.sent.map((x) => x.endpoint.split('/').pop())).toEqual(['owner-phone', 'owner-phone', 'staff-phone']);
  });

  it('DELETE /push/subscriptions/:id removes only my own device; others and unknown ids are 404', async () => {
    await useGateway();
    const staff = await createStaff(owner);
    const a = await subscribe(owner, 'old-tablet');
    const b = await subscribe(staff.cookie, 'staff-phone');
    const list = await api('/api/staff/push/subscriptions', { cookie: owner });
    expect(list.body.devices.map((d: { subscriptionId: number }) => d.subscriptionId)).toEqual([a.body.subscriptionId]);
    expect((await api(`/api/staff/push/subscriptions/${b.body.subscriptionId}`, { method: 'DELETE', cookie: owner })).status).toBe(404);
    expect((await api('/api/staff/push/subscriptions/999999', { method: 'DELETE', cookie: owner })).status).toBe(404);
    expect((await api('/api/staff/push/subscriptions/abc', { method: 'DELETE', cookie: owner })).status).toBe(404);
    const del = await api(`/api/staff/push/subscriptions/${a.body.subscriptionId}`, { method: 'DELETE', cookie: owner });
    expect(del.status).toBe(204);
    expect((await api('/api/staff/push/subscriptions', { cookie: owner })).body.devices).toEqual([]);
    expect(await sqlAll('SELECT * FROM push_subscriptions')).toHaveLength(1); // the staff device stays
  });
});
