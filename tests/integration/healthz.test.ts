// Smoke test: proves the Workers Vitest integration (workerd + Durable Object binding) is wired up.
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('worker skeleton (runs in workerd)', () => {
  it('GET /api/healthz returns ok, version and serverNow', async () => {
    const res = await exports.default.fetch('http://example.com/api/healthz');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; version: string; serverNow: string };
    expect(body.ok).toBe(true);
    expect(body.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(body.serverNow).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  it('the BookingStore Durable Object binding answers RPC', async () => {
    const stub = env.BOOKING_STORE.get(env.BOOKING_STORE.idFromName('main'));
    const r = await stub.getMeta({ receivedAt: Date.now(), ip: 'test', requestId: 'r1' });
    expect(r.ok).toBe(true);
  });
});
