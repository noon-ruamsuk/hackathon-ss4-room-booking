import { expect, test } from '@playwright/test';

// Post-deploy smoke (read-only). Proves: the site and API are up over HTTPS, the main pages render,
// security headers are present, staff data needs a session, and test-only routes are off.

test('healthz and public schedule answer', async ({ request }) => {
  const health = await request.get('/api/healthz');
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({ ok: true });
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const schedule = await request.get(`/api/public/schedule?date=${today}`);
  expect(schedule.status()).toBe(200);
});

test('booking page renders with rooms', async ({ page }) => {
  await page.goto('/book');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('ห้อง A').first()).toBeVisible();
});

test('status and staff login pages render', async ({ page }) => {
  await page.goto('/status');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/staff/login');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('security headers, auth and test routes', async ({ request, baseURL }) => {
  const home = await request.get('/');
  const h = home.headers();
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['x-content-type-options']).toBe('nosniff');
  if (baseURL?.startsWith('https://')) expect(h['strict-transport-security']).toContain('max-age=');
  expect((await request.get('/api/staff/schedule')).status()).toBe(401);
  expect((await request.post('/api/__test__/reset', { data: {} })).status()).toBe(404);
});
