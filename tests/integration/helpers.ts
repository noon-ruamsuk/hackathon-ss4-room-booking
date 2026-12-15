// Integration helpers: requests go through the real Worker (exports.default.fetch) into the real Durable
// Object in workerd. Each test starts with /api/__test__/reset, which wipes data and pins the clock.
import { env, exports } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { expect } from 'vitest';
import type { BookingStore } from '../../src/store/booking-store.ts';

export const BASE = 'https://ss4.test';
export const OWNER = { username: 'owner', password: 'test-owner-password' };
/** Tuesday 15 Dec 2026 09:00 Asia/Bangkok (traceability §3 test clock). */
export const T0 = '2026-12-15T02:00:00Z';

export interface ApiResult<T = any> {
  status: number;
  body: T;
  headers: Headers;
  cookie: string | null; // rb_staff_session=... from Set-Cookie
  setCookie: string | null;
}

export interface Call {
  method?: string;
  body?: unknown;
  rawBody?: string;
  cookie?: string | null;
  headers?: Record<string, string>;
  idempotencyKey?: string;
}

export async function api<T = any>(path: string, call: Call = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { ...(call.headers ?? {}) };
  let body: string | undefined;
  if (call.rawBody !== undefined) body = call.rawBody;
  else if (call.body !== undefined) {
    body = JSON.stringify(call.body);
    headers['Content-Type'] ??= 'application/json';
  }
  if (call.cookie) headers['Cookie'] = call.cookie;
  if (call.idempotencyKey) headers['Idempotency-Key'] = call.idempotencyKey;
  const method = call.method ?? (body !== undefined ? 'POST' : 'GET');
  const res = await exports.default.fetch(new Request(`${BASE}${path}`, body === undefined ? { method, headers } : { method, headers, body }));
  const text = await res.text();
  const setCookie = res.headers.get('Set-Cookie');
  const m = setCookie ? /(rb_staff_session=[^;]*)/.exec(setCookie) : null;
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T, headers: res.headers, cookie: m ? (m[1] as string) : null, setCookie };
}

export function store(): DurableObjectStub<BookingStore> {
  return env.BOOKING_STORE.get(env.BOOKING_STORE.idFromName('main')) as unknown as DurableObjectStub<BookingStore>;
}

export function inStore<R>(fn: (instance: BookingStore, state: DurableObjectState) => R | Promise<R>): Promise<R> {
  return runInDurableObject(store(), fn);
}

export async function reset(now: string = T0, scenario?: string): Promise<void> {
  const r = await api('/api/__test__/reset', { body: scenario ? { now, scenario } : { now } });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  await inStore((s) => s.setPushGatewayForTest(null));
}

export async function setClock(now: string): Promise<void> {
  const r = await api('/api/__test__/clock', { method: 'PUT', body: { now } });
  expect(r.status).toBe(200);
}

export async function setFault(point: 'afterClaimsWritten' | 'beforeCommit' | null): Promise<void> {
  const r = await api('/api/__test__/faults', { method: 'PUT', body: { point } });
  expect(r.status).toBe(200);
}

export async function sweep(now?: string): Promise<void> {
  const r = await api('/api/__test__/sweep', { body: now ? { now } : {} });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

export async function login(username: string, password: string): Promise<string> {
  const r = await api('/api/staff/session', { body: { username, password } });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.cookie).not.toBeNull();
  return r.cookie as string;
}

export function loginOwner(): Promise<string> {
  return login(OWNER.username, OWNER.password);
}

let staffSeq = 0;
/** Creates a STAFF account as the owner, then logs in and sets a permanent password. */
export async function createStaff(ownerCookie: string, username = `staff${++staffSeq}`): Promise<{ cookie: string; staffId: string; username: string; password: string }> {
  const temp = 'Temporary-Pass-2026';
  const created = await api('/api/staff/users', { cookie: ownerCookie, body: { username, displayName: `พนักงาน ${username}`, temporaryPassword: temp } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const first = await login(username, temp);
  const password = 'Permanent-Pass-2026';
  const changed = await api('/api/staff/me/password', { cookie: first, body: { currentPassword: temp, newPassword: password } });
  expect(changed.status, JSON.stringify(changed.body)).toBe(204);
  return { cookie: changed.cookie as string, staffId: created.body.user.staffId, username, password };
}

let keySeq = 0;
export function newKey(): string {
  return `test-key-${Date.now()}-${++keySeq}-abcdef`;
}

export const DRAFT = {
  roomId: 'A',
  date: '2026-12-16',
  start: '10:00',
  end: '12:00',
  customerName: 'สมชาย ใจดี',
  phone: '081-234-5678',
  partySize: 3,
};

let ipSeq = 0;
/** A fresh client IP per call, so per-IP limits only matter in the tests about them. */
export function freshIp(): Record<string, string> {
  ipSeq++;
  return { 'CF-Connecting-IP': `198.51.100.${ipSeq % 250}`, 'X-Test-Seq': String(ipSeq) };
}

export function webBook(draft: Record<string, unknown> = DRAFT, key = newKey()) {
  return api('/api/public/bookings', { body: draft, idempotencyKey: key, headers: freshIp() });
}

export function staffBook(cookie: string, draft: Record<string, unknown>, key = newKey()) {
  return api('/api/staff/bookings', { cookie, body: { source: 'STAFF_PHONE', ...draft }, idempotencyKey: key });
}

export async function detail(cookie: string, bookingId: number) {
  const r = await api(`/api/staff/bookings/${bookingId}`, { cookie });
  expect(r.status).toBe(200);
  return r.body;
}

export function mutate(cookie: string, bookingId: number, op: string, body: Record<string, unknown>) {
  return api(`/api/staff/bookings/${bookingId}/${op}`, { cookie, body });
}

export async function staffSchedule(cookie: string, date: string) {
  const r = await api(`/api/staff/schedule?date=${date}`, { cookie });
  expect(r.status).toBe(200);
  return r.body;
}

export async function claimsOf(bookingId: number): Promise<{ room_id: string; slot_start_utc: string; slot_kind: string }[]> {
  return inStore((_s, state) =>
    state.storage.sql.exec<{ room_id: string; slot_start_utc: string; slot_kind: string }>(
      'SELECT room_id, slot_start_utc, slot_kind FROM room_slot_claims WHERE booking_id = ? ORDER BY slot_start_utc', bookingId,
    ).toArray(),
  );
}

export function sqlAll<T extends Record<string, SqlStorageValue>>(query: string, ...bindings: unknown[]): Promise<T[]> {
  return inStore((_s, state) => state.storage.sql.exec<T>(query, ...bindings).toArray());
}

export async function expectInvariants(): Promise<void> {
  const problems = await inStore((s) => s.invariantProblems());
  expect(problems).toEqual([]);
}
