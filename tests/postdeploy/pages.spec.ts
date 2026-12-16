// Group 1 · Pages: every public route renders an h1, logs no console error, has no serious/critical axe
// violation and no sideways scroll. Runs in the pages-desktop (1280) and pages-mobile (390) projects. Read-only.
import { expect, test } from '@playwright/test';
import { evidence, expectNoHorizontalOverflow, expectNoSeriousA11y, watchConsole } from './support.ts';

const PAGES = [
  { path: '/book', h1: 'จองห้องประชุม', ready: 'room-option-A', slug: 'book' },
  // Details without a selection: the guard replaces the form with "ช่วงเวลาที่เลือกใช้ไม่ได้แล้ว".
  { path: '/book/details', h1: 'กรอกข้อมูลผู้จอง', ready: 'selection-invalid', slug: 'book-details-guard' },
  { path: '/status', h1: 'ตรวจสถานะการจอง', ready: 'lookup-submit', slug: 'status' },
  // Signed out, the staff shell asks GET /api/staff/session and gets 401 by design (Chrome logs it).
  { path: '/staff/login', h1: 'เข้าสู่ระบบร้าน', ready: 'login-form', slug: 'staff-login', httpErrors: [{ path: '/api/staff/session', status: 401 }] },
  { path: '/no-such-page-qa', h1: 'ไม่พบหน้านี้', ready: 'go-book', slug: '404' },
] as const;

test.describe('[1 pages] render, console, axe', () => {
  for (const p of PAGES) {
    test(`${p.path} renders with h1, no console errors, no serious axe violations`, async ({ page }, info) => {
      const errors = watchConsole(page, info);
      const res = await page.goto(p.path);
      expect(res?.status(), `${p.path} HTTP status`).toBe(200);
      const h1 = page.getByRole('heading', { level: 1 });
      await expect(h1).toHaveCount(1);
      await expect(h1).toBeVisible();
      if (p.h1) await expect(h1).toHaveText(p.h1);
      await expect(page.getByTestId(p.ready).first()).toBeVisible();
      if (p.slug === 'book-details-guard') await expect(page.getByTestId('booking-form')).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      await expectNoSeriousA11y(page, p.path);
      await expectNoHorizontalOverflow(page, p.path);
      await evidence(page, info, `pages-${p.slug}-${info.project.name}`);
      expect(errors.appErrors('httpErrors' in p ? p.httpErrors : []), `${p.path} console errors`).toEqual([]);
    });
  }
});
