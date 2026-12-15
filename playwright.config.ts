import { defineConfig, devices } from '@playwright/test';

// E2E stub (owner: qa). Runs against `wrangler dev` with APP_TEST_MODE=1 (docs/domain-contract.md §2.8).
// Build first (`bun run build`) so dist/web exists for the Worker's static assets.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:8787',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'bunx wrangler dev --port 8787 --var APP_TEST_MODE:1',
    url: 'http://127.0.0.1:8787/api/healthz',
    reuseExistingServer: !process.env['CI'],
    timeout: 60_000,
  },
});
