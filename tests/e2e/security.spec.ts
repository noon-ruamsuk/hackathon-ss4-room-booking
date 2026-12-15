// Security smoke on the real stack: response headers on the SPA and the API, test-only routes absent when
// APP_TEST_MODE=0 (second server on PROD_BASE), staff API without a cookie, CSRF guards, and a production bundle
// with no dev mock and no test-only code paths.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { OWNER, PROD_BASE, resetStack } from './support/stack.ts';

const COMMON = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

test.describe('security smoke', () => {
  test('SPA pages carry CSP, nosniff, frame and referrer headers', async ({ request }) => {
    for (const path of ['/', '/book', '/status', '/staff/login']) {
      const r = await request.get(path);
      expect(r.status(), path).toBe(200);
      const h = r.headers();
      for (const [k, v] of Object.entries(COMMON)) expect(h[k], `${path} ${k}`).toBe(v);
      const csp = h['content-security-policy'] ?? '';
      expect(csp, `${path} csp`).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).not.toContain('unsafe-eval');
      expect(h['permissions-policy']).toContain('camera=()');
    }
  });

  test('API responses are no-store JSON with the same guard headers', async ({ request }) => {
    await resetStack(request);
    for (const path of ['/api/healthz', '/api/public/meta', '/api/public/schedule?date=2026-12-16', '/api/staff/schedule?date=2026-12-16']) {
      const r = await request.get(path);
      const h = r.headers();
      expect(h['content-type'], path).toContain('application/json');
      expect(h['cache-control'], path).toBe('no-store');
      for (const [k, v] of Object.entries(COMMON)) expect(h[k], `${path} ${k}`).toBe(v);
      expect(h['content-security-policy'], path).toContain("default-src 'self'");
      expect(h['x-request-id'], path).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  test('staff API without a session cookie is 401 everywhere (reads and writes)', async ({ request }) => {
    await resetStack(request);
    const gets = ['/api/staff/session', '/api/staff/schedule?date=2026-12-16', '/api/staff/queues', '/api/staff/bookings/1', '/api/staff/users',
      '/api/staff/closed-dates', '/api/staff/notifications', '/api/staff/notifications/unread-count', '/api/staff/notifications/preferences', '/api/staff/push/subscriptions'];
    for (const p of gets) expect((await request.get(p)).status(), p).toBe(401);
    const posts: [string, unknown][] = [
      ['/api/staff/bookings', {}], ['/api/staff/bookings/1/cancel', { expectedVersion: 1, reasonCode: 'OTHER' }], ['/api/staff/closed-dates', { date: '2026-12-22', reason: 'x' }],
      ['/api/staff/users', { displayName: 'x', username: 'xyz', temporaryPassword: 'abcdefghijkl' }],
    ];
    for (const [p, data] of posts) expect((await request.post(p, { data })).status(), p).toBe(401);
    expect((await request.put('/api/staff/notifications/preferences', { data: { type: 'NEW_WEB_BOOKING', enabled: false } })).status()).toBe(401);
    expect((await request.delete('/api/staff/push/subscriptions/1')).status()).toBe(401);
    // A forged cookie is not a session either.
    const forged = await request.get('/api/staff/queues', { headers: { cookie: 'rb_staff_session=u-owner.OWNER.1.9999999999.AAAA' } });
    expect(forged.status()).toBe(401);
  });

  test('session cookie is HttpOnly + SameSite=Strict; cross-site writes are refused', async ({ request }) => {
    await resetStack(request);
    const login = await request.post('/api/staff/session', { data: OWNER });
    expect(login.status()).toBe(200);
    const setCookie = login.headersArray().find((x) => x.name.toLowerCase() === 'set-cookie')?.value ?? '';
    expect(setCookie).toMatch(/^rb_staff_session=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(setCookie).toMatch(/Path=\//i);
    const xsite = await request.post('/api/staff/closed-dates', { data: { date: '2026-12-22', reason: 'x' }, headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' } });
    expect(xsite.status()).toBe(403);
    const form = await request.post('/api/staff/closed-dates', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, data: 'date=2026-12-22&reason=x' });
    expect([400, 415]).toContain(form.status());
  });

  test('test-only routes are 404 when APP_TEST_MODE=0, and exist when it is 1', async ({ request }) => {
    for (const [method, path] of [['post', '/api/__test__/reset'], ['put', '/api/__test__/clock'], ['put', '/api/__test__/faults'], ['post', '/api/__test__/sweep']] as const) {
      const prod = await request[method](`${PROD_BASE}${path}`, { data: { now: '2026-12-15T02:00:00Z', point: null } });
      expect(prod.status(), `prod ${path}`).toBe(404);
    }
    const health = await request.get(`${PROD_BASE}/api/healthz`);
    expect(health.status()).toBe(200);
    const testMode = await request.put('/api/__test__/clock', { data: { now: '2026-12-15T02:00:00Z' } });
    expect(testMode.status()).toBe(200);
  });

  test('production bundle has no API mock and no test hooks', async () => {
    const dir = resolve(import.meta.dirname, '../../dist/web/assets');
    const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
    expect(files.length).toBeGreaterThan(0);
    const all = files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    // Markers of the removed dev mock (transport, its storage keys and its on-screen flag).
    for (const marker of ['mockTransport', 'ss4.apiMock', 'ss4.mockFault', 'ss4.mockPushPrefs', 'โหมดจำลอง API', 'VITE_API_MOCK', 'mock-flag']) {
      expect(all.includes(marker), `bundle contains "${marker}"`).toBe(false);
    }
    // The SPA never calls the test-only routes.
    expect(all.includes('__test__')).toBe(false);
  });
});
