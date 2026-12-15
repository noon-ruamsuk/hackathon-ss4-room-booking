// Public API: AT01–AT03, AT05, AT06, AT09, AT10, AT24, H22, IT01, IT02, NFR06, AC-02, AB-04.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, DRAFT, expectInvariants, freshIp, loginOwner, mutate, newKey, reset, setClock, sqlAll, staffBook, webBook } from './helpers.ts';

// `arrival` is allowed on the customer's OWN booking (create response, lookup) since gap (a); it never appears in
// the public schedule, which has no per-booking status at all.
const FORBIDDEN_PUBLIC_KEYS = ['bookingId', 'phone', 'customerName', 'lineContact', 'notes', 'source', 'createdBy', 'events', 'version'];

function keysDeep(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); keysDeep(x, out); }
  return out;
}

beforeEach(() => reset());
afterEach(() => expectInvariants());

describe('meta and schedule', () => {
  it('AT24 + H22: meta has rules, rooms, payment on site and sample shop contact', async () => {
    const r = await api('/api/public/meta');
    expect(r.status).toBe(200);
    expect(r.body.serverNow).toBe('2026-12-15T02:00:00Z');
    expect(r.body.today).toBe('2026-12-15');
    expect(r.body.rooms.map((x: { roomId: string }) => x.roomId)).toEqual(['A', 'B', 'C', 'D']);
    expect(r.body.payment).toEqual({ onSite: true, deposit: false });
    expect(r.body.shopContact.isSample).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/price|deposit"?:\s*true|amount/i);
  });

  it('AT01: schedule has 4 rooms x 25 cells and serverNow', async () => {
    const r = await api('/api/public/schedule?date=2026-12-16');
    expect(r.status).toBe(200);
    expect(r.body.serverNow).toBeDefined();
    expect(r.body.schedule.rooms).toHaveLength(4);
    for (const room of r.body.schedule.rooms) expect(room.cells).toHaveLength(25);
  });

  it('schedule with a bad date -> 400 INVALID_FIELD', async () => {
    const r = await api('/api/public/schedule?date=2026-13-01');
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('INVALID_FIELD');
  });

  it('NFR06: public schedule never shows bookingId or PENDING_APPROVAL', async () => {
    const owner = await loginOwner();
    const pending = await staffBook(owner, { ...DRAFT, date: '2027-01-20' }); // +36 days -> PENDING
    expect(pending.body.booking.status.approval).toBe('PENDING');
    const r = await api('/api/public/schedule?date=2027-01-20');
    const cells = r.body.schedule.rooms[0].cells;
    expect(cells.find((c: { start: string }) => c.start === '10:00').state).toBe('BOOKED');
    expect(keysDeep(r.body).has('bookingId')).toBe(false);
    expect(JSON.stringify(r.body)).not.toContain('PENDING_APPROVAL');
  });
});

