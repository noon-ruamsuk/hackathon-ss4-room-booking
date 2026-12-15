import { defineConfig, devices } from '@playwright/test';

// E2E on the REAL stack (owner: qa, docs/domain-contract.md §2.8):
// - builds the web app once, then runs `wrangler dev` twice:
//   :8790 with APP_TEST_MODE=1 (tests reset state through /api/__test__/*), and
//   :8791 with APP_TEST_MODE=0 (only used to prove the test routes are 404 in a normal build).
// - secrets: tests/e2e/support/write-env.ts writes dummy values (random session secret, throwaway VAPID pair) to
//   .wrangler/e2e/*.env; .dev.vars is never read because --env-file is given. No real secret is used or committed.
// - one worker: every test resets the single BookingStore Durable Object, so tests must not overlap.
// CI (GitHub Actions, Linux): `bunx playwright install --with-deps chromium && bun run test:e2e`.
const TEST_PORT = 8790;
const PROD_PORT = 8791;
const wrangler = (port: number, envFile: string, inspector: number) =>
  `bunx wrangler dev --port ${port} --ip 127.0.0.1 --inspector-port ${inspector} --env-file ${envFile} ` +
  `--persist-to .wrangler/e2e-${port} --show-interactive-dev-session=false --log-level warn`;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0, // a flaky test is a bug to fix, not to retry
  forbidOnly: !!process.env['CI'],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    actionTimeout: 15_000, // a stuck click fails with its locator instead of eating the whole test timeout
    baseURL: `http://127.0.0.1:${TEST_PORT}`,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }, testIgnore: /responsive\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, testIgnore: /(responsive|security)\.spec\.ts/ },
    // Viewport matrix sets its own sizes; one run is enough.
    { name: 'responsive', use: { ...devices['Desktop Chrome'] }, testMatch: /responsive\.spec\.ts/ },
  ],
  webServer: [
    {
      command: `bun tests/e2e/support/write-env.ts && bun run build && ${wrangler(TEST_PORT, '.wrangler/e2e/test-mode.env', 9330)}`,
      url: `http://127.0.0.1:${TEST_PORT}/api/healthz`,
      reuseExistingServer: process.env['E2E_REUSE'] === '1', // local iteration only
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      // dist/web is built by the first server; this one only serves it with test routes off.
      command: `until [ -f dist/web/sw.js ] && [ -f .wrangler/e2e/prod-mode.env ]; do sleep 1; done; ${wrangler(PROD_PORT, '.wrangler/e2e/prod-mode.env', 9331)}`,
      url: `http://127.0.0.1:${PROD_PORT}/api/healthz`,
      reuseExistingServer: process.env['E2E_REUSE'] === '1', // local iteration only
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
