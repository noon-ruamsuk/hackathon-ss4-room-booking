import { defineConfig, devices } from '@playwright/test';

// Read-only smoke test against a deployed site (deploy.yml). It never creates bookings or logs in,
// so it is safe to run on production. BASE_URL defaults to the production domain.
export default defineConfig({
  testDir: 'tests/smoke',
  workers: 1,
  retries: 1,
  timeout: 30_000,
  reporter: [['list']],
  use: { baseURL: process.env['BASE_URL'] ?? 'https://ss4.zenesta.org', locale: 'th-TH', timezoneId: 'Asia/Bangkok' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'mobile', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