describe('create web booking', () => {
  it('AT02: 201 with a public projection only (NFR06) and the same data in staff detail', async () => {
    const r = await webBook();
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.replayed).toBe(false);
    const b = r.body.booking;
    expect(b).toMatchObject({ roomId: 'A', date: '2026-12-16', start: '10:00', end: '12:00', partySize: 3, customerNameMasked: 'ส*** ใ***' });
    expect(b.status).toEqual({ lifecycle: 'ACTIVE', approval: 'NOT_REQUIRED', confirmation: 'UNCONFIRMED', arrival: 'NOT_ARRIVED' });
    for (const k of FORBIDDEN_PUBLIC_KEYS) expect(keysDeep(r.body).has(k), k).toBe(false);

    const owner = await loginOwner();
    const s = await api('/api/staff/schedule?date=2026-12-16', { cookie: owner });
    const staffView = s.body.bookings[0];
    expect(staffView).toMatchObject({ publicRef: b.publicRef, phone: '0812345678', customerName: 'สมชาย ใจดี', source: 'WEB', createdBy: null });
  });

  it('AT02/BR11/AC-04: a customer-type field -> 400 INVALID_FIELD with unknownFields, no row', async () => {
    const r = await webBook({ ...DRAFT, customerType: 'CORPORATE' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('INVALID_FIELD');
    expect(r.body.error.details.unknownFields).toEqual(['customerType']);
    expect(await sqlAll('SELECT * FROM bookings')).toHaveLength(0);
  });

  it('AC-04: clients cannot set approval, status or source on the public route', async () => {
    for (const extra of [{ approval: 'APPROVED' }, { source: 'STAFF_PHONE' }, { status: 'CONFIRMED' }, { version: 9 }]) {
      const r = await webBook({ ...DRAFT, ...extra });
      expect(r.status).toBe(400);
      expect(r.body.error.details.unknownFields).toEqual(Object.keys(extra));
    }
  });

  it('AT03: every missing field is reported and nothing is written', async () => {
    const r = await webBook({ roomId: 'A', date: '2026-12-16', start: '10:00', end: '12:00' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('REQUIRED_FIELD');
    expect(r.body.error.fieldErrors).toEqual({ customerName: 'REQUIRED_FIELD', phone: 'REQUIRED_FIELD', partySize: 'REQUIRED_FIELD' });
    expect(await sqlAll('SELECT * FROM bookings')).toHaveLength(0);
    expect(await sqlAll('SELECT * FROM booking_events')).toHaveLength(0);
  });

  it('AT05/AT06/AT07/AT10/H2: rule errors are 422 with the domain reason', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ start: '07:30', end: '08:30' }, 'OUTSIDE_HOURS'],
      [{ start: '19:30', end: '20:30' }, 'OUTSIDE_HOURS'],
      [{ date: '2026-12-20' }, 'CLOSED_SUNDAY'],
      [{ start: '09:00', end: '09:30' }, 'DURATION_TOO_SHORT'],
      [{ start: '09:00', end: '13:30' }, 'DURATION_TOO_LONG'],
      [{ start: '09:15', end: '10:15' }, 'INVALID_SLOT_MINUTE'],
      [{ date: '2027-01-15' }, 'BEYOND_BOOKING_WINDOW'],
      [{ date: '2026-12-14' }, 'PAST_TIME'],
      [{ date: '2026-12-15', start: '09:30', end: '10:30' }, 'LEAD_TIME_TOO_SHORT'],
    ];
    for (const [patch, code] of cases) {
      const r = await webBook({ ...DRAFT, ...patch });
      expect(r.status, `${code} ${JSON.stringify(r.body)}`).toBe(422);
      expect(r.body.error.code).toBe(code);
    }
    const beyond = await webBook({ ...DRAFT, date: '2027-01-15' });
    expect(beyond.body.error.details).toEqual({ maxDays: 30, channel: 'WEB' });
    expect((await webBook({ ...DRAFT, date: '2027-01-14' })).status).toBe(201); // +30 days is fine (AT10)
  });

  it('AT06/IT05: a special closed date blocks web and staff with CLOSED_DATE', async () => {
    const owner = await loginOwner();
    const closed = await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-22', reason: 'ปิดปรับปรุง' } });
    expect(closed.status).toBe(201);
    const web = await webBook({ ...DRAFT, date: '2026-12-22' });
    expect(web.status).toBe(422);
    expect(web.body.error.code).toBe('CLOSED_DATE');
    const staff = await staffBook(owner, { ...DRAFT, date: '2026-12-22' });
    expect(staff.body.error.code).toBe('CLOSED_DATE');
    const sched = await api('/api/public/schedule?date=2026-12-22');
    expect(sched.body.schedule.closedBy).toBe('SPECIAL');
    // Intended change (gap b): the owner's label is shown to customers as closedLabel, nowhere else.
    expect(sched.body.closedLabel).toBe('ปิดปรับปรุง');
    expect(JSON.stringify(sched.body.schedule)).not.toContain('ปิดปรับปรุง');
  });

  it('gap b: closedLabel is null on open days and on Sundays', async () => {
    expect((await api('/api/public/schedule?date=2026-12-16')).body.closedLabel).toBeNull();
    const sunday = await api('/api/public/schedule?date=2026-12-20');
    expect(sunday.body.schedule.closedBy).toBe('SUNDAY');
    expect(sunday.body.closedLabel).toBeNull();
  });

  it('AT08 + NFR06: conflict with the cleaning slot -> 409 with only conflictingSlots', async () => {
    expect((await webBook()).status).toBe(201); // 10:00–12:00, cleaning 12:00
    const r = await webBook({ ...DRAFT, start: '12:00', end: '13:00', phone: '0899999999' });
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({ code: 'SLOT_CONFLICT', details: { conflictingSlots: ['12:00'] } });
    expect((await webBook({ ...DRAFT, start: '12:30', end: '13:30' })).status).toBe(201);
  });
});

