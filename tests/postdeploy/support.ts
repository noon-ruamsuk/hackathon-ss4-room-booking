// Helpers for the post-deploy suite (production, APP_TEST_MODE=0). Nothing here resets state or moves a clock:
// every value is derived from the live server (GET /api/public/meta, /api/public/schedule).
// Bookings the suite makes use QA_CUSTOMER so a human (or the staff spec) can find and cancel them.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

import { expectNoSeriousA11y as axeCheck } from '../e2e/support/stack.ts';

export { expectNoHorizontalOverflow, pick } from '../e2e/support/stack.ts';

export const QA_CUSTOMER = {
  customerName: 'ทดสอบระบบ (QA)',
  phone: '0999999999',
  last4: '9999',
  partySize: '2',
  notes: 'รายการทดสอบหลังขึ้นระบบ (post-deploy QA) โปรดยกเลิกได้',
} as const;

const here = dirname(fileURLToPath(import.meta.url));
const APP = resolve(here, '../..');
const STATE_FILE = process.env['POSTDEPLOY_STATE'] ?? join(APP, '.postdeploy', 'state.json');
/** Hackathon evidence folder (local layout); CI or other machines fall back to the test output folder. */
const EVIDENCE = resolve(APP, '../../ss5-deploy/evidence/deploy');

// ---------------------------------------------------------------------------------------------
// Live server facts
// ---------------------------------------------------------------------------------------------

export interface Meta {
  serverNow: string;
  today: string;
  rules: { webMaxAdvanceDays: number; webMinLeadMinutes: number; openDaysOfWeek: number[]; openTime: string; closeTime: string };
  rooms: { roomId: string; displayName: string; capacity: number }[];
}

export interface Cell { start: string; state: string }
export interface PublicSchedule {
  serverNow: string;
  closedLabel: string | null;
  schedule: { date: string; closedBy: string | null; rooms: { roomId: string; cells: Cell[] }[] };
}

export async function getMeta(request: APIRequestContext): Promise<Meta> {
  const r = await request.get('/api/public/meta');
  expect(r.status(), await r.text()).toBe(200);
  return (await r.json()) as Meta;
}

export async function getSchedule(request: APIRequestContext, date: string): Promise<PublicSchedule> {
  const r = await request.get(`/api/public/schedule?date=${date}`);
  expect(r.status(), await r.text()).toBe(200);
  return (await r.json()) as PublicSchedule;
}

