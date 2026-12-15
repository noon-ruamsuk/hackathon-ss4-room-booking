// OP-04 (test routes only with APP_TEST_MODE=1), local-dev behaviour (Origin + non-Secure cookie on localhost),
// SESSION_SECRET required in production, store failures -> 503 retryable.
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/api/app.ts';
import { inStore, OWNER, reset } from './helpers.ts';

const app = createApp();
const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;

function call(path: string, init: RequestInit, overrides: Record<string, unknown>) {
  return app.fetch(new Request(`https://ss4.test${path}`, init), { ...env, ...overrides } as never, ctx);
}

describe('OP-04: test-only routes', () => {
  it('are absent (404, same as an unknown route) when APP_TEST_MODE is not 1', async () => {
    for (const [path, method] of [['/api/__test__/reset', 'POST'], ['/api/__test__/clock', 'PUT'], ['/api/__test__/faults', 'PUT'], ['/api/__test__/sweep', 'POST']] as const) {
      const r = await call(path, { method, headers: { 'Content-Type': 'application/json' }, body: '{}' }, { APP_TEST_MODE: '0' });
      expect(r.status, path).toBe(404);
      expect(((await r.json()) as { error: unknown }).error).toEqual({ code: 'NOT_FOUND' });
    }
  });

  it('the store refuses test RPCs when it is not in test mode (second layer)', async () => {
    const result = await inStore(async (s) => {
      const inst = s as unknown as { testMode: boolean };
      inst.testMode = false;
      try {
        return await s.testReset({ receivedAt: Date.now(), ip: 'x', requestId: 'r' }, {});
      } finally {
        inst.testMode = true;
      }
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
  });

  it('feature flags off -> notification and push routes are 404', async () => {
    await reset();
    const login = await exports.default.fetch(new Request('https://ss4.test/api/staff/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: OWNER.username, password: OWNER.password }),
    }));
    const cookie = /(rb_staff_session=[^;]*)/.exec(login.headers.get('Set-Cookie') ?? '')?.[1] ?? '';
    const r = await call('/api/staff/notifications', { headers: { Cookie: cookie } }, { FEATURE_NOTIFICATIONS: '0' });
    expect(r.status).toBe(404);
    const p = await call('/api/staff/push/subscriptions', { headers: { Cookie: cookie } }, { FEATURE_PUSH: '0' });
    expect(p.status).toBe(404);
  });
});

describe('local dev', () => {
  it('on localhost: vite origin is allowed and the cookie is not Secure', async () => {
    await reset();
    const r = await exports.default.fetch(new Request('http://localhost:8787/api/staff/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ username: OWNER.username, password: OWNER.password }),
    }));
    expect(r.status).toBe(200);
    const sc = r.headers.get('Set-Cookie') ?? '';
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).not.toMatch(/Secure/);
    expect(r.headers.get('Strict-Transport-Security')).toBeNull();
  });
});

describe('configuration and failures', () => {
  it('production without SESSION_SECRET -> 500 envelope on staff routes, no stack', async () => {
    const r = await call('/api/staff/queues', { headers: { Cookie: 'rb_staff_session=x' } }, { SESSION_SECRET: '' });
    expect(r.status).toBe(500);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body['error']).toEqual({ code: 'SERVER_ERROR', details: { retryable: false } });
    expect(JSON.stringify(body)).not.toMatch(/at |stack|SESSION_SECRET/);
  });

  it('an unreachable store -> 503 SERVER_ERROR retryable', async () => {
    const broken = { idFromName: () => ({}), get: () => ({ getMeta: () => Promise.reject(new Error('reset')) }) };
    const r = await call('/api/public/meta', {}, { BOOKING_STORE: broken });
    expect(r.status).toBe(503);
    expect(((await r.json()) as { error: unknown }).error).toEqual({ code: 'SERVER_ERROR', details: { retryable: true } });
  });
});
