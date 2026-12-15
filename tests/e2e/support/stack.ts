// Helpers for E2E on the real stack (wrangler dev + Durable Object, APP_TEST_MODE=1).
// State is reset through the test-only routes before every test; the clock is pinned on the server, and the
// browser clock is pinned to the same instant so on-screen "now" text matches (page.clock does not affect the server).
import { mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { E2E_OWNER_PASSWORD, E2E_STAFF_PASSWORD } from './credentials.ts';

export const OWNER = { username: 'owner', password: E2E_OWNER_PASSWORD } as const;
export const DEMO_STAFF = { username: 'staff-morning', password: E2E_STAFF_PASSWORD } as const;
export const PROD_BASE = 'http://127.0.0.1:8791'; // APP_TEST_MODE=0 server

/** Tue 15 Dec 2026 09:00 Asia/Bangkok — the reference "today" of docs/traceability.md §3. */
export const T0 = '2026-12-15T02:00:00Z';

export async function resetStack(request: APIRequestContext, opts: { now?: string; scenario?: 'demo' } = {}): Promise<void> {
  const res = await request.post('/api/__test__/reset', { data: { now: opts.now ?? T0, ...(opts.scenario ? { scenario: opts.scenario } : {}) } });
  expect(res.status(), await res.text()).toBe(200);
}

export async function setServerClock(request: APIRequestContext, now: string): Promise<void> {
  const res = await request.put('/api/__test__/clock', { data: { now } });
  expect(res.status(), await res.text()).toBe(200);
}

export async function armFault(request: APIRequestContext, point: string | null): Promise<void> {
  const res = await request.put('/api/__test__/faults', { data: { point } });
  expect(res.status(), await res.text()).toBe(200);
}

/** Resets the server and pins the browser clock to the same instant (fixed, timers still run). */
export async function freshStart(page: Page, opts: { now?: string; scenario?: 'demo' } = {}): Promise<void> {
  await resetStack(page.request, opts);
  await page.clock.setFixedTime(new Date(opts.now ?? T0));
}

/** Logs in through the API on the page's own cookie jar (fast path for tests that are not about login). */
export async function loginApi(page: Page, who: { username: string; password: string } = OWNER): Promise<void> {
  const res = await page.request.post('/api/staff/session', { data: who });
  expect(res.status(), await res.text()).toBe(200);
}

export interface CreatedBooking {
  bookingId?: number;
  publicRef: string;
  version?: number;
}

let keySeq = 0;
export const idemKey = () => `e2e-key-${Date.now()}-${(keySeq += 1)}-abcdef`;

/** Customer booking through the public API (setup only). */
export async function apiPublicBooking(request: APIRequestContext, body: Record<string, unknown>): Promise<CreatedBooking> {
  const res = await request.post('/api/public/bookings', { data: body, headers: { 'Idempotency-Key': idemKey() } });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).booking as CreatedBooking;
}

/** Staff booking through the API with the given request context's session (setup only). */
export async function apiStaffBooking(request: APIRequestContext, body: Record<string, unknown>): Promise<{ bookingId: number; publicRef: string; version: number }> {
  const res = await request.post('/api/staff/bookings', { data: { source: 'STAFF_PHONE', ...body }, headers: { 'Idempotency-Key': idemKey() } });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).booking;
}

export const customer = (over: Record<string, unknown> = {}) => ({
  customerName: 'คุณทดสอบ ระบบ', phone: '0812345678', partySize: 2, ...over,
});

// ---------------------------------------------------------------------------------------------
// Assertions used across specs
// ---------------------------------------------------------------------------------------------

/** axe on the current page/state: no serious or critical violations (WCAG 2.x A/AA + best practice tags). */
export async function expectNoSeriousA11y(page: Page, label: string): Promise<void> {
  // Measure the settled state: mid fade-in, colours are partly transparent and contrast is misread.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect?.getTiming().iterations !== Infinity).map((x) => x.finished.catch(() => undefined))));
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${label}: ${v.id} (${v.impact}) ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([]);
}

/** WCAG 1.4.10: the document never scrolls sideways (tables scroll inside their own box). */
export async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(m.sw, `${label}: scrollWidth ${m.sw} > innerWidth ${m.iw}`).toBeLessThanOrEqual(m.iw);
}

const here = dirname(fileURLToPath(import.meta.url));
const EVIDENCE = resolve(here, '../../../../evidence/screenshots');

/** Screenshot dir: the hackathon evidence folder when it exists (local), else test-results (CI). */
export function shotPath(kind: 'mobile' | 'desktop', name: string): string {
  const base = process.env['E2E_SHOTS_DIR'] ?? (existsSync(EVIDENCE) ? EVIDENCE : resolve(here, '../../../test-results/screenshots'));
  const dir = join(base, kind);
  mkdirSync(dir, { recursive: true });
  return join(dir, `${name}.png`);
}

export function kindOf(info: TestInfo | { width: number }): 'mobile' | 'desktop' {
  const w = 'width' in info ? info.width : (info.project.use.viewport?.width ?? 1280);
  return w < 840 ? 'mobile' : 'desktop';
}

/** Picks a radio-tile by test id (the native input is visually hidden under its label). */
export async function pick(page: Page, testId: string): Promise<void> {
  const input = page.getByTestId(testId);
  // Centre it first, as a user would scroll: at the edge it can sit under the sticky action bar.
  await input.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await input.check({ force: true });
}
