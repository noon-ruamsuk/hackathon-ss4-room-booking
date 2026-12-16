// Group 3 · Server-side checks by direct API call. None of these can create a booking:
// - the unknown-field body targets a Sunday, so even a server that ignored the extra key would refuse it (CLOSED_SUNDAY);
// - wrong content type and foreign Origin are refused by middleware before the Durable Object (no rate-limit hit).
// Public create budget used: 1 of 10 per 10 min (unknown field reaches the DO).
import { expect, test } from '@playwright/test';
import { addDays, getMeta, nextWeekday, QA_CUSTOMER, recordCreated } from './support.ts';

const key = () => `postdeploy-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

test.describe('[3 validation] server-side checks (direct API)', () => {
  test('unknown field → 400 INVALID_FIELD naming the field', async ({ request }) => {
    const meta = await getMeta(request);
    const sunday = nextWeekday(addDays(meta.today, 1), 0);
    const res = await request.post('/api/public/bookings', {
      headers: { 'Idempotency-Key': key() },
      data: { roomId: 'A', date: sunday, start: '10:00', end: '11:00', customerName: QA_CUSTOMER.customerName, phone: QA_CUSTOMER.phone, partySize: 2, isAdmin: true },
    });
    const body = (await res.json()) as { serverNow?: string; booking?: { publicRef: string }; error?: { code: string; fieldErrors?: Record<string, string>; details?: unknown } };
    if (res.status() === 201 && body.booking) recordCreated({ ref: body.booking.publicRef, date: sunday, roomId: 'A', start: '10:00', end: '11:00', createdAt: new Date().toISOString(), via: 'api.spec unknown-field (BUG)' });
    expect(res.status(), JSON.stringify(body)).toBe(400);
    expect(body.error?.code).toBe('INVALID_FIELD');
    expect(JSON.stringify(body.error)).toContain('isAdmin');
    expect(body.serverNow).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(res.headers()['content-type']).toContain('application/json');
  });

  test('wrong content type → 415 (booking create and lookup)', async ({ request }) => {
    for (const path of ['/api/public/bookings', '/api/public/bookings/lookup']) {
      const res = await request.post(path, { headers: { 'Content-Type': 'text/plain', 'Idempotency-Key': key() }, data: '{"roomId":"A"}' });
      expect(res.status(), path).toBe(415);
      expect(((await res.json()) as { error: { code: string } }).error.code, path).toBe('INVALID_FIELD');
    }
    const form = await request.post('/api/public/bookings', { headers: { 'Idempotency-Key': key() }, form: { roomId: 'A' } });
    expect(form.status(), 'form-urlencoded').toBe(415);
  });

  test('cross-origin write → 403 (Origin header and Sec-Fetch-Site: cross-site)', async ({ request }) => {
    const data = { roomId: 'A', date: '2027-01-01', start: '10:00', end: '11:00' };
    const byOrigin = await request.post('/api/public/bookings', { headers: { Origin: 'https://evil.example', 'Idempotency-Key': key() }, data });
    expect(byOrigin.status()).toBe(403);
    expect(((await byOrigin.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
    const bySite = await request.post('/api/public/bookings/lookup', { headers: { 'Sec-Fetch-Site': 'cross-site' }, data: { publicRef: 'ZZZZZZZZ', phoneLast4: '0000' } });
    expect(bySite.status()).toBe(403);
    const staffWrite = await request.post('/api/staff/session', { headers: { Origin: 'https://evil.example' }, data: { username: 'x', password: 'y' } });
    expect(staffWrite.status(), 'login from a foreign origin').toBe(403);
  });

  test('no session cookie on /api/staff/* → 401 (reads and writes)', async ({ request }) => {
    const gets = ['/api/staff/session', '/api/staff/schedule', '/api/staff/queues', '/api/staff/bookings/1', '/api/staff/users',
      '/api/staff/closed-dates', '/api/staff/notifications/unread-count'];
    for (const p of gets) {
      const r = await request.get(p);
      expect(r.status(), p).toBe(401);
      expect(r.headers()['cache-control'], p).toBe('no-store');
    }
    const cancel = await request.post('/api/staff/bookings/1/cancel', { data: { expectedVersion: 1, reasonCode: 'OTHER' } });
    expect(cancel.status(), 'cancel').toBe(401);
    const forged = await request.get('/api/staff/queues', { headers: { cookie: 'rb_staff_session=u-owner.OWNER.1.9999999999.AAAA' } });
    expect(forged.status(), 'forged cookie').toBe(401);
  });
});
