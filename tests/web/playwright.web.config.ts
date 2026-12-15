import { defineConfig, devices } from '@playwright/test';

// Web smoke (owner: web). Runs against the Vite dev server in the DEV-ONLY API mock mode (?mock=1),
// so it needs no Worker or database. Run: bunx playwright test -c tests/web/playwright.web.config.ts
// Screenshots go to $WEB_SHOTS_DIR (default: test-results/web-shots).
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile-390', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: 'desktop-1280', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: 'bunx vite --port 5173',
    url: 'http://localhost:5173/book',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
