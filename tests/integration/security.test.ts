// Security baseline at API level: AC-01, AC-03, AC-04, AC-06/ID-07, ID-04, ID-06, BE-01, FE-06, BE-13, IR-01,
// response headers, rate limits on login.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, createStaff, DRAFT, expectInvariants, login, loginOwner, OWNER, reset, sqlAll, staffBook, webBook } from './helpers.ts';

beforeEach(() => reset());
afterEach(() => expectInvariants());

const STAFF_GETS = ['/api/staff/session', '/api/staff/schedule?date=2026-12-16', '/api/staff/queues', '/api/staff/bookings/1',
  '/api/staff/closed-dates', '/api/staff/users', '/api/staff/audit', '/api/staff/notifications', '/api/staff/notifications/unread-count',
  '/api/staff/push/vapid-public-key', '/api/staff/push/subscriptions', '/api/staff/anything-new'];

describe('AC-01: deny by default', () => {
  it('every /api/staff/* route answers 401 without a session', async () => {
    for (const path of STAFF_GETS) {
      const r = await api(path);
      expect(r.status, path).toBe(401);
      expect(r.body.error.code, path).toBe('UNAUTHENTICATED');
    }
    const posts = ['/api/staff/bookings', '/api/staff/bookings/1/cancel', '/api/staff/closed-dates', '/api/staff/users', '/api/staff/me/password'];
    for (const path of posts) expect((await api(path, { body: {} })).status, path).toBe(401);
  });

  it('a tampered or forged cookie is rejected', async () => {
    const cookie = await loginOwner();
    const [name, value] = cookie.split('=') as [string, string];
    const decoded = decodeURIComponent(value);
    const forged = `${name}=${encodeURIComponent(decoded.replace('u-owner.OWNER', 'u-owner.OWNER').replace(/\.1\./, '.2.'))}`;
    expect((await api('/api/staff/session', { cookie: forged })).status).toBe(401);
    expect((await api('/api/staff/session', { cookie: 'rb_staff_session=u-owner.OWNER.1.9999999999' })).status).toBe(401);
  });
});

describe('login, cookie and session version', () => {
  it('ID-06: cookie is HttpOnly, Secure, SameSite=Strict, Path=/, Max-Age 12h', async () => {
    const r = await api('/api/staff/session', { body: { username: OWNER.username, password: OWNER.password } });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ staffId: 'u-owner', role: 'OWNER', mustChangePassword: false });
    const sc = r.setCookie ?? '';
    expect(sc).toMatch(/^rb_staff_session=/);
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).toMatch(/Secure/);
    expect(sc).toMatch(/SameSite=Strict/);
    expect(sc).toMatch(/Path=\//);
    expect(sc).toMatch(/Max-Age=43200/);
    expect(sc).toMatch(/Expires=/);
  });

  it('wrong password and unknown user give the same 401 and are audited without the password', async () => {
    const a = await api('/api/staff/session', { body: { username: 'owner', password: 'wrong-password-123' } });
    const b = await api('/api/staff/session', { body: { username: 'nobody', password: 'wrong-password-123' } });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error).toEqual(b.body.error);
    const rows = await sqlAll<{ action: string; username: string; details_json: string | null }>('SELECT action, username, details_json FROM audit_events ORDER BY audit_id');
    expect(rows.map((x) => [x.action, x.username])).toEqual([['LOGIN_FAILED', 'owner'], ['LOGIN_FAILED', 'nobody']]);
    expect(JSON.stringify(rows)).not.toContain('wrong-password-123');
  });

  it('rate limit: the 6th login in 5 minutes per IP+username -> 429, even with the right password', async () => {
    const headers = { 'CF-Connecting-IP': '192.0.2.10' };
    for (let i = 0; i < 5; i++) {
      expect((await api('/api/staff/session', { headers, body: { username: 'owner', password: 'wrong-password-123' } })).status).toBe(401);
    }
    const r = await api('/api/staff/session', { headers, body: { username: 'owner', password: OWNER.password } });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('RATE_LIMITED');
    const otherIp = await api('/api/staff/session', { headers: { 'CF-Connecting-IP': '192.0.2.11' }, body: { username: 'owner', password: OWNER.password } });
    expect(otherIp.status).toBe(200);
  });

  it('ID-07: logout bumps session_version, so the old cookie stops working everywhere', async () => {
    const a = await loginOwner();
    const b = await loginOwner(); // second device
    const out = await api('/api/staff/session', { method: 'DELETE', cookie: a });
    expect(out.status).toBe(204);
    expect(out.setCookie).toMatch(/rb_staff_session=;/);
    expect((await api('/api/staff/session', { cookie: a })).status).toBe(401);
    expect((await api('/api/staff/session', { cookie: b })).status).toBe(401);
  });

  it('AC-06: deactivating an account ends its sessions at once; it cannot log in again', async () => {
    const owner = await loginOwner();
    const staff = await createStaff(owner);
    expect((await api('/api/staff/queues', { cookie: staff.cookie })).status).toBe(200);
    const off = await api(`/api/staff/users/${staff.staffId}`, { method: 'PATCH', cookie: owner, body: { isActive: false } });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.user.isActive).toBe(false);
    expect((await api('/api/staff/queues', { cookie: staff.cookie })).status).toBe(401);
    expect((await api('/api/staff/session', { body: { username: staff.username, password: staff.password } })).status).toBe(401);
  });

  it('the owner cannot deactivate themselves', async () => {
    const owner = await loginOwner();
    const r = await api('/api/staff/users/u-owner', { method: 'PATCH', cookie: owner, body: { isActive: false } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('INVALID_STATE');
  });
});

