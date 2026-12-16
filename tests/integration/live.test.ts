// Live channel (GET /api/staff/live, FEATURE_LIVE): WebSocket upgrade through the real Worker into the
// BookingStore. Checks: who may connect (cookie, Origin, upgrade header), that a committed change reaches open
// sockets as {"type":"changed"} with no data, that read-only calls send nothing, and that ending the session
// (logout, password change, deactivation) closes the socket with 4401.
import { exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, BASE, createStaff, DRAFT, inStore, loginOwner, reset, staffSchedule, webBook } from './helpers.ts';

const ORIGIN = BASE;

interface Client {
  ws: WebSocket;
  messages: string[];
  closed: Promise<{ code: number }>;
}

const open: WebSocket[] = [];

async function connect(cookie: string | null, headers: Record<string, string> = { Origin: ORIGIN }): Promise<Response> {
  const h: Record<string, string> = { Upgrade: 'websocket', ...headers };
  if (cookie) h['Cookie'] = cookie;
  return exports.default.fetch(new Request(`${BASE}/api/staff/live`, { headers: h }));
}

async function client(cookie: string): Promise<Client> {
  const res = await connect(cookie);
  expect(res.status).toBe(101);
  const ws = res.webSocket as WebSocket;
  const messages: string[] = [];
  const closed = new Promise<{ code: number }>((resolve) => ws.addEventListener('close', (e) => resolve({ code: e.code })));
  ws.addEventListener('message', (e) => {
    messages.push(String(e.data));
  });
  ws.accept();
  open.push(ws);
  return { ws, messages, closed };
}

/** Lets queued WebSocket messages arrive. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 10));
}

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeEach(async () => {
  await reset();
});

afterEach(() => {
  for (const ws of open.splice(0)) {
    try {
      ws.close(1000, 'test done');
    } catch {
      // already closed
    }
  }
});

describe('live channel: who may connect', () => {
  it('without a session cookie: 401, no socket', async () => {
    const res = await connect(null);
    expect(res.status).toBe(401);
    expect(res.webSocket).toBeNull();
  });

  it('from another site (cross-site WebSocket hijacking): 403', async () => {
    const cookie = await loginOwner();
    const res = await connect(cookie, { Origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { details: { reason: string } } }).error.details.reason).toBe('ORIGIN');
  });

  it('with no Origin header: 403', async () => {
    const cookie = await loginOwner();
    expect((await connect(cookie, {})).status).toBe(403);
  });

  it('a plain GET without Upgrade: 426', async () => {
    const cookie = await loginOwner();
    const r = await api('/api/staff/live', { cookie });
    expect(r.status).toBe(426);
  });

  it('an account that must still change its password: refused', async () => {
    const owner = await loginOwner();
    const created = await api('/api/staff/users', { cookie: owner, body: { username: 'fresh1', displayName: 'ใหม่', temporaryPassword: 'Temporary-Pass-2026' } });
    expect(created.status).toBe(201);
    const first = await api('/api/staff/session', { body: { username: 'fresh1', password: 'Temporary-Pass-2026' } });
    expect((await connect(first.cookie)).status).toBe(401);
  });

  it('features.live is reported to the client', async () => {
    const cookie = await loginOwner();
    const s = await api('/api/staff/session', { cookie });
    expect(s.body.features.live).toBe(true);
  });
});

describe('live channel: messages', () => {
  it('a web booking reaches every open staff socket as {"type":"changed"} with no data', async () => {
    const owner = await loginOwner();
    const staff = await createStaff(owner);
    const a = await client(owner);
    const b = await client(staff.cookie);
    const r = await webBook(DRAFT);
    expect(r.status).toBe(201);
    await waitFor(() => a.messages.length > 0 && b.messages.length > 0);
    for (const m of [...a.messages, ...b.messages]) expect(JSON.parse(m)).toEqual({ type: 'changed' });
    expect(a.messages.join()).not.toContain(DRAFT.customerName);
  });

  it('reads send nothing; a failed write sends at most one harmless "changed"', async () => {
    const owner = await loginOwner();
    const a = await client(owner);
    await staffSchedule(owner, '2026-12-16');
    await api('/api/staff/notifications/unread-count', { cookie: owner });
    await settle();
    expect(a.messages).toEqual([]);
    const bad = await webBook({ ...DRAFT, start: '10:15' }); // off the 30-minute grid
    expect(bad.status).toBe(422);
    await settle();
    expect(a.messages.length).toBeLessThanOrEqual(1);
  });

  it('ping is answered with pong without a store round trip', async () => {
    const owner = await loginOwner();
    const a = await client(owner);
    a.ws.send('ping');
    await waitFor(() => a.messages.includes('pong'));
  });
});

describe('live channel: the session ends, the socket closes (4401)', () => {
  it('logout', async () => {
    const owner = await loginOwner();
    const a = await client(owner);
    expect((await api('/api/staff/session', { method: 'DELETE', cookie: owner })).status).toBe(204);
    expect((await a.closed).code).toBe(4401);
  });

  it('the owner deactivates a staff account: only that account\'s sockets close', async () => {
    const owner = await loginOwner();
    const staff = await createStaff(owner);
    const s = await client(staff.cookie);
    const o = await client(owner);
    const r = await api(`/api/staff/users/${staff.staffId}`, { method: 'PATCH', cookie: owner, body: { isActive: false } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await s.closed).code).toBe(4401);
    await settle();
    expect(await inStore((_i, state) => state.getWebSockets().length)).toBe(1);
    expect(o.ws.readyState).toBe(WebSocket.READY_STATE_OPEN);
  });

  it('a password change ends the old session\'s socket', async () => {
    const owner = await loginOwner();
    const staff = await createStaff(owner);
    const s = await client(staff.cookie);
    const r = await api('/api/staff/me/password', { cookie: staff.cookie, body: { currentPassword: staff.password, newPassword: 'Another-Pass-2026-x' } });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    expect((await s.closed).code).toBe(4401);
  });
});
