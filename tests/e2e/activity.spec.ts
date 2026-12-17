// Activity log page (/staff/activity) on the real stack: actions done on the board show up newest first,
// filters live in the URL, the summary filters by action, STAFF has no CSV button and gets 403, the owner
// downloads a CSV. Runs on desktop (table) and mobile (stacked rows).
import { expect, test, type Page } from '@playwright/test';
import { apiStaffBooking, customer, DEMO_STAFF, expectNoHorizontalOverflow, expectNoSeriousA11y, freshStart, kindOf, loginApi, shotPath } from './support/stack.ts';

const TODAY = '2026-12-15';

async function act(page: Page, id: number, op: string, body: Record<string, unknown>): Promise<void> {
  const res = await page.request.post(`/api/staff/bookings/${id}/${op}`, { data: body });
  expect(res.status(), await res.text()).toBe(200);
}

test('owner: actions appear newest first, filters and summary work, CSV downloads', async ({ page }, info) => {
  await freshStart(page);
  await loginApi(page);
  const a = await apiStaffBooking(page.request, { roomId: 'A', date: TODAY, start: '13:00', end: '14:00', ...customer({ customerName: 'ลูกค้า ประวัติหนึ่ง' }) });
  const b = await apiStaffBooking(page.request, { roomId: 'B', date: TODAY, start: '15:00', end: '16:00', ...customer({ customerName: 'ลูกค้า ประวัติสอง' }) });
  await act(page, a.bookingId, 'confirmation', { expectedVersion: 1 });
  await act(page, b.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'CUSTOMER_BUSY' });

  // The menu has the page.
  await page.goto('/staff');
  const nav = page.getByRole('link', { name: 'ประวัติรายการ' });
  if (await nav.first().isVisible()) await nav.first().click();
  else await page.goto('/staff/activity');
  await expect(page).toHaveURL(/\/staff\/activity/);

  const table = page.getByTestId('activity-table');
  await expect(table).toBeVisible();
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveAttribute('data-action', 'CANCELLED');
  await expect(rows.nth(0)).toContainText('ติดธุระ');
  await expect(rows.nth(0)).toContainText('ลูกค้า ประวัติสอง');
  await expect(rows.nth(1)).toHaveAttribute('data-action', 'CONFIRMED');
  await expect(page.getByTestId('activity-sum-all')).toContainText('4');
  await expectNoSeriousA11y(page, 'activity');
  await expectNoHorizontalOverflow(page, 'activity');
  await page.screenshot({ path: shotPath(kindOf(info), `40-staff-activity-${info.project.name}`), fullPage: true });

  // Summary button filters by that action and the filter goes into the URL.
  await page.getByTestId('activity-sum-CONFIRMED').click();
  await expect(page).toHaveURL(/action=CONFIRMED/);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('ลูกค้า ประวัติหนึ่ง');
  await page.goBack();
  await expect(rows).toHaveCount(4);

  // Text search by name.
  await page.getByTestId('activity-q').fill('ประวัติสอง');
  await page.getByTestId('activity-search').click();
  await expect(rows).toHaveCount(2);
  await page.getByTestId('activity-clear').click();
  await expect(rows).toHaveCount(4);

  // A row opens the booking.
  await rows.nth(1).getByRole('link', { name: /เปิดรายละเอียด/ }).click();
  await expect(page).toHaveURL(new RegExp(`/staff/bookings/${a.bookingId}`));

  // CSV download for the owner.
  await page.goto('/staff/activity');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('activity-export').click()]);
  expect(download.suggestedFilename()).toBe('activity_2026-11-16_2026-12-15.csv');
});

test('STAFF: reads the log, no CSV button, export refused by the server', async ({ page }) => {
  await freshStart(page, { scenario: 'demo' });
  await loginApi(page, DEMO_STAFF);
  await page.goto('/staff/activity');
  await expect(page.getByTestId('activity-page')).toBeVisible();
  await expect(page.getByTestId('activity-table').or(page.getByTestId('empty-state')).first()).toBeVisible();
  await expect(page.getByTestId('activity-export')).toHaveCount(0);
  expect((await page.request.get('/api/staff/activity/export.csv')).status()).toBe(403);
});