describe('idempotency', () => {
  it('IT01: same key + same body -> the first result with replayed: true, one row', async () => {
    const key = newKey();
    const a = await webBook(DRAFT, key);
    const b = await webBook(DRAFT, key);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.replayed).toBe(true);
    expect(b.body.booking.publicRef).toBe(a.body.booking.publicRef);
    expect(await sqlAll('SELECT * FROM bookings')).toHaveLength(1);
  });

  it('IT02: same key + different body -> 409 IDEMPOTENCY_KEY_REUSED', async () => {
    const key = newKey();
    await webBook(DRAFT, key);
    const r = await webBook({ ...DRAFT, partySize: 4 }, key);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('a create without Idempotency-Key -> 400 INVALID_FIELD', async () => {
    const r = await api('/api/public/bookings', { body: DRAFT });
    expect(r.status).toBe(400);
    expect(r.body.error).toEqual({ code: 'INVALID_FIELD', details: { reason: 'IDEMPOTENCY_KEY_REQUIRED' } });
  });
});

describe('concurrency', () => {
  it('AT09: web and staff race for the same slot -> exactly one 201, the rest SLOT_CONFLICT', async () => {
    const owner = await loginOwner();
    const results = await Promise.all([
      webBook(DRAFT),
      staffBook(owner, DRAFT),
      webBook({ ...DRAFT, start: '11:00', end: '12:00', phone: '0800000000' }),
      staffBook(owner, { ...DRAFT, start: '09:00', end: '10:30' }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) expect(r.body.error.code).toBe('SLOT_CONFLICT');
  });
});

describe('status lookup (AC-02)', () => {
  it('needs both ref and last 4 digits; both mismatches give the same 404; names are masked', async () => {
    const created = await webBook();
    const ref: string = created.body.booking.publicRef;
    const ok = await api('/api/public/bookings/lookup', { body: { publicRef: ref.toLowerCase().replace(/(.{4})/, '$1-'), phoneLast4: '5678' } });
    expect(ok.status).toBe(200);
    expect(ok.body.booking.customerNameMasked).toBe('ส*** ใ***');
    for (const k of FORBIDDEN_PUBLIC_KEYS) expect(keysDeep(ok.body).has(k), k).toBe(false);

    const wrongPhone = await api('/api/public/bookings/lookup', { body: { publicRef: ref, phoneLast4: '0000' } });
    const wrongRef = await api('/api/public/bookings/lookup', { body: { publicRef: 'ZZZZZZZZZZ', phoneLast4: '5678' } });
    expect(wrongPhone.status).toBe(404);
    expect(wrongRef.status).toBe(404);
    expect(wrongPhone.body.error).toEqual(wrongRef.body.error);
    expect(wrongPhone.body.error).toEqual({ code: 'NOT_FOUND' });
  });

  it('gap a: the own-booking status includes arrival, so /status can say "มาถึงแล้ว"', async () => {
    const created = await webBook({ ...DRAFT, date: '2026-12-15', start: '10:00', end: '11:00' });
    expect(created.status).toBe(201);
    expect(created.body.booking.status.arrival).toBe('NOT_ARRIVED');
    const ref: string = created.body.booking.publicRef;
    const owner = await loginOwner();
    const s = await api('/api/staff/schedule?date=2026-12-15', { cookie: owner });
    const b = s.body.bookings.find((x: { publicRef: string }) => x.publicRef === ref);
    await setClock('2026-12-15T02:45:00Z'); // 09:45, check-in opens 30 min before 10:00
    const ci = await mutate(owner, b.bookingId, 'check-in', { expectedVersion: b.version });
    expect(ci.status, JSON.stringify(ci.body)).toBe(200);
    const after = await api('/api/public/bookings/lookup', { body: { publicRef: ref, phoneLast4: '5678' }, headers: freshIp() });
    expect(after.status).toBe(200);
    expect(after.body.booking.status).toEqual({ lifecycle: 'ACTIVE', approval: 'NOT_REQUIRED', confirmation: 'UNCONFIRMED', arrival: 'CHECKED_IN' });
  });

  it('the optional GET /api/public/bookings/:ref route does not exist (ref alone is not enough)', async () => {
    const created = await webBook();
    const r = await api(`/api/public/bookings/${created.body.booking.publicRef}`);
    expect(r.status).toBe(404);
  });

  it('AB-04: lookup is rate limited to 10 per 10 min per IP', async () => {
    const headers = { 'CF-Connecting-IP': '203.0.113.7' };
    for (let i = 0; i < 10; i++) {
      const r = await api('/api/public/bookings/lookup', { headers, body: { publicRef: 'ZZZZZZZZZZ', phoneLast4: '0000' } });
      expect(r.status).toBe(404);
    }
    const blocked = await api('/api/public/bookings/lookup', { headers, body: { publicRef: 'ZZZZZZZZZZ', phoneLast4: '0000' } });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    const other = await api('/api/public/bookings/lookup', { headers: { 'CF-Connecting-IP': '203.0.113.8' }, body: { publicRef: 'ZZZZZZZZZZ', phoneLast4: '0000' } });
    expect(other.status).toBe(404);
  });

  it('AB-04: public create is rate limited to 10 per 10 min per IP', async () => {
    const headers = { 'CF-Connecting-IP': '203.0.113.9' };
    for (let i = 0; i < 10; i++) {
      const r = await api('/api/public/bookings', { headers, idempotencyKey: newKey(), body: { ...DRAFT, date: 'bad' } });
      expect(r.status).toBe(400);
    }
    const blocked = await api('/api/public/bookings', { headers, idempotencyKey: newKey(), body: DRAFT });
    expect(blocked.status).toBe(429);
  });
});
