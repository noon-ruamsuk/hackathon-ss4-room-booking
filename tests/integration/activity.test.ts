// Activity log (GET /api/staff/activity, GET /api/staff/activity/export.csv): every booking action across
// bookings, newest first, filters, stable paging, counts, no phone in the list, CSV for the owner only.
import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/api/app.ts';
import { api, BASE, createStaff, DRAFT, loginOwner, mutate, reset, setClock, staffBook, staffSchedule, webBook } from './helpers.ts';

beforeEach(async () => {
  await reset();
});

const list = (cookie: string | undefined, qs = '') => api(`/api/staff/activity${qs}`, cookie ? { cookie } : {});
const csv = (cookie: string, qs = '') => exports.default.fetch(new Request(`${BASE}/api/staff/activity/export.csv${qs}`, { headers: { Cookie: cookie } }));

/** Web booking A 10:00 (CREATED) → confirm → reschedule to B; staff booking C (CREATED) → cancel. */
async function story(owner: string) {
  const ref = (await webBook()).body.booking.publicRef as string;
  const web = ((await staffSchedule(owner, '2026-12-16')).bookings as { publicRef: string; bookingId: number }[]).find((b) => b.publicRef === ref)!.bookingId;
  expect((await mutate(owner, web, 'confirmation', { expectedVersion: 1 })).status).toBe(200);
  expect((await mutate(owner, web, 'reschedule', { expectedVersion: 2, roomId: 'B', date: '2026-12-16', start: '13:00', end: '15:00' })).status).toBe(200);
  const staff = (await staffBook(owner, { ...DRAFT, roomId: 'C', customerName: '=HYPERLINK("x") จำกัด', phone: '0899999999' })).body.booking.bookingId as number;
  expect((await mutate(owner, staff, 'cancel', { expectedVersion: 1, reasonCode: 'CUSTOMER_BUSY' })).status).toBe(200);
  return { web, staff };
}

