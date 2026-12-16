import { defineConfig, devices } from '@playwright/test';

// Post-deploy suite against the LIVE site (SS5 "ตรวจหลังขึ้นระบบ"). Production has no test routes and no reset, so:
// - one worker, no retries (a retry would spend rate limit: public create/lookup 10 per 10 min, login 5 per 5 min);
// - the only writes are one QA booking (name "ทดสอบระบบ (QA)", phone 0999999999) and, with staff credentials,
//   its confirm + cancel. Refs go to .postdeploy/state.json (gitignored); summary: tests/postdeploy/summary.ts.
// - trace + screenshot for every test; HTML report in playwright-report-postdeploy/.
// Staff group: STAFF_USERNAME + STAFF_PASSWORD from the environment only (never a file).
const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };
const mobile = { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

export default defineConfig({
  testDir: 'tests/postdeploy',
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env['CI'],
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: 'test-results-postdeploy',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report-postdeploy', open: 'never' }],
    ['json', { outputFile: 'test-results-postdeploy/results.json' }],
  ],
  use: {
    baseURL: process.env['BASE_URL'] ?? 'https://ss4.zenesta.org',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    actionTimeout: 15_000,
    trace: 'on',
    screenshot: 'on',
  },
  // Declared in run order (one worker runs projects in this order): the customer project books the slot that
  // the staff project confirms and cancels. No `dependencies`, so a customer failure never blocks the cleanup.
  projects: [
    { name: 'pages-desktop', testMatch: /pages\.spec\.ts$/, use: desktop },
    { name: 'pages-mobile', testMatch: /pages\.spec\.ts$/, use: mobile },
    { name: 'customer', testMatch: /(booking|validation)\.spec\.ts$/, use: desktop },
    { name: 'api-ops', testMatch: /(api|ops)\.spec\.ts$/, use: desktop },
    { name: 'staff', testMatch: /staff\.spec\.ts$/, use: desktop },
  ],
});
