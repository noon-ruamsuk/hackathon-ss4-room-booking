// Long text (ux-guidelines §10) on the real stack: 100-char names without spaces, 500-char notes with a long
// URL, a 100-char LINE ID and a 60-char staff display name. Nothing may push the page sideways, overflow its own
// box or overlap: board (grid + list), detail, approval queue, done page, status page, staff header.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { LONG } from './fixtures/long-text.ts';
import {
  apiPublicBooking, apiStaffBooking, customer, expectNoHorizontalOverflow, expectNoSeriousA11y, freshStart, kindOf, loginApi, pick, shotPath,
} from './support/stack.ts';

/** The element's content fits its own box (nothing cut off or spilling sideways). */
async function expectFits(loc: Locator, label: string): Promise<void> {
  const m = await loc.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  expect(m.sw, `${label}: content ${m.sw}px wider than its box ${m.cw}px`).toBeLessThanOrEqual(m.cw + 1);
}

/** `inner` stays inside `outer` horizontally. */
async function expectInside(inner: Locator, outer: Locator, label: string): Promise<void> {
  const a = await inner.boundingBox();
  const b = await outer.boundingBox();
  expect(a && b, `${label}: both boxes rendered`).toBeTruthy();
  if (!a || !b) return;
  expect(a.x, `${label}: starts left of its container`).toBeGreaterThanOrEqual(b.x - 1);
  expect(a.x + a.width, `${label}: ends right of its container`).toBeLessThanOrEqual(b.x + b.width + 1);
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
}

test('customer flow with long name, LINE ID and notes: details form, done page, status page', async ({ page }, info) => {
  await freshStart(page);
  await page.goto('/book?date=2026-12-23&room=B&start=10:00&duration=60');
  await pick(page, 'room-option-B');
  await pick(page, 'start-option-1000');
  await pick(page, 'duration-option-60');
  await page.getByTestId('go-details').click();
  await page.getByTestId('field-customerName').fill(LONG.nameThaiNoSpace);
  await page.getByTestId('field-phone').fill('0812345678');
  await page.getByTestId('field-partySize').fill('2');
  await page.getByTestId('field-lineContact').fill(LONG.lineId);
  await page.getByTestId('field-notes').fill(LONG.notes);
  await expectNoHorizontalOverflow(page, 'details form (long)');
  await page.getByTestId('submit-booking').click();
  await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
  await settle(page);
  const facts = page.getByTestId('booking-facts');
  // The public view masks the name (privacy, domain-contract): the masked form must still fit.
  await expect(facts).toContainText('ชื่อผู้จอง');
  await expectFits(facts, 'done facts');
  await expectNoHorizontalOverflow(page, 'done (long)');
  await expectNoSeriousA11y(page, 'done (long)');
  await page.screenshot({ path: shotPath(kindOf(info), `30-long-done-${info.project.name}`), fullPage: true });

  const ref = (await page.getByTestId('booking-ref').innerText()).trim();
  await page.goto('/status');
  await page.getByTestId('field-ref').fill(ref);
  await page.getByTestId('field-last4').fill('5678');
  await page.getByTestId('lookup-submit').click();
  const result = page.getByTestId('lookup-result');
  await expect(result).toContainText(ref);
  await expectFits(result, 'status result');
  await expectNoHorizontalOverflow(page, 'status (long)');
});

test('staff views with the longest values: board, detail (notes expanded), approval queue, header', async ({ page }, info) => {
  await freshStart(page);
  await loginApi(page);
  // A long staff display name for the header.
  const rename = await page.request.patch('/api/staff/users/u-owner', { data: { displayName: LONG.staffDisplayName } });
  expect(rename.status(), await rename.text()).toBe(200);
  const names = [LONG.nameLatinNoSpace, LONG.nameThaiNoSpace, LONG.nameStackedMarks, LONG.nameMixed.trim()];
  const ids: number[] = [];
  for (const [i, name] of names.entries()) {
    const b = await apiStaffBooking(page.request, {
      roomId: ['A', 'B', 'C', 'D'][i], date: '2026-12-15', start: '10:00', end: '11:00', ...customer({ customerName: name, lineContact: LONG.lineId, notes: LONG.notes }),
    });
    ids.push(b.bookingId);
  }
  await apiPublicBooking(page.request, { roomId: 'A', date: '2026-12-15', start: '13:00', end: '14:00', ...customer({ customerName: LONG.nameLatinNoSpace }) });
  const pending = await apiStaffBooking(page.request, { roomId: 'A', date: '2027-01-20', start: '10:00', end: '12:00', ...customer({ customerName: LONG.nameThaiNoSpace }) });

  // Board.
  await page.goto('/staff');
  await expect(page.getByTestId('board-updated')).toContainText('อัปเดตล่าสุด');
  await settle(page);
  await expectNoHorizontalOverflow(page, 'board (long)');
  const wide = (page.viewportSize()?.width ?? 0) >= 1024;
  for (const id of ids) {
    if (wide) {
      const block = page.getByTestId(`board-block-${id}`);
      // One line cut with "…" by CSS; the full name stays in the accessible name.
      await expect(block).toHaveAccessibleName(new RegExp(names[ids.indexOf(id)] ?? 'missing'));
      await expectInside(block, page.getByTestId('board-grid'), `grid block ${id}`);
    } else {
      const row = page.getByTestId(`board-row-${id}`);
      await expectFits(row, `list row ${id}`);
      await expectInside(row, page.locator('main'), `list row ${id}`);
    }
  }
  await expectNoSeriousA11y(page, 'board (long)');
  await page.screenshot({ path: shotPath(kindOf(info), `31-long-board-${info.project.name}`), fullPage: true });

  // Staff header: the long display name is cut with "…" and never wraps the header (gap g).
  const header = page.locator('header.ui-header');
  const headerBox = await header.boundingBox();
  expect(headerBox?.height ?? 999, 'staff header stays one row').toBeLessThan(90);

  // Detail: the heading and LINE ID show in full; notes are clamped, then expand.
  await page.goto(`/staff/bookings/${ids[1]}`);
  await expect(page.getByTestId('booking-detail')).toBeVisible();
  await expect(page.getByRole('heading', { name: LONG.nameThaiNoSpace })).toBeVisible();
  await expect(page.getByTestId('booking-detail')).toContainText(LONG.lineId);
  await page.getByTestId('notes-toggle').click();
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-expanded', 'true');
  await settle(page);
  await expectFits(page.getByTestId('booking-detail'), 'detail');
  await expectNoHorizontalOverflow(page, 'detail (long)');
  await expectNoSeriousA11y(page, 'detail (long)');
  await page.screenshot({ path: shotPath(kindOf(info), `32-long-detail-${info.project.name}`), fullPage: true });

  // Approval queue card.
  await page.goto('/staff/queues');
  const tab = page.getByTestId('queues-tab-approval');
  await expect(page.getByTestId('approval-queue').or(tab).first()).toBeVisible();
  if (await tab.isVisible()) await tab.click();
  const card = page.getByTestId(`approval-row-${pending.bookingId}`);
  await expect(card).toBeVisible();
  await expectFits(card, 'approval card');
  await expectInside(card, page.locator('main'), 'approval card');
  await expectNoHorizontalOverflow(page, 'queues (long)');
  await page.screenshot({ path: shotPath(kindOf(info), `33-long-queue-${info.project.name}`), fullPage: true });
});