describe('password change and must-change gate (ID-04, ID-06)', () => {
  it('a new account must change its password before anything else', async () => {
    const owner = await loginOwner();
    await api('/api/staff/users', { cookie: owner, body: { username: 'newbie', displayName: 'ใหม่', temporaryPassword: 'Temporary-Pass-2026' } });
    const first = await login('newbie', 'Temporary-Pass-2026');
    const me = await api('/api/staff/session', { cookie: first });
    expect(me.status).toBe(200);
    expect(me.body.user.mustChangePassword).toBe(true);
    const blocked = await api('/api/staff/queues', { cookie: first });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toEqual({ code: 'FORBIDDEN', details: { reason: 'PASSWORD_CHANGE_REQUIRED' } });
  });

  it('policy: 12+ chars, not common, not the username, not the same; wrong current -> 401', async () => {
    const owner = await loginOwner();
    const cases: [string, string][] = [
      ['short-pass', 'TOO_SHORT'],
      ['password1234', 'TOO_COMMON'],
      ['xx-owner-2026-yy', 'CONTAINS_USERNAME'],
    ];
    for (const [newPassword, reason] of cases) {
      const r = await api('/api/staff/me/password', { cookie: owner, body: { currentPassword: OWNER.password, newPassword } });
      expect(r.status, reason).toBe(400);
      expect(r.body.error).toEqual({ code: 'INVALID_FIELD', fieldErrors: { newPassword: 'INVALID_FIELD' }, details: { reason, minLength: 12 } });
    }
    const staff = await createStaff(owner, 'samecheck');
    const same = await api('/api/staff/me/password', { cookie: staff.cookie, body: { currentPassword: staff.password, newPassword: staff.password } });
    expect(same.body.error.details.reason).toBe('SAME_AS_CURRENT');
    const wrong = await api('/api/staff/me/password', { cookie: owner, body: { currentPassword: 'not-the-password', newPassword: 'A-brand-new-passphrase' } });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.details).toEqual({ reason: 'WRONG_CURRENT_PASSWORD' });
  });

  it('success reissues the cookie and invalidates the old one', async () => {
    const old = await loginOwner();
    const r = await api('/api/staff/me/password', { cookie: old, body: { currentPassword: OWNER.password, newPassword: 'A-brand-new-passphrase' } });
    expect(r.status).toBe(204);
    expect(r.cookie).not.toBeNull();
    expect(r.setCookie).toMatch(/HttpOnly/);
    expect((await api('/api/staff/session', { cookie: old })).status).toBe(401);
    expect((await api('/api/staff/session', { cookie: r.cookie })).status).toBe(200);
    expect((await api('/api/staff/session', { body: { username: 'owner', password: 'A-brand-new-passphrase' } })).status).toBe(200);
  });

  it('the stored hash is PBKDF2-SHA256 with 100000 iterations (production runtime limit)', async () => {
    const rows = await sqlAll<{ password_hash: string }>(`SELECT password_hash FROM staff WHERE staff_id = 'u-owner'`);
    expect(rows[0]?.password_hash).toMatch(/^pbkdf2-sha256\$100000\$/);
  });
});

