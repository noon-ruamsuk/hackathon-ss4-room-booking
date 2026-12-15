// Keyboard-only use on the real stack: a customer books a room with Tab / arrows / Space / Enter only, and
// staff run a destructive dialog (focus starts on the safe button, focus is trapped, Escape returns focus to
// the opener). The compact staff menu is checked the same way. No mouse clicks in these tests.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { apiStaffBooking, customer, expectNoSeriousA11y, freshStart, loginApi } from './support/stack.ts';

const isFocused = (loc: Locator) => loc.evaluate((el) => el === document.activeElement).catch(() => false);

/** Presses Tab until `target` (or, for a radio group, any radio in `group`) has focus. */
async function tabTo(page: Page, target: Locator, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await isFocused(target)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`could not reach ${target} with Tab in ${max} presses`);
}

async function focusInGroup(page: Page, radios: Locator, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await radios.evaluateAll((els) => els.some((el) => el === document.activeElement))) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('could not reach the radio group with Tab');
}

/** In a focused radio group, presses ArrowRight until `target` is checked. */
async function arrowTo(page: Page, target: Locator, max = 40): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.isChecked()) return;
    await page.keyboard.press('ArrowRight');
  }
  throw new Error(`arrow keys never reached ${target}`);
}

test('customer books with the keyboard only', async ({ page }) => {
  await freshStart(page);
  await page.goto('/book?date=2026-12-16');
  await expect(page.getByTestId('room-option-A')).toBeAttached();

  await focusInGroup(page, page.locator('[data-testid^="room-option-"]'));
  await arrowTo(page, page.getByTestId('room-option-B'));
  await expect(page.locator(':focus-visible')).toHaveCount(1); // a visible focus indicator exists

  await focusInGroup(page, page.locator('[data-testid^="start-option-"]'));
  await arrowTo(page, page.getByTestId('start-option-1000'));
  await focusInGroup(page, page.locator('[data-testid^="duration-option-"]'));
  await arrowTo(page, page.getByTestId('duration-option-90'));

  await tabTo(page, page.getByTestId('go-details'));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/book\/details/);

  // The h1 or the first field gets focus after navigation; Tab reaches each field in order.
  await tabTo(page, page.getByTestId('field-customerName'));
  await page.keyboard.type('คุณคีย์บอร์ด ล้วน');
  await tabTo(page, page.getByTestId('field-phone'));
  await page.keyboard.type('0812345678');
  await tabTo(page, page.getByTestId('field-partySize'));
  await page.keyboard.type('2');
  await tabTo(page, page.getByTestId('submit-booking'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
  await expect(page.getByTestId('booking-facts')).toContainText('10:00–11:30');
});

test('staff cancel dialog: safe button first, focus trapped, Escape returns focus, keyboard submit', async ({ page }) => {
  await freshStart(page);
  await loginApi(page);
  const b = await apiStaffBooking(page.request, { roomId: 'B', date: '2026-12-17', start: '10:00', end: '11:00', ...customer({ customerName: 'ลูกค้าคีย์บอร์ด' }) });
  await page.goto(`/staff/bookings/${b.bookingId}`);
  await expect(page.getByTestId('booking-detail')).toBeVisible();

  const opener = page.getByTestId('action-cancel');
  await tabTo(page, opener);
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('dialog-cancel');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('dialog-cancel-back')).toBeFocused();

  // Modal <dialog>: the page behind is inert, so Tab never lands on anything outside the dialog. (Past the last
  // control the browser may move focus to its own UI, which shows here as <body>; the next Tab comes back in.)
  const where = () => dialog.evaluate((d) => {
    const a = document.activeElement;
    return !a || a === document.body ? 'browser' : d.contains(a) ? 'dialog' : `outside:${a.outerHTML.slice(0, 80)}`;
  });
  const seen = new Set<string>();
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    const w = await where();
    seen.add(w);
    expect(w, `Tab #${i + 1}`).not.toMatch(/^outside/);
  }
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(await where(), `Shift+Tab #${i + 1}`).not.toMatch(/^outside/);
  }
  expect(seen.has('dialog'), 'Tab cycles back into the dialog').toBe(true);
  await expectNoSeriousA11y(page, 'cancel dialog (keyboard)');

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();

  // Again, this time choose a reason and submit with the keyboard.
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await focusInGroup(page, page.locator('[data-testid^="cancel-reason-"]'));
  await page.keyboard.press('Space');
  await arrowTo(page, page.getByTestId('cancel-reason-CUSTOMER_BUSY'));
  await tabTo(page, page.getByTestId('dialog-cancel-submit'));
  await page.keyboard.press('Enter');
  await expect(page.getByText(/ยกเลิกการจองแล้ว/)).toBeVisible();
  await expect(page.getByTestId('detail-closed')).toBeVisible();
});

test('compact staff menu (narrow screens): opens with Enter, Escape closes and returns focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await freshStart(page);
  await loginApi(page);
  await page.goto('/staff');
  const btn = page.getByTestId('staff-menu-button');
  await expect(btn).toBeVisible();
  await expect(page.getByTestId('account-menu-button')).toBeHidden();
  await tabTo(page, btn);
  await page.keyboard.press('Enter');
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  const menu = page.locator('#staff-menu');
  await expect(menu.getByRole('link', { name: 'วันปิดร้าน' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'ตารางห้อง' })).toHaveAttribute('aria-current', 'page');
  await expectNoSeriousA11y(page, 'compact menu open');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(btn).toBeFocused();
  // Following a link closes the menu and navigates.
  await page.keyboard.press('Enter');
  await tabTo(page, menu.getByRole('link', { name: 'วันปิดร้าน' }));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/staff\/closed-dates/);
  await expect(menu).toHaveCount(0);
});
