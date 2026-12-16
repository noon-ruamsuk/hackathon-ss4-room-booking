// Group 4 · Staff pages on production. Runs only with STAFF_USERNAME + STAFF_PASSWORD in the environment (an OWNER
// account whose password was already changed). Logs in ONCE (login limit: 5 per 5 min) and shares that page across
// the serial tests. Never changes a password, never creates or deactivates an account, never closes a date.
// The only writes: confirm + cancel (reason OTHER) of the suite's own QA bookings (name "ทดสอบระบบ (QA)", phone
// 0999999999), which is the cleanup for booking.spec.ts and any earlier run.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  addDays, evidence, expectNoSeriousA11y, getMeta, pick, QA_CUSTOMER, readLedger, recordCleaned, thaiShortDate, type Meta,
} from './support.ts';

const USERNAME = process.env['STAFF_USERNAME'];
const PASSWORD = process.env['STAFF_PASSWORD'];

interface StaffBooking {
  bookingId: number; publicRef: string; customerName: string; phone: string; date: string; version: number;
  status: { lifecycle: string; approval: string; confirmation: string; arrival: string };
}

test.describe.configure({ mode: 'serial' });
// No trace here: a Playwright trace records every typed value, so it would store the owner's password on disk.
// Screenshots stay on (the password field is type=password, so it shows as dots).
test.use({ trace: 'off' });