describe('AC-03: owner-only routes', () => {
  it('STAFF gets 403 on user management, audit, closed-date changes and approval', async () => {
    const owner = await loginOwner();
    const staff = await createStaff(owner);
    const pending = (await staffBook(owner, { ...DRAFT, date: '2027-01-15' })).body.booking;
    const calls: [string, Parameters<typeof api>[1]][] = [
      ['/api/staff/users', {}],
      ['/api/staff/users', { body: { username: 'x1', displayName: 'x', temporaryPassword: 'Temporary-Pass-2026' } }],
      ['/api/staff/users/u-owner', { method: 'PATCH', body: { displayName: 'x' } }],
      ['/api/staff/audit', {}],
      ['/api/staff/closed-dates', { body: { date: '2026-12-22', reason: 'x' } }],
      ['/api/staff/closed-dates/2026-12-22', { method: 'DELETE' }],
      [`/api/staff/bookings/${pending.bookingId}/approval`, { body: { expectedVersion: 1, decision: 'APPROVED' } }],
    ];
    for (const [path, call] of calls) {
      const r = await api(path, { ...call, cookie: staff.cookie });
      expect(r.status, `${call?.method ?? 'GET/POST'} ${path}`).toBe(403);
      expect(r.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('IR-01: the audit log lists account and booking actions for the owner', async () => {
    const owner = await loginOwner();
    const staff = await createStaff(owner, 'auditee');
    await api(`/api/staff/users/${staff.staffId}`, { method: 'PATCH', cookie: owner, body: { temporaryPassword: 'Reset-Password-2026' } });
    const b = (await staffBook(owner, DRAFT)).body.booking;
    await api(`/api/staff/bookings/${b.bookingId}/cancel`, { cookie: owner, body: { expectedVersion: 1, reasonCode: 'OTHER' } });
    await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-22', reason: 'x' } });
    const r = await api('/api/staff/audit?limit=50', { cookie: owner });
    expect(r.status).toBe(200);
    const actions = r.body.items.map((e: { action: string }) => e.action);
    for (const a of ['LOGIN_SUCCEEDED', 'ACCOUNT_CREATED', 'PASSWORD_CHANGED', 'PASSWORD_RESET', 'CREATED', 'CANCELLED', 'CLOSED']) {
      expect(actions, a).toContain(a);
    }
    expect(JSON.stringify(r.body)).not.toMatch(/Reset-Password-2026|Temporary-Pass-2026|Permanent-Pass-2026/);
  });
});

describe('AC-04: field allowlists on staff routes', () => {
  it('unknown fields are refused on every mutation', async () => {
    const owner = await loginOwner();
    const b = (await staffBook(owner, DRAFT)).body.booking;
    const calls: [string, Record<string, unknown>][] = [
      ['/api/staff/bookings', { ...DRAFT, source: 'STAFF_PHONE', approval: 'APPROVED' }],
      [`/api/staff/bookings/${b.bookingId}/confirmation`, { expectedVersion: 1, status: 'CONFIRMED' }],
      [`/api/staff/bookings/${b.bookingId}/cancel`, { expectedVersion: 1, reasonCode: 'OTHER', lifecycle: 'ACTIVE' }],
      ['/api/staff/users', { username: 'y1', displayName: 'y', temporaryPassword: 'Temporary-Pass-2026', role: 'OWNER' }],
      ['/api/staff/session', { username: 'owner', password: 'x', remember: true }],
    ];
    for (const [path, body] of calls) {
      const r = await api(path, { cookie: owner, body, idempotencyKey: 'allowlist-key-0000001' });
      expect(r.status, path).toBe(400);
      expect(r.body.error.code, path).toBe('INVALID_FIELD');
      expect(r.body.error.details.unknownFields.length, path).toBe(1);
    }
    expect((await api(`/api/staff/users/u-owner`, { method: 'PATCH', cookie: owner, body: { role: 'STAFF' } })).body.error.details.unknownFields).toEqual(['role']);
  });
});

describe('transport guards', () => {
  it('security headers on API responses, errors and 404s; no-store on API', async () => {
    for (const path of ['/api/healthz', '/api/public/meta', '/api/staff/queues', '/api/nope']) {
      const r = await api(path);
      expect(r.headers.get('Content-Security-Policy'), path).toBe("default-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
      expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(r.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(r.headers.get('Permissions-Policy')).toContain('camera=()');
      expect(r.headers.get('Cache-Control')).toBe('no-store');
      expect(r.headers.get('Strict-Transport-Security')).toContain('max-age=');
    }
  });

  it('BE-13: errors carry requestId and never a stack', async () => {
    const r = await api('/api/nope');
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ serverNow: expect.any(String), error: { code: 'NOT_FOUND' }, requestId: expect.any(String) });
    expect(r.headers.get('X-Request-Id')).toBe(r.body.requestId);
  });

  it('BE-01: body over 16 KB -> 413 envelope; nothing written', async () => {
    const big = JSON.stringify({ ...DRAFT, notes: 'x'.repeat(17 * 1024) });
    const r = await api('/api/public/bookings', { rawBody: big, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'big-body-key-00000001' } });
    expect(r.status).toBe(413);
    expect(r.body.error).toEqual({ code: 'INVALID_FIELD', details: { reason: 'BODY_TOO_LARGE', maxBytes: 16384 } });
    expect(await sqlAll('SELECT * FROM bookings')).toHaveLength(0);
  });

  it('BE-01: mutations need application/json -> else 415', async () => {
    const r = await api('/api/public/bookings', { rawBody: JSON.stringify(DRAFT), headers: { 'Content-Type': 'text/plain', 'Idempotency-Key': 'text-plain-key-000001' } });
    expect(r.status).toBe(415);
    expect(r.body.error.details.reason).toBe('CONTENT_TYPE');
    const form = await api('/api/staff/session', { rawBody: 'username=owner&password=x', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    expect(form.status).toBe(415);
    const ok = await webBook();
    expect(ok.status).toBe(201);
    const bad = await api('/api/public/bookings/lookup', { rawBody: '{not json', headers: { 'Content-Type': 'application/json' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.reason).toBe('INVALID_JSON');
  });

  it('FE-06: cross-site Origin or Sec-Fetch-Site on a mutation -> 403 ORIGIN; same origin passes', async () => {
    const evil = await api('/api/staff/session', { headers: { Origin: 'https://evil.example' }, body: { username: 'owner', password: OWNER.password } });
    expect(evil.status).toBe(403);
    expect(evil.body.error).toEqual({ code: 'FORBIDDEN', details: { reason: 'ORIGIN' } });
    const site = await api('/api/public/bookings/lookup', { headers: { 'Sec-Fetch-Site': 'cross-site' }, body: { publicRef: 'x', phoneLast4: '1234' } });
    expect(site.status).toBe(403);
    const local = await api('/api/staff/session', { headers: { Origin: 'http://localhost:5173' }, body: { username: 'owner', password: OWNER.password } });
    expect(local.status, 'localhost origin is only allowed when the Worker itself is on localhost').toBe(403);
    const same = await api('/api/staff/session', { headers: { Origin: 'https://ss4.test', 'Sec-Fetch-Site': 'same-origin' }, body: { username: 'owner', password: OWNER.password } });
    expect(same.status).toBe(200);
    const get = await api('/api/public/meta', { headers: { Origin: 'https://evil.example' } });
    expect(get.status, 'GET is not state-changing').toBe(200);
  });
});