describe('GET /api/staff/activity', () => {
  it('needs a staff session', async () => {
    expect((await list(undefined)).status).toBe(401);
  });

  it('lists every action newest first with its booking, counts, the default 30-day range and no phone', async () => {
    const owner = await loginOwner();
    const { web, staff } = await story(owner);
    const r = await list(owner);
    expect(r.status).toBe(200);
    expect(r.body.range).toEqual({ from: '2026-11-16', to: '2026-12-15' });
    expect(r.body.items.map((i: { action: string }) => i.action)).toEqual(['CANCELLED', 'CREATED', 'RESCHEDULED', 'CONFIRMED', 'CREATED']);
    const resched = r.body.items[2];
    expect(resched.booking).toMatchObject({ bookingId: web, roomId: 'B', start: '13:00', customerName: 'สมชาย ใจดี' });
    expect(resched.changes.before).toMatchObject({ roomId: 'A', start: '10:00' });
    expect(resched.actor.type).toBe('STAFF');
    expect(r.body.items[4].actor).toEqual({ type: 'CUSTOMER_WEB', staff: null });
    expect(r.body.items[0]).toMatchObject({ reasonCode: 'CUSTOMER_BUSY', booking: { bookingId: staff, status: { lifecycle: 'CANCELLED' } } });
    expect(JSON.stringify(r.body.items)).not.toContain('0812345678');
    expect(r.body.summary).toEqual({ total: 5, byAction: { CREATED: 2, CONFIRMED: 1, RESCHEDULED: 1, CANCELLED: 1 }, shortNoticeCancels: expect.any(Number) });
    expect(r.body.nextCursor).toBeNull();
    expect(r.body.staff.map((s: { staffId: string }) => s.staffId)).toContain('u-owner');
  });

  it('filters by action, room, actor and text (name, ref, phone digits)', async () => {
    const owner = await loginOwner();
    const { staff } = await story(owner);
    const actions = async (qs: string) => (await list(owner, qs)).body.items.map((i: { action: string }) => i.action);
    expect(await actions('?action=CONFIRMED,CANCELLED')).toEqual(['CANCELLED', 'CONFIRMED']);
    expect(await actions('?room=C')).toEqual(['CANCELLED', 'CREATED']);
    expect(await actions('?actor=CUSTOMER_WEB')).toEqual(['CREATED']);
    expect(await actions('?actor=u-owner')).toHaveLength(4);
    expect(await actions(`?q=${encodeURIComponent('สมชาย')}`)).toEqual(['RESCHEDULED', 'CONFIRMED', 'CREATED']);
    expect(await actions('?q=0899')).toEqual(['CANCELLED', 'CREATED']);
    const ref = (await api(`/api/staff/bookings/${staff}`, { cookie: owner })).body.booking.publicRef as string;
    expect(await actions(`?q=${ref}`)).toEqual(['CANCELLED', 'CREATED']);
    expect(await actions(`?q=${encodeURIComponent('%')}`)).toEqual([]);
    expect(await actions(`?q=${ref.toLowerCase()}`)).toEqual(['CANCELLED', 'CREATED']);
    const counted = await list(owner, '?room=C');
    expect(counted.body.summary.total).toBe(2);
  });

  it('long Thai search text (over the 50-byte LIKE limit) works in the list and the CSV', async () => {
    const owner = await loginOwner();
    const name = 'บริษัททดสอบระบบจองห้องประชุมยาวมาก จำกัด';
    const id = (await staffBook(owner, { ...DRAFT, roomId: 'C', customerName: name })).body.booking.bookingId as number;
    expect(id).toBeGreaterThan(0);
    const r = await list(owner, `?q=${encodeURIComponent(name)}`);
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: { action: string }) => i.action)).toEqual(['CREATED']);
    expect((await list(owner, `?q=${encodeURIComponent('ทดสอบระบบทดสอบระบบทดสอบระบบ')}`)).body.items).toEqual([]);
    const res = await csv(owner, `?q=${encodeURIComponent(name)}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(name);
  });

  it('pages with a cursor without skipping or repeating rows that share a timestamp', async () => {
    const owner = await loginOwner();
    await story(owner); // the frozen clock gives several rows the same recorded time
    const seen: number[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const r = await list(owner, `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.items.map((i: { eventId: number }) => i.eventId));
      expect(r.body.summary.total).toBe(5); // counts ignore paging
      cursor = r.body.nextCursor;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(seen).toEqual([...seen].sort((a, b) => b - a));
  });

  it('filters by the local date the action was recorded', async () => {
    const owner = await loginOwner();
    await webBook(); // recorded 15 Dec 09:00 local
    await setClock('2026-12-15T17:30:00Z'); // 16 Dec 00:30 local
    await webBook({ ...DRAFT, start: '13:00', end: '14:00' });
    const day15 = await list(owner, '?from=2026-12-15&to=2026-12-15');
    const day16 = await list(owner, '?from=2026-12-16&to=2026-12-16');
    expect(day15.body.items).toHaveLength(1);
    expect(day16.body.items).toHaveLength(1);
  });

  it('rejects bad filters with the field name', async () => {
    const owner = await loginOwner();
    for (const [qs, field] of [['?from=2026-13-01', 'from'], ['?from=2026-12-15&to=2026-12-01', 'from'], ['?from=2025-01-01&to=2026-12-15', 'from'],
      ['?action=DELETED', 'action'], ['?room=AA', 'room'], ['?limit=0', 'limit'], ['?limit=201', 'limit'], ['?cursor=abc', 'cursor']] as const) {
      const r = await list(owner, qs);
      expect(r.status, qs).toBe(400);
      expect(r.body.error.details.field, qs).toBe(field);
    }
  });
});

describe('GET /api/staff/activity/export.csv', () => {
  it('owner gets an Excel-friendly CSV with phones; formula-looking cells are neutralised', async () => {
    const owner = await loginOwner();
    await story(owner);
    const res = await csv(owner);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="activity_2026-11-16_2026-12-15.csv"');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const bytes = new Uint8Array(await res.clone().arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = (await res.text()).replace(/^﻿/, '');
    const lines = text.trimEnd().split('\r\n');
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain('"การกระทำ"');
    expect(text).toContain('"089-999-9999"');
    expect(text).toContain(`"'=HYPERLINK(""x"") จำกัด"`);
    expect(text).toContain('"ติดธุระ"');
    expect(text).toContain('"ห้อง A 16/12/2569 10:00–12:00 → ห้อง B 16/12/2569 13:00–15:00"');
  });

  it('a STAFF account gets 403', async () => {
    const owner = await loginOwner();
    const staff = await createStaff(owner);
    expect((await csv(staff.cookie)).status).toBe(403);
    expect((await list(staff.cookie)).status).toBe(200);
  });
});

describe('feature flag', () => {
  it('FEATURE_ACTIVITY_LOG off -> both routes 404', async () => {
    const owner = await loginOwner();
    const app = createApp();
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
    for (const path of ['/api/staff/activity', '/api/staff/activity/export.csv']) {
      const r = await app.fetch(new Request(`${BASE}${path}`, { headers: { Cookie: owner } }), { ...env, FEATURE_ACTIVITY_LOG: '0' } as never, ctx);
      expect(r.status, path).toBe(404);
    }
  });
});
