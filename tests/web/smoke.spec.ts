import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const SHOTS = process.env['WEB_SHOTS_DIR'] ?? 'test-results/web-shots';

test.beforeEach(async ({ page }) => {
  // Turn on the dev-only mock API for this browser context.
  await page.goto('/book?mock=1');
  await page.evaluate(() => window.sessionStorage.clear());
});

test('/book renders the picker and enables the next step after a selection', async ({ page }, info) => {
  await page.goto('/book');
  await expect(page.getByRole('heading', { level: 1, name: 'จองห้องประชุม' })).toBeVisible();
  await expect(page.getByTestId('mock-flag')).toBeVisible();
  await expect(page.getByRole('heading', { name: '1. เลือกวัน' })).toBeVisible();
  await expect(page.getByTestId('week-prev')).toHaveAttribute('aria-disabled', 'true');
  const next = page.getByTestId('go-details');
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: `${SHOTS}/book-${info.project.name}.png`, fullPage: true });

  // Pick tomorrow-or-later open day so the result does not depend on the clock.
  await page.getByTestId('week-next').click();
  const day = page.locator('input[data-testid^="date-option-"]:not([disabled])').first();
  await day.check({ force: true });
  await page.getByTestId('room-option-D').check({ force: true });
  const free = page.locator('input[data-testid^="start-option-"]:not([disabled])').first();
  await free.check({ force: true });
  await expect(page.getByTestId('selection-summary')).toContainText('ห้อง D');
  await expect(next).not.toHaveAttribute('aria-disabled', 'true');

  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
});

test('/staff/login renders the login form', async ({ page }, info) => {
  await page.goto('/staff/login');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByLabel(/ชื่อผู้ใช้/)).toBeVisible();
  await expect(page.getByLabel(/รหัสผ่าน/)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/staff-login-${info.project.name}.png`, fullPage: true });
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([]);
});

test('customer books a room, sees the result and finds it on /status', async ({ page }, info) => {
  await page.goto('/book');
  await page.getByTestId('week-next').click();
  await page.locator('input[data-testid^="date-option-"]:not([disabled])').first().check({ force: true });
  await page.getByTestId('room-option-A').check({ force: true });
  await page.locator('input[data-testid^="start-option-"]:not([disabled])').first().check({ force: true });
  await page.getByTestId('go-details').click();
  await expect(page.getByRole('heading', { level: 1, name: 'กรอกข้อมูลผู้จอง' })).toBeFocused();

  await page.getByTestId('submit-booking').click();
  await expect(page.locator('.ui-error-summary')).toBeFocused();
  await expect(page.locator('.ui-error-summary')).toContainText('กรุณาแก้ไข 3 รายการก่อนส่ง');

  await page.getByTestId('field-customerName').fill('คุณทดสอบ ระบบ');
  await page.getByTestId('field-phone').fill('0812345678');
  await page.getByTestId('field-partySize').fill('2');
  await page.getByTestId('submit-booking').click();
  await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
  await expect(page.getByTestId('booking-status')).toContainText('กันห้องไว้แล้ว');
  const ref = (await page.getByTestId('booking-ref').innerText()).trim();
  await page.screenshot({ path: `${SHOTS}/book-done-${info.project.name}.png`, fullPage: true });

  await page.getByTestId('nav-status').click();
  await page.getByTestId('field-ref').fill(ref);
  await page.getByTestId('field-last4').fill('5678');
  await page.getByTestId('lookup-submit').click();
  await expect(page.getByTestId('lookup-result')).toContainText(ref);
  await page.getByTestId('field-last4').fill('0000');
  await page.getByTestId('lookup-submit').click();
  await expect(page.getByTestId('lookup-message')).toContainText('ไม่พบการจอง');
});

test('staff signs in, opens a booking and the notification panel', async ({ page }, info) => {
  await page.goto('/staff');
  await expect(page).toHaveURL(/\/staff\/login\?next=/);
  await page.getByTestId('login-username').fill('owner');
  await page.getByTestId('login-password').fill('owner-password');
  await page.getByTestId('login-submit').click();
  await expect(page.getByRole('heading', { level: 1, name: 'ตารางห้อง' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/staff-board-${info.project.name}.png`, fullPage: true });
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([]);

  const wide = (page.viewportSize()?.width ?? 0) >= 1024;
  await page.locator(wide ? '[data-testid^="board-block-"]' : '[data-testid^="open-booking-"]').first().click();
  await expect(page).toHaveURL(/\/staff\/bookings\/\d+/);
  await expect(page.getByTestId('detail-actions')).toBeVisible();
  // Focus is never lost to <body> after opening the detail (drawer or page).
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  await page.screenshot({ path: `${SHOTS}/staff-detail-${info.project.name}.png` });

  await page.goto('/staff');
  await page.getByTestId('bell-button').click();
  await expect(page.getByTestId('notif-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('bell-button')).toBeFocused();
});
