// Responsive layout contract on the real stack (ux-guidelines §11). For each viewport, every main page:
// - the document never scrolls sideways (scrollWidth <= innerWidth; wide tables scroll inside their own box),
// - the page's primary action is visible and fully on screen horizontally,
// - no serious/critical axe violations,
// and a screenshot goes to evidence/screenshots/{mobile,desktop}/. Plus 320 px reflow on /book (WCAG 1.4.10).
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  apiPublicBooking, customer, expectNoHorizontalOverflow, expectNoSeriousA11y, freshStart, kindOf, loginApi, pick, shotPath,
} from './support/stack.ts';

const VIEWPORTS = [
  { width: 360, height: 800 }, { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 768, height: 1024 },
  { width: 1024, height: 768 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 },
] as const;

async function expectPrimary(page: Page, action: Locator, label: string): Promise<void> {
  await expect(action, `${label}: primary action`).toBeVisible();
  await action.scrollIntoViewIfNeeded();
  const box = await action.boundingBox();
  const vw = page.viewportSize()?.width ?? 0;
  expect(box, `${label}: primary action has a box`).not.toBeNull();
  if (box) {
    expect(box.x, `${label}: primary action starts on screen`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${label}: primary action ends on screen`).toBeLessThanOrEqual(vw + 0.5);
    expect(box.height, `${label}: target size`).toBeGreaterThanOrEqual(24);
  }
}

async function check(page: Page, vp: { width: number; height: number }, name: string, primary: Locator): Promise<void> {
  const label = `${name} @${vp.width}x${vp.height}`;
  await page.evaluate(() => document.fonts.ready);
  await expectNoHorizontalOverflow(page, label);
  await expectPrimary(page, primary, label);
  await expectNoSeriousA11y(page, label);
  await page.screenshot({ path: shotPath(kindOf(vp), `${name}-${vp.width}x${vp.height}`), fullPage: false });
}

for (const vp of VIEWPORTS) {
  test(`layout contract @${vp.width}x${vp.height}`, async ({ page }) => {
    await page.setViewportSize(vp);
    await freshStart(page, { scenario: 'demo' });

    // Customer: /book with a selection (the "next" button lives in a sticky bar on small screens).
    await page.goto('/book?date=2026-12-16');
    await pick(page, 'room-option-B');
    await pick(page, 'start-option-1400');
    await pick(page, 'duration-option-60');
    const next = page.getByTestId('go-details');
    if (vp.width < 840) await expect(next, 'sticky next button is on screen without scrolling').toBeInViewport();
    await check(page, vp, '01-book', next);

    await next.click();
    await page.getByTestId('field-customerName').fill('คุณทดสอบ จอกว้าง');
    await page.getByTestId('field-phone').fill('0812345678');
    await page.getByTestId('field-partySize').fill('2');
    await check(page, vp, '02-details', page.getByTestId('submit-booking'));
    await page.getByTestId('submit-booking').click();
    await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
    await check(page, vp, '03-done', page.getByTestId('booking-ref'));

    await page.goto('/status');
    await check(page, vp, '04-status', page.getByTestId('lookup-submit'));

    await page.goto('/staff/login');
    await check(page, vp, '05-staff-login', page.getByTestId('login-submit'));

    // Staff (owner).
    await loginApi(page);
    await page.goto('/staff');
    await expect(page.getByTestId('board-updated')).toContainText('อัปเดตล่าสุด');
    const add = vp.width >= 1024 ? page.getByTestId('add-booking') : page.getByTestId('add-booking-fab');
    await check(page, vp, '06-staff-board', add);
    // Staff header stays one row below 840px (gap g): brand, bell and "เมนู" only.
    if (vp.width < 840) {
      const h = await page.locator('header.ui-header').boundingBox();
      expect(h?.height ?? 999, 'staff header height').toBeLessThan(90);
      await expect(page.getByTestId('staff-menu-button')).toBeVisible();
    }

    const web = await apiPublicBooking(page.request, { roomId: 'D', date: '2026-12-17', start: '10:00', end: '11:00', ...customer() });
    const sched = await (await page.request.get('/api/staff/schedule?date=2026-12-17')).json();
    const id = sched.bookings.find((b: { publicRef: string }) => b.publicRef === web.publicRef).bookingId as number;
    await page.goto(`/staff/bookings/${id}`);
    await expect(page.getByTestId('booking-detail')).toBeVisible();
    await check(page, vp, '07-staff-detail', page.getByTestId('action-confirm'));

    await page.goto('/staff/bookings/new?date=2026-12-18');
    await check(page, vp, '08-staff-new', page.getByTestId('nb-submit'));

    await page.goto('/staff/queues');
    await expect(page.getByTestId('queues-updated')).toContainText('อัปเดตล่าสุด');
    await check(page, vp, '09-staff-queues', page.getByTestId('queues-refresh'));

    await page.goto('/staff/closed-dates');
    await check(page, vp, '10-staff-closed-dates', page.getByTestId('closed-date-submit'));

    await page.goto('/staff/users');
    await check(page, vp, '11-staff-users', page.getByTestId('add-user'));
  });
}

test('320 px reflow on /book (WCAG 1.4.10): no sideways scroll at 320 CSS px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await freshStart(page);
  await page.goto('/book?date=2026-12-16');
  await expect(page.getByTestId('room-option-A')).toBeAttached();
  await expectNoHorizontalOverflow(page, '/book 320 empty');
  await pick(page, 'room-option-C');
  await pick(page, 'start-option-1000');
  await pick(page, 'duration-option-240');
  await expectNoHorizontalOverflow(page, '/book 320 selected');
  await expectPrimary(page, page.getByTestId('go-details'), '/book 320');
  await expectNoSeriousA11y(page, '/book 320');
  await page.screenshot({ path: shotPath('mobile', '01-book-320x640'), fullPage: true });
});