test.describe('[4 staff] staff pages (OWNER)', () => {
  test.skip(!USERNAME || !PASSWORD, 'staff group skipped: STAFF_USERNAME and STAFF_PASSWORD are not set (run with an OWNER account whose password was already changed)');

  let context: BrowserContext;
  let page: Page;
  let meta: Meta;
  let loggedIn = false; // OWNER with a changed password: staff APIs are usable
  let signedIn = false; // a session cookie exists
  let target: StaffBooking | undefined;

  /** Every ACTIVE QA booking from today to the last web day plus any date in the ledger. */
  async function findQaBookings(): Promise<StaffBooking[]> {
    const dates = new Set<string>(readLedger().created.map((c) => c.date));
    for (let i = 0; i <= meta.rules.webMaxAdvanceDays; i += 1) dates.add(addDays(meta.today, i));
    const found: StaffBooking[] = [];
    for (const date of [...dates].sort()) {
      if (date < meta.today) continue;
      const r = await page.request.get(`/api/staff/schedule?date=${date}`);
      expect(r.status(), `schedule ${date}`).toBe(200);
      const { bookings } = (await r.json()) as { bookings: StaffBooking[] };
      for (const b of bookings) {
        if (b.customerName.startsWith(QA_CUSTOMER.customerName) && b.phone === QA_CUSTOMER.phone && b.status.lifecycle === 'ACTIVE') found.push({ ...b, date });
      }
    }
    return found;
  }

  /** API fallback: cancel (reason OTHER) every QA booking still active. */
  async function sweep(how: string): Promise<string[]> {
    const done: string[] = [];
    for (const b of await findQaBookings()) {
      const r = await page.request.post(`/api/staff/bookings/${b.bookingId}/cancel`, { data: { expectedVersion: b.version, reasonCode: 'OTHER' } });
      expect(r.status(), `${b.publicRef}: ${await r.text()}`).toBe(200);
      recordCleaned(b.publicRef, how);
      done.push(b.publicRef);
    }
    return done;
  }

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({ locale: 'th-TH', timezoneId: 'Asia/Bangkok', viewport: { width: 1280, height: 800 }, baseURL: test.info().project.use.baseURL });
    // trace: 'on' in the config also records contexts made from the browser fixture.
    page = await context.newPage();
  });

  test.afterAll(async () => {
    // Fallback if a test failed before the cleanup/logout tests ran: cancel leftovers, then end the session.
    try {
      if (loggedIn) {
        const left = await sweep('afterAll API fallback (cancel, OTHER)');
        if (left.length) console.log(`[postdeploy] fallback cancelled: ${left.join(', ')}`);
      }
    } finally {
      if (signedIn) await page.request.delete('/api/staff/session');
    }
    await context.close();
  });

  test('login (OWNER, password already changed)', async ({}, info) => {
    meta = await getMeta(page.request);
    await page.goto('/staff/login');
    await expectNoSeriousA11y(page, 'login');
    await page.getByTestId('login-username').fill(USERNAME!);
    await page.getByTestId('login-password').fill(PASSWORD!);
    await page.getByTestId('login-submit').click();
    await expect(page).not.toHaveURL(/\/staff\/login/);
    // Sign out in afterAll even when the checks below fail; the API sweep runs only for a usable OWNER session.
    signedIn = true;
    expect(page.url(), 'this account still has a temporary password; the suite never changes passwords. Change it by hand first.').not.toMatch(/\/staff\/password/);
    const me = (await (await page.request.get('/api/staff/session')).json()) as { user: { role: string; mustChangePassword: boolean } };
    expect(me.user.role, 'the staff group needs an OWNER account').toBe('OWNER');
    expect(me.user.mustChangePassword).toBe(false);
    loggedIn = true;
    await evidence(page, info, 'staff-1-after-login', false);
  });

  test('board shows today', async ({}, info) => {
    await page.goto('/staff');
    await expect(page.getByRole('heading', { level: 1, name: 'ตารางห้อง' })).toBeVisible();
    await expect(page.getByTestId('board-date')).toContainText(thaiShortDate(meta.today));
    await page.waitForLoadState('networkidle');
    await expectNoSeriousA11y(page, 'board');
    await evidence(page, info, 'staff-2-board-today');
  });

  test('booking detail of the suite\'s own booking', async ({}, info) => {
    const qa = await findQaBookings();
    const ledgerRefs = new Set(readLedger().created.map((c) => c.ref));
    target = qa.find((b) => ledgerRefs.has(b.publicRef) && b.status.approval === 'NOT_REQUIRED' && b.status.confirmation === 'UNCONFIRMED') ?? qa[0];
    test.skip(!target, 'no active QA booking to open (run the customer project first, or it was already cleaned up)');
    await page.goto(`/staff/bookings/${target!.bookingId}`);
    await expect(page.getByTestId('booking-detail')).toBeVisible();
    await expect(page.getByRole('heading', { name: target!.customerName })).toBeVisible();
    await expect(page.getByTestId('detail-when')).toBeVisible();
    await expectNoSeriousA11y(page, 'detail');
    await evidence(page, info, 'staff-3-detail');
  });

  test('queues page', async ({}, info) => {
    await page.goto('/staff/queues');
    await expect(page.getByRole('heading', { level: 1, name: 'งานรอติดตาม' })).toBeVisible();
    await expect(page.getByTestId('queues-updated')).toContainText('อัปเดตล่าสุด'); // loaded (lists may be empty)
    await expect(page.getByText('รอร้านอนุมัติ').or(page.getByTestId('queues-tab-approval')).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoSeriousA11y(page, 'queues');
    await evidence(page, info, 'staff-4-queues');
  });

  test('bell opens the notification panel (read-only: nothing marked read)', async ({}, info) => {
    await page.goto('/staff');
    await page.getByTestId('bell-button').click();
    await expect(page.getByTestId('notif-panel')).toBeVisible();
    await expectNoSeriousA11y(page, 'notification panel');
    await evidence(page, info, 'staff-5-bell', false);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('notif-panel')).toBeHidden();
  });

  test('closed dates page (view only)', async ({}, info) => {
    await page.goto('/staff/closed-dates');
    await expect(page.getByRole('heading', { level: 1, name: 'วันปิดร้าน' })).toBeVisible();
    await expect(page.getByTestId('closed-dates-page')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoSeriousA11y(page, 'closed dates');
    await evidence(page, info, 'staff-6-closed-dates');
  });

  test('users page (owner, view only)', async ({}, info) => {
    await page.goto('/staff/users');
    await expect(page.getByRole('heading', { level: 1, name: 'บัญชีพนักงาน' })).toBeVisible();
    await expect(page.getByTestId('users-page')).toBeVisible();
    await expect(page.getByTestId('add-user')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoSeriousA11y(page, 'users');
    await evidence(page, info, 'staff-7-users');
  });

  test('confirm then cancel (reason OTHER) the suite\'s booking: cleanup', async ({}, info) => {
    test.skip(!target, 'no QA booking to clean up');
    const b = target!;
    await page.goto(`/staff/bookings/${b.bookingId}`);
    await expect(page.getByTestId('booking-detail')).toBeVisible();
    await page.getByTestId('action-confirm').click();
    await expect(page.getByTestId('status-confirmation')).toContainText('ยืนยันแล้ว');
    await evidence(page, info, 'staff-8-confirmed', false);

    await page.getByTestId('action-cancel').click();
    await expect(page.getByTestId('dialog-cancel')).toBeVisible();
    await pick(page, 'cancel-reason-OTHER');
    await expectNoSeriousA11y(page, 'cancel dialog');
    await page.getByTestId('dialog-cancel-submit').click();
    await expect(page.getByText(/ยกเลิกการจองแล้ว/)).toBeVisible();
    await page.goto(`/staff/bookings/${b.bookingId}`);
    await expect(page.getByTestId('detail-closed')).toBeVisible();
    recordCleaned(b.publicRef, 'staff UI: confirm then cancel (OTHER)');
    await evidence(page, info, 'staff-9-cancelled', false);

    // Customer side agrees: the slot is free again and /status shows the booking cancelled.
    const lookup = await page.request.post('/api/public/bookings/lookup', { data: { publicRef: b.publicRef, phoneLast4: QA_CUSTOMER.last4 } });
    expect(((await lookup.json()) as { booking: { status: { lifecycle: string } } }).booking.status.lifecycle).toBe('CANCELLED');

    // Anything else the suite left behind (earlier runs, a stray API booking): cancel through the API.
    const others = await sweep('staff API sweep (cancel, OTHER)');
    if (others.length) info.annotations.push({ type: 'also-cancelled', description: others.join(', ') });
    expect(await findQaBookings(), 'no active QA booking left').toEqual([]);
  });

  test('logout ends the session', async ({}, info) => {
    const compact = page.getByTestId('staff-menu-button');
    await page.goto('/staff');
    if (await compact.isVisible()) await compact.click();
    else await page.getByTestId('account-menu-button').click();
    await page.getByTestId('logout').click();
    await expect(page).toHaveURL(/\/staff\/login/);
    loggedIn = false;
    expect((await page.request.get('/api/staff/session')).status()).toBe(401);
    await evidence(page, info, 'staff-10-logged-out', false);
  });
});
