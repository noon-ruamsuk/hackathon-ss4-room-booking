// Group 3 · Key validation in the browser (client side + rules the picker evaluates at serverNow). Read-only: every
// POST to the create route is aborted in the browser and counted, so nothing here can write to production.
// SLOT_CONFLICT lives in booking.spec.ts (it needs the slot that flow books); server-side checks in api.spec.ts.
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

  test('today: past starts are disabled ("ผ่านแล้ว"), starts inside the 1-hour lead time are disabled ("ปิดรับ") with the reason', async ({ page }, info) => {
    const meta = await getMeta(page.request);
    const dow = new Date(`${meta.today}T00:00:00Z`).getUTCDay();
    test.skip(!meta.rules.openDaysOfWeek.includes(dow), `today ${meta.today} is a closed weekday: no time slots to check`);
    const sched = await getSchedule(page.request, meta.today);
    test.skip(sched.schedule.closedBy !== null, `today ${meta.today} is a special closed date`);

    await page.goto(`/book?date=${meta.today}&room=A`);
    await expect(page.getByTestId(`date-option-${meta.today}`)).toBeChecked();
    await expect(page.locator('[data-testid^="start-option-"]').first()).toBeAttached();
    // "Now" as the server sees it; 2-minute margins keep a slot boundary that passes mid-test from flaking.
    const now = bangkokMinutes((await getMeta(page.request)).serverNow);
    const open = toMin(meta.rules.openTime);
    const lastStart = toMin(meta.rules.closeTime) - 60;
    const grid = Array.from({ length: (lastStart - open) / 30 + 1 }, (_, i) => open + i * 30);
    const tile = (m: number) => page.getByTestId(`start-option-${toHHMM(m).replace(':', '')}`);
    const label = (m: number) => tile(m).locator('xpath=..');

    // PAST_TIME once the start's 30-min slot is over (H14); LEAD_TIME_TOO_SHORT before start − 60 min.
    const past = grid.filter((m) => m + 30 <= now - 2);
    const lead = grid.filter((m) => m >= now + 2 && m < now + meta.rules.webMinLeadMinutes - 2);
    info.annotations.push({ type: 'clock', description: `server ${toHHMM(now)} Bangkok · past=${past.map(toHHMM).join(',') || '–'} · lead=${lead.map(toHHMM).join(',') || '–'}` });

    let checked = 0;
    const lastPast = past.at(-1);
    if (lastPast !== undefined) {
      await expect(tile(lastPast)).toBeDisabled();
      await expect(label(lastPast)).toContainText('ผ่านแล้ว');
      await label(lastPast).click({ force: true });
      await expect(page.getByTestId('start-hint')).toContainText('เวลานี้ผ่านไปแล้ว');
      for (const m of past) await expect(tile(m), toHHMM(m)).toBeDisabled();
      checked += 1;
    } else {
      info.annotations.push({ type: 'not-covered', description: `no start has passed yet at ${toHHMM(now)} (opens ${meta.rules.openTime}): PAST_TIME not reachable on production right now` });
    }
    const firstLead = lead[0];
    if (firstLead !== undefined) {
      await expect(tile(firstLead)).toBeDisabled();
      await expect(label(firstLead)).toContainText('ปิดรับ');
      await label(firstLead).click({ force: true });
      await expect(page.getByTestId('start-hint')).toContainText('ต้องจองผ่านเว็บก่อนเวลาเริ่มอย่างน้อย 1 ชั่วโมง');
      checked += 1;
    } else {
      info.annotations.push({ type: 'not-covered', description: `no start inside the lead window at ${toHHMM(now)}` });
    }
    // The first start after the lead time is bookable when the room is free there (block + buffer).
    const free = new Set(sched.schedule.rooms.find((r) => r.roomId === 'A')!.cells.filter((c) => c.state === 'FREE').map((c) => c.start));
    const firstOk = grid.find((m) => m >= now + meta.rules.webMinLeadMinutes + 2);
    if (firstOk !== undefined && [firstOk, firstOk + 30, firstOk + 60].every((m) => free.has(toHHMM(m)))) {
      await expect(tile(firstOk), `${toHHMM(firstOk)} after lead time`).toBeEnabled();
    }
    await expectNoSeriousA11y(page, '/book today');
    await evidence(page, info, 'validation-past-and-lead-time');
    expect(checked, 'at least one of PAST_TIME / LEAD_TIME was observable').toBeGreaterThan(0);
  });
});