/** YYYY-MM-DD + n days (calendar arithmetic in UTC, so no DST/offset issues). */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export const toMin = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toHHMM = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Minutes since local midnight in Asia/Bangkok (UTC+7, no DST) for an ISO UTC instant. */
export function bangkokMinutes(iso: string): number {
  const d = new Date(Date.parse(iso) + 7 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
/** "16 ธ.ค. 2569" (the staff board date label). */
export function thaiShortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${d} ${TH_MONTHS[m - 1]} ${y + 543}`;
}

export interface FreeSlot { date: string; roomId: string; start: string; end: string }

/**
 * A 1-hour slot that is free now, far in the web window (counting down from the last web day) and on an open day.
 * The block plus the 30-min cleaning buffer must be FREE, so the booking cannot touch anyone else's.
 * Late afternoon first: least likely to collide with a real customer at demo time.
 */
export async function findFarFreeSlot(request: APIRequestContext, meta: Meta): Promise<FreeSlot> {
  const last = meta.rules.webMaxAdvanceDays;
  for (let offset = last - 4; offset >= 7; offset -= 1) {
    const date = addDays(meta.today, offset);
    if (!meta.rules.openDaysOfWeek.includes(dayOfWeek(date))) continue;
    const s = await getSchedule(request, date);
    if (s.schedule.closedBy !== null || s.closedLabel !== null) continue;
    for (const roomId of ['D', 'C', 'B', 'A']) {
      const cells = s.schedule.rooms.find((r) => r.roomId === roomId)?.cells ?? [];
      const free = new Set(cells.filter((c) => c.state === 'FREE').map((c) => c.start));
      for (let start = toMin('18:00'); start >= toMin('13:00'); start -= 30) {
        const need = [start, start + 30, start + 60].map(toHHMM); // 1 h + cleaning buffer
        if (need.every((t) => free.has(t))) return { date, roomId, start: toHHMM(start), end: toHHMM(start + 60) };
      }
    }
  }
  throw new Error('no free 1-hour slot found in the web window: cannot run the booking flow safely');
}

/** The next date (from today) that falls on the given weekday. */
export function nextWeekday(today: string, dow: number): string {
  for (let i = 0; i < 7; i += 1) if (dayOfWeek(addDays(today, i)) === dow) return addDays(today, i);
  throw new Error('unreachable');
}

// ---------------------------------------------------------------------------------------------
// Browser checks
// ---------------------------------------------------------------------------------------------

const axeRunning = new WeakSet<Page>();

/**
 * axe (as in the E2E suite). While it runs, axe-core fetches cross-origin stylesheets to build the CSSOM; the site's
 * CSP (connect-src 'self') blocks that fetch of the Google Fonts CSS and Chrome logs a CSP error. That error is
 * caused by the test tool, not by the site, so watchConsole ignores exactly that message while axe is running.
 */
export async function expectNoSeriousA11y(page: Page, label: string): Promise<void> {
  axeRunning.add(page);
  try {
    await axeCheck(page, label);
  } finally {
    axeRunning.delete(page);
  }
}

const AXE_CSSOM_FETCH = /^Connecting to 'https:\/\/fonts\.googleapis\.com\/[^']*' violates the following Content Security Policy directive: "connect-src 'self'"/;

/**
 * Production defect seen on 16 Dec 2026 (version e6fc6fad): Cloudflare Web Analytics is auto-injected into the HTML
 * (static.cloudflareinsights.com/beacon.min.js) and the app's CSP (script-src 'self') blocks it on every page.
 * Page tests report it as an annotation; ops.spec.ts has one dedicated test that FAILS while it is present.
 */
export const CF_BEACON_BLOCKED = /^Loading the script 'https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js[^']*' violates the following Content Security Policy directive/;

/** An HTTP error the page is expected to get (Chrome logs every 4xx/5xx fetch as "Failed to load resource"). */
export interface ExpectedHttpError { path: string; status: number }

export interface ConsoleWatch {
  /** Every console error and uncaught page error, except the axe CSSOM fetch artifact. */
  all: () => string[];
  /**
   * As `all`, minus the known Cloudflare beacon defect (asserted separately in ops.spec.ts) and minus the
   * "Failed to load resource" lines of the listed expected answers (matched on the resource URL and status).
   */
  appErrors: (expected?: readonly ExpectedHttpError[]) => string[];
}

/** Collects console errors and uncaught page errors (CSP violations show up as console errors too). */
export function watchConsole(page: Page, info?: TestInfo): ConsoleWatch {
  const errors: { text: string; url: string }[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (axeRunning.has(page) && AXE_CSSOM_FETCH.test(text)) return;
    errors.push({ text, url: m.location().url });
    if (info && CF_BEACON_BLOCKED.test(text) && !info.annotations.some((a) => a.type === 'known-defect')) {
      info.annotations.push({ type: 'known-defect', description: 'CSP blocks the auto-injected Cloudflare Web Analytics beacon (see ops.spec.ts)' });
    }
  });
  page.on('pageerror', (e) => errors.push({ text: `pageerror: ${e.message}`, url: '' }));
  const isExpected = (e: { text: string; url: string }, expected: readonly ExpectedHttpError[]) => expected.some((x) =>
    e.text.startsWith(`Failed to load resource: the server responded with a status of ${x.status}`) && new URL(e.url || 'about:blank', 'https://x').pathname === x.path);
  return {
    all: () => errors.map((e) => (e.url ? `${e.text} [${e.url}]` : e.text)),
    appErrors: (expected = []) => errors.filter((e) => !CF_BEACON_BLOCKED.test(e.text) && !isExpected(e, expected)).map((e) => (e.url ? `${e.text} [${e.url}]` : e.text)),
  };
}

/** Blocks every POST to the public create route and counts attempts: for client-side checks that must never write. */
export async function forbidBookingWrites(page: Page): Promise<() => number> {
  let n = 0;
  await page.route('**/api/public/bookings', async (route) => {
    if (route.request().method() === 'POST') {
      n += 1;
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  return () => n;
}

// ---------------------------------------------------------------------------------------------
// Evidence: named screenshots (attached to the report and copied to the hackathon evidence folder)
// ---------------------------------------------------------------------------------------------

function shotsDir(info: TestInfo): string {
  const dir = process.env['POSTDEPLOY_SHOTS_DIR'] ?? (existsSync(EVIDENCE) ? join(EVIDENCE, 'screens') : info.outputPath('screens'));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export async function evidence(page: Page, info: TestInfo, name: string, fullPage = true): Promise<string> {
  const file = join(shotsDir(info), `${name}.png`);
  await page.screenshot({ path: file, fullPage });
  await info.attach(`evidence:${name}`, { path: file, contentType: 'image/png' });
  return file;
}

// ---------------------------------------------------------------------------------------------
// Created-booking ledger (.postdeploy/state.json, gitignored). Kept across runs so a later staff-only run can
// clean up, and so the Markdown summary lists every ref the suite ever made.
// ---------------------------------------------------------------------------------------------

export interface CreatedRef extends FreeSlot { ref: string; createdAt: string; via: string }
export interface CleanedRef { ref: string; at: string; how: string }
export interface Ledger { created: CreatedRef[]; cleaned: CleanedRef[] }

export function readLedger(): Ledger {
  if (!existsSync(STATE_FILE)) return { created: [], cleaned: [] };
  return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as Ledger;
}

function writeLedger(l: Ledger): void {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(l, null, 2)}\n`);
}

export function recordCreated(c: CreatedRef): void {
  const l = readLedger();
  if (!l.created.some((x) => x.ref === c.ref)) l.created.push(c);
  writeLedger(l);
}

export function recordCleaned(ref: string, how: string): void {
  const l = readLedger();
  if (!l.cleaned.some((x) => x.ref === ref)) l.cleaned.push({ ref, at: new Date().toISOString(), how });
  writeLedger(l);
}

export const STATE_PATH = STATE_FILE;
