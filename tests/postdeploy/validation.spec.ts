// Group 3 · Key validation in the browser (client side + rules the picker evaluates at serverNow). Read-only: every
// POST to the create route is aborted in the browser and counted, so nothing here can write to production.
// SLOT_CONFLICT lives in booking.spec.ts (it needs the slot that flow books); server-side checks in api.spec.ts.
// Past-slot and lead-time checks are NOT run here (owner decision, 16 Dec): production has no clock override, so
// they are covered by the local E2E suite with a fixed server clock (tests/e2e/customer.spec.ts, see summary.ts).
import { expect, test } from '@playwright/test';
import {
  addDays, bangkokMinutes, evidence, expectNoSeriousA11y, findFarFreeSlot, forbidBookingWrites, getMeta, getSchedule,
  nextWeekday, pick, toHHMM, toMin,
} from './support.ts';

test.describe('[3 validation] details form', () => {
  test('required fields: summary lists each error, takes focus, links to the field; invalid phone', async ({ page }, info) => {
    const writes = await forbidBookingWrites(page);
    const meta = await getMeta(page.request);
    const slot = await findFarFreeSlot(page.request, meta);
    await page.goto(`/book/details?room=${slot.roomId}&date=${slot.date}&start=${slot.start}&end=${slot.end}`);
    await expect(page.getByRole('heading', { level: 1, name: 'กรอกข้อมูลผู้จอง' })).toBeVisible();
    await expect(page.getByTestId('booking-form')).toBeVisible();

    await page.getByTestId('submit-booking').click();
    const summary = page.getByTestId('error-summary');
    await expect(summary).toBeFocused();
    for (const text of ['กรุณากรอกชื่อผู้จอง', 'กรุณากรอกเบอร์โทร', 'กรุณาระบุจำนวนผู้ใช้ห้อง']) await expect(summary).toContainText(text);
    for (const f of ['customerName', 'phone', 'partySize']) {
      const input = page.getByTestId(`field-${f}`);
      await expect(input, f).toHaveAttribute('aria-invalid', 'true');
      expect(((await input.getAttribute('aria-describedby')) ?? '').length, `${f} aria-describedby`).toBeGreaterThan(0);
    }
    await expectNoSeriousA11y(page, 'details required errors');
    await evidence(page, info, 'validation-required-fields');
    await summary.getByRole('link').first().click();
    await expect(page.getByTestId('field-customerName')).toBeFocused();

    // Invalid phone (no leading 0 / too short) with the other fields valid: only the phone error remains.
    await page.getByTestId('field-customerName').fill('ทดสอบระบบ (QA)');
    await page.getByTestId('field-partySize').fill('2');
    for (const bad of ['812345678', '08123', '08-1234-56789']) {
      await page.getByTestId('field-phone').fill(bad);
      await page.getByTestId('submit-booking').click();
      await expect(summary, bad).toBeFocused();
      await expect(summary, bad).toContainText('เบอร์โทรต้องเป็นตัวเลข 9–10 หลัก');
      await expect(summary, bad).not.toContainText('กรุณากรอกชื่อผู้จอง');
      await expect(page.getByTestId('field-phone'), bad).toHaveAttribute('aria-invalid', 'true');
    }
    await evidence(page, info, 'validation-invalid-phone');
    expect(writes(), 'client-side validation must not send the booking').toBe(0);
  });
});

test.describe('[3 validation] date and time rules in the picker', () => {
  test('Sunday is closed: not selectable in the strip, manual date shows the reason', async ({ page }, info) => {
    const meta = await getMeta(page.request);
    const sunday = nextWeekday(addDays(meta.today, 1), 0);
    await page.goto('/book');
    await page.getByTestId('date-input').fill(sunday);
    await expect(page.getByTestId('closed-day')).toContainText('ร้านปิดทุกวันอาทิตย์');
    await expect(page.getByTestId(`date-option-${sunday}`)).toBeDisabled();
    await expect(page.locator('[data-testid^="start-option-"]:enabled')).toHaveCount(0);
    await expectNoSeriousA11y(page, '/book sunday');
    await evidence(page, info, 'validation-sunday-closed');
  });

  test('beyond 30 days is rejected via the manual date input; the last web day is accepted', async ({ page }, info) => {
    const meta = await getMeta(page.request);
    const lastDay = addDays(meta.today, meta.rules.webMaxAdvanceDays);
    const beyond = addDays(lastDay, 1);
    await page.goto('/book');
    await page.getByTestId('date-input').fill(beyond);
    await expect(page.getByTestId('date-input-error')).toContainText('จองผ่านเว็บได้ล่วงหน้าไม่เกิน 30 วัน');
    await expect(page.getByTestId(`date-option-${beyond}`)).toHaveCount(0);
    await evidence(page, info, 'validation-beyond-30-days');
    await page.getByTestId('date-input').fill(lastDay);
    await expect(page.getByTestId('date-input-error')).toHaveCount(0);
    await expect(page.getByTestId(`date-option-${lastDay}`)).toBeChecked();
  });

  test('no date before today: strip starts at today with "previous" disabled; manual input refuses yesterday', async ({ page }, info) => {
    const meta = await getMeta(page.request);
    const yesterday = addDays(meta.today, -1);
    await page.goto('/book');
    const first = page.locator('[data-testid^="date-option-"]').first();
    await expect(first).toHaveAttribute('data-testid', `date-option-${meta.today}`);
    await expect(page.getByTestId(`date-option-${yesterday}`)).toHaveCount(0);
    await expect(page.getByTestId('week-prev')).toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('week-prev').click({ force: true });
    await expect(first).toHaveAttribute('data-testid', `date-option-${meta.today}`);
    // The date field is พ.ศ. text (no native min): typing yesterday in พ.ศ. must be refused.
    const [y, m, d] = yesterday.split('-');
    await page.getByTestId('date-input').fill(`${d}/${m}/${Number(y) + 543}`);
    await expect(page.getByTestId('date-input-error')).toContainText('วันที่นี้ผ่านไปแล้ว');
    await expect(page.getByTestId(`date-option-${meta.today}`)).toBeVisible();
    await evidence(page, info, 'validation-no-date-before-today');
  });
});
