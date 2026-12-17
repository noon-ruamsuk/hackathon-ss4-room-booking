// Customer flow on the real API (C1 → C2 → C3, /status). Checklist: Flow ลูกค้า, Validation, UX/UI ลูกค้า, State.
import { expect, test } from '@playwright/test';
import {
  apiPublicBooking, armFault, customer, expectNoHorizontalOverflow, expectNoSeriousA11y, freshStart, kindOf, loginApi,
  pick, setServerClock, shotPath, T0,
} from './support/stack.ts';

test.describe('customer booking', () => {
  test.beforeEach(async ({ page }) => {
    await freshStart(page);
  });

  test('header marks the current page; bad or missing selections fall back cleanly', async ({ page }) => {
    await page.goto('/book?room=Z');
    await expect(page.getByTestId('nav-book')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('nav-status')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('room-option-A')).toBeChecked(); // unknown room -> the first room
    await page.goto('/status');
    await expect(page.getByTestId('nav-status')).toHaveAttribute('aria-current', 'page');

    // /book/details with nothing picked says so (not the ":00 or :30" rule) and goes back to a clean /book.
    await page.goto('/book/details');
    await expect(page.getByTestId('selection-invalid')).toContainText('ยังไม่ได้เลือกวัน ห้อง และเวลา');
    await page.getByTestId('selection-invalid').getByRole('button', { name: 'กลับไปเลือกเวลา' }).click();
    await expect(page).toHaveURL(/\/book$/);
  });

  test('books end to end: date paging + manual date, room, start, duration, form, done page, status lookup', async ({ page }, info) => {
    await page.goto('/book');
    await expect(page.getByRole('heading', { level: 1, name: 'จองห้องประชุม' })).toBeVisible();
    await expect(page.getByTestId('mock-flag')).toHaveCount(0);
    await expectNoSeriousA11y(page, '/book');

    // Date paging: first page = today, prev disabled; next page then back.
    await expect(page.getByTestId('week-prev')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('date-option-2026-12-15')).toBeVisible();
    await page.getByTestId('week-next').click();
    await expect(page.getByTestId('date-option-2026-12-22')).toBeVisible();
    // Sunday is shown but not selectable (BR02).
    await expect(page.getByTestId('date-option-2026-12-27')).toBeDisabled();
    await page.getByTestId('week-prev').click();
    await expect(page.getByTestId('date-option-2026-12-15')).toBeVisible();

    // Manual date input picks a date on a later page.
    await page.getByTestId('date-input').fill('23/12/2569');
    await expect(page.getByTestId('date-option-2026-12-23')).toBeChecked();

    await pick(page, 'room-option-B');
    await pick(page, 'start-option-1000');
    await pick(page, 'duration-option-120');
    await expect(page.getByTestId('selection-summary').or(page.locator('.book-aside, .ui-sticky-bar')).first()).toContainText('ห้อง B');
    await page.getByTestId('go-details').click();

    await expect(page).toHaveURL(/\/book\/details\?.*room=B.*date=2026-12-23.*start=10%3A00.*end=12%3A00/);
    await expect(page.getByRole('heading', { level: 1, name: 'กรอกข้อมูลผู้จอง' })).toBeVisible();
    await expect(page.getByTestId('key-conditions')).toContainText('ชำระเงินที่หน้าร้านเมื่อมาใช้บริการ · ไม่มีมัดจำ');
    await page.getByTestId('field-customerName').fill('คุณทดสอบ ระบบ');
    await page.getByTestId('field-phone').fill('08-1234-5678');
    await page.getByTestId('field-partySize').fill('3');
    await page.getByTestId('field-lineContact').fill('line.test');
    await page.getByTestId('field-notes').fill('ขอไวท์บอร์ด');
    await expectNoSeriousA11y(page, '/book/details filled');
    await page.getByTestId('submit-booking').click();

    await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
    await expect(page.getByTestId('booking-status')).toBeVisible();
    const ref = (await page.getByTestId('booking-ref').innerText()).trim();
    expect(ref).toMatch(/^[A-Z0-9]{6,}$/);
    await expect(page.getByTestId('booking-facts')).toContainText('ห้อง B');
    await expect(page.getByTestId('booking-facts')).toContainText('10:00');
    await expectNoSeriousA11y(page, '/book/done');
    await expectNoHorizontalOverflow(page, '/book/done');
    await page.screenshot({ path: shotPath(kindOf(info), `10-book-done-${info.project.name}`), fullPage: true });

    // The booking is really in the store: the staff detail shows the same data (AT02).
    await loginApi(page);
    const sched = await (await page.request.get('/api/staff/schedule?date=2026-12-23')).json();
    const staffView = sched.bookings.find((b: { publicRef: string }) => b.publicRef === ref);
    expect(staffView).toMatchObject({ roomId: 'B', start: '10:00', end: '12:00', phone: '0812345678', partySize: 3, lineContact: 'line.test', notes: 'ขอไวท์บอร์ด', source: 'WEB' });

    // Status lookup: match.
    await page.getByTestId('nav-status').click();
    await page.getByTestId('field-ref').fill(ref.toLowerCase());
    await page.getByTestId('field-last4').fill('5678');
    await page.getByTestId('lookup-submit').click();
    await expect(page.getByTestId('lookup-result')).toContainText(ref);
    await expect(page.getByTestId('lookup-result')).toContainText('ห้อง B');
    await expectNoSeriousA11y(page, '/status found');
  });

  test('form validation: every field error, error summary takes focus and links to fields', async ({ page }) => {
    await page.goto('/book/details?room=A&date=2026-12-16&start=10:00&end=11:00');
    await expect(page.getByRole('heading', { level: 1, name: 'กรอกข้อมูลผู้จอง' })).toBeVisible();
    await page.getByTestId('submit-booking').click();
    const summary = page.getByTestId('error-summary');
    await expect(summary).toBeFocused();
    await expect(summary).toContainText('3');
    await expect(summary).toContainText('กรุณากรอกชื่อผู้จอง');
    await expect(summary).toContainText('กรุณากรอกเบอร์โทร');
    await expect(summary).toContainText('กรุณาระบุจำนวนผู้ใช้ห้อง');
    // Each error is tied to its field (aria-describedby + aria-invalid).
    for (const f of ['customerName', 'phone', 'partySize']) {
      const input = page.getByTestId(`field-${f}`);
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      const ids = (await input.getAttribute('aria-describedby')) ?? '';
      expect(ids.length).toBeGreaterThan(0);
    }
    await expectNoSeriousA11y(page, '/book/details errors');
    // Summary link moves focus to the field.
    await summary.getByRole('link').first().click();
    await expect(page.getByTestId('field-customerName')).toBeFocused();

    // Invalid formats.
    await page.getByTestId('field-customerName').fill('   ');
    await page.getByTestId('field-phone').fill('812345678');
    await page.getByTestId('field-partySize').fill('0');
    await page.getByTestId('submit-booking').click();
    await expect(summary).toBeFocused();
    await expect(summary).toContainText('กรุณากรอกชื่อผู้จอง');
    await expect(summary).toContainText('เบอร์โทรต้องเป็นตัวเลข 9–10 หลัก');
    await expect(summary).toContainText('จำนวนผู้ใช้ห้องต้องเป็นตัวเลข');
    // The field is a number input (letters can't be typed), so a fraction is the remaining bad format.
    await expect(page.getByTestId('field-partySize')).toHaveAttribute('type', 'number');
    await page.getByTestId('field-partySize').fill('2.5');
    await page.getByTestId('submit-booking').click();
    await expect(summary).toContainText('จำนวนผู้ใช้ห้องต้องเป็นตัวเลข');

    // Capacity is a warning only (H10): 5 people in room A (4) still books.
    await page.getByTestId('field-customerName').fill('คุณทดสอบ');
    await page.getByTestId('field-phone').fill('0812345678');
    await page.getByTestId('field-partySize').fill('5');
    await expect(page.getByTestId('capacity-warning')).toContainText('จุได้ 4 คน');
    await page.getByTestId('submit-booking').click();
    await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
    await expect(page.getByTestId('result-capacity')).toBeVisible();
  });

  test('server re-checks at submit: lead time, past time, closed date (UI could not know)', async ({ page }) => {
    // Today 09:00: 10:30 is bookable in the picker.
    const open = async (start: string, end: string, date = '2026-12-15') => {
      await page.goto(`/book/details?room=C&date=${date}&start=${start}&end=${end}`);
      await expect(page.getByRole('heading', { level: 1, name: 'กรอกข้อมูลผู้จอง' })).toBeVisible();
      await page.getByTestId('field-customerName').fill('คุณทดสอบ');
      await page.getByTestId('field-phone').fill('0812345678');
      await page.getByTestId('field-partySize').fill('2');
    };

    // LEAD_TIME_TOO_SHORT: the form was opened at 09:00, the server receives it at 09:31.
    await open('10:30', '11:30');
    await setServerClock(page.request, '2026-12-15T02:31:00Z');
    await page.getByTestId('submit-booking').click();
    await expect(page.getByTestId('submit-error')).toContainText('ต้องจองผ่านเว็บก่อนเวลาเริ่มอย่างน้อย 1 ชั่วโมง');
    await expect(page.getByTestId('field-customerName')).toHaveValue('คุณทดสอบ');

    // PAST_TIME: server time is past the start's 30-minute slot (11:05 for a 10:30 start; H14).
    await setServerClock(page.request, T0);
    await open('10:30', '11:30');
    await setServerClock(page.request, '2026-12-15T04:05:00Z');
    await page.getByTestId('submit-booking').click();
    await expect(page.getByTestId('submit-error')).toContainText('เวลานี้ผ่านไปแล้ว');

    // CLOSED_DATE: the owner closes the day while the customer is typing.
    await setServerClock(page.request, T0);
    await open('10:00', '11:00', '2026-12-22');
    await loginApi(page);
    const r = await page.request.post('/api/staff/closed-dates', { data: { date: '2026-12-22', reason: 'ปิดปรับปรุง' } });
    expect(r.status()).toBe(201);
    await page.getByTestId('submit-booking').click();
    await expect(page.getByTestId('submit-error')).toContainText('ร้านปิดวันที่');
    await expect(page.getByTestId('submit-error')).toContainText('22 ธ.ค.');
    await expect(page.getByTestId('submit-error')).toContainText('ปิดปรับปรุง');
  });

  test('picker blocks invalid choices with a reason: lead time, closed Sunday, closed date, beyond 30 days', async ({ page }) => {
    // Pre-close 22 Dec with a label.
    await loginApi(page);
    expect((await page.request.post('/api/staff/closed-dates', { data: { date: '2026-12-22', reason: 'ปิดปรับปรุงห้อง' } })).status()).toBe(201);

    await page.goto('/book?date=2026-12-15&room=A');
    // 09:00 now: starts ≤ 10:00 cannot be booked on the web (V-LT4 at 09:00 → 09:00/09:30 past or lead).
    await expect(page.getByTestId('start-option-0930')).toBeDisabled();
    await expect(page.getByTestId('start-option-1000')).toBeEnabled();
    await page.getByTestId('start-option-0930').locator('xpath=..').click({ force: true });
    await expect(page.getByTestId('start-hint')).toBeVisible();

    // Closed Sunday by manual date: the strip page shows Sunday disabled with "ปิด".
    await page.getByTestId('date-input').fill('2026-12-20');
    await expect(page.getByTestId('closed-day')).toContainText('ร้านปิดทุกวันอาทิตย์');
    await expect(page.getByTestId('date-option-2026-12-20')).toBeDisabled();

    // Special closed date: the public schedule says it is closed, with its label (gap b).
    await page.getByTestId('date-input').fill('2026-12-22');
    await expect(page.getByTestId('closed-day')).toContainText('ร้านปิด');
    await expect(page.getByTestId('closed-day')).toContainText('ปิดปรับปรุงห้อง');
    await expectNoSeriousA11y(page, '/book closed date');

    // Beyond 30 days (BR08): 14 Jan 2027 is the last web day; 15 Jan is refused with the reason.
    await page.getByTestId('date-input').fill('2027-01-15');
    await expect(page.getByTestId('date-input-error')).toContainText('จองผ่านเว็บได้ล่วงหน้าไม่เกิน 30 วัน');
    await page.getByTestId('date-input').fill('2027-01-14');
    await expect(page.getByTestId('date-input-error')).toHaveCount(0);
    // A date that does not exist says so once the field loses focus, and clears when fixed.
    await page.getByTestId('date-input').fill('31/02/2570');
    await page.getByTestId('date-input').blur();
    await expect(page.getByTestId('date-input-bad')).toContainText('วันที่ไม่ถูกต้อง');
    await expect(page.getByTestId('date-input')).toHaveAttribute('aria-invalid', 'true');
    await page.getByTestId('date-input').fill('14/01/2570');
    await expect(page.getByTestId('date-input-bad')).toHaveCount(0);
    // The last strip page cannot go further.
    for (let i = 0; i < 5; i += 1) if ((await page.getByTestId('week-next').getAttribute('aria-disabled')) !== 'true') await page.getByTestId('week-next').click();
    await expect(page.getByTestId('week-next')).toHaveAttribute('aria-disabled', 'true');
  });

  test('picker enforces opening hours, 1–4 h durations, the 30-min grid and the 30-min cleaning buffer', async ({ page }) => {
    // Existing booking B 10:00–12:00 on Wed 16 Dec: B is cleaned until 12:30.
    await apiPublicBooking(page.request, { roomId: 'B', date: '2026-12-16', start: '10:00', end: '12:00', ...customer() });
    await page.goto('/book?date=2026-12-16');
    await pick(page, 'room-option-B');
    // Grid: only :00 and :30 starts exist, from 08:00; the last start that fits 1 h is 19:00.
    await expect(page.getByTestId('start-option-0800')).toBeEnabled();
    await expect(page.locator('[data-testid^="start-option-"]').first()).toHaveAttribute('data-testid', 'start-option-0800');
    expect(await page.locator('[data-testid^="start-option-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice(-2)).every((m) => m === '00' || m === '30'))).toBe(true);
    await expect(page.getByTestId('start-option-1930')).toBeDisabled(); // OUTSIDE_HOURS: 1 h would end after 20:00
    await expect(page.getByTestId('start-option-1900')).toBeEnabled();
    // Booked and cleaning slots are not startable.
    await expect(page.getByTestId('start-option-1000')).toBeDisabled();
    await expect(page.getByTestId('start-option-1200')).toBeDisabled(); // cleaning 12:00–12:30
    await expect(page.getByTestId('start-option-1230')).toBeEnabled();
    // Before an existing booking the duration stops so the cleaning buffer fits: 08:00 → at most 09:30 (1.5 h).
    await pick(page, 'start-option-0800');
    await expect(page.getByTestId('duration-option-60')).toBeEnabled();
    await expect(page.getByTestId('duration-option-90')).toBeEnabled();
    await expect(page.getByTestId('duration-option-120')).toBeDisabled();
    // 1–4 h only, in 30-min steps.
    await pick(page, 'start-option-1300');
    const durations = await page.locator('[data-testid^="duration-option-"]').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-testid')!.split('-').pop())));
    expect(durations).toEqual([60, 90, 120, 150, 180, 210, 240]);
    // 19:00 start: only 1 h fits before 20:00.
    await pick(page, 'start-option-1900');
    await expect(page.getByTestId('duration-option-60')).toBeEnabled();
    await expect(page.getByTestId('duration-option-90')).toBeDisabled();
    await page.getByTestId('duration-option-90').locator('xpath=..').click({ force: true });
    await expect(page.getByTestId('duration-hint')).toBeVisible();
    await expectNoSeriousA11y(page, '/book durations');

    // A tampered URL cannot get around the rules: the server re-checks (outside hours, slot minute, buffer, length).
    for (const [q, text] of [
      ['room=C&date=2026-12-16&start=19:30&end=20:30', '08:00–20:00'],
      ['room=C&date=2026-12-16&start=10:15&end=11:15', ':00 หรือ :30'],
      ['room=C&date=2026-12-16&start=10:00&end=14:30', 'สูงสุด 4 ชั่วโมง'],
      ['room=B&date=2026-12-16&start=12:00&end=13:00', 'ทำความสะอาด'],
    ] as const) {
      await page.goto(`/book/details?${q}`);
      // The form shows first and is replaced once the fresh schedule says the selection is invalid.
      await page.waitForLoadState('networkidle');
      const invalid = page.getByTestId('selection-invalid');
      await expect(invalid.or(page.getByTestId('field-customerName')).first(), q).toBeVisible();
      if (await invalid.isVisible()) {
        await expect(invalid, q).toContainText(text); // stopped before the form
        continue;
      }
      await page.getByTestId('field-customerName').fill('คุณทดสอบ URL');
      await page.getByTestId('field-phone').fill('0812345678');
      await page.getByTestId('field-partySize').fill('2');
      await page.getByTestId('submit-booking').click();
      await expect(page.getByTestId('submit-error').or(page.getByTestId('slot-taken')).or(invalid).first(), q).toContainText(text);
    }
    const sched = await (await page.request.get('/api/public/schedule?date=2026-12-16')).json();
    // Nothing was booked by the tampered URLs: only the setup booking (B 10:00–12:00) holds cells.
    const booked = (sched.schedule.rooms as { roomId: string; cells: { start: string; state: string }[] }[])
      .flatMap((r) => r.cells.filter((c) => c.state !== 'FREE').map((c) => `${r.roomId}${c.start}`));
    expect(booked).toEqual(['B10:00', 'B10:30', 'B11:00', 'B11:30', 'B12:00']);
  });

  test('a failed page load says so (not "booking not saved") and the retry button recovers', async ({ page }) => {
    let fail = true;
    await page.route('**/api/public/meta', (route) => (fail ? route.abort('internetdisconnected') : route.continue()));
    await page.goto('/book');
    const panel = page.getByRole('alert').filter({ hasText: 'โหลดข้อมูลร้านไม่สำเร็จ' });
    await expect(panel).toContainText('ตรวจการเชื่อมต่ออินเทอร์เน็ต');
    await expect(panel).not.toContainText('บันทึกการจอง');
    fail = false;
    await panel.getByRole('button', { name: 'ลองใหม่' }).click();
    await expect(page.getByTestId('room-option-A')).toBeAttached();
  });

  test('SLOT_CONFLICT: two customers race for the same slot; the loser keeps the form and sees alternatives', async ({ browser, page }) => {
    const url = '/book/details?room=D&date=2026-12-16&start=13:00&end=14:00';
    const other = await browser.newContext({ locale: 'th-TH', timezoneId: 'Asia/Bangkok' });
    const page2 = await other.newPage();
    await page2.clock.setFixedTime(new Date(T0));
    for (const p of [page, page2]) {
      await p.goto(url);
      await p.getByTestId('field-customerName').fill(p === page ? 'ลูกค้าคนแรก' : 'ลูกค้าคนที่สอง');
      await p.getByTestId('field-phone').fill('0812345678');
      await p.getByTestId('field-partySize').fill('2');
    }
    await page.getByTestId('submit-booking').click();
    await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
    await expect(page.getByTestId('done-status')).toHaveAttribute('href', /\/status\?ref=[A-Z0-9]{10}$/);
    await page2.getByTestId('submit-booking').click();
    await expect(page2.getByTestId('slot-taken')).toBeVisible();
    await expect(page2.getByTestId('slot-taken')).toContainText('ถูกจองไปก่อน');
    await expect(page2.getByTestId('field-customerName')).toHaveValue('ลูกค้าคนที่สอง');
    await expect(page2.locator('[data-testid^="alt-"]').first()).toBeVisible();
    await expectNoSeriousA11y(page2, 'slot conflict');
    // Picking an alternative clears the stale "taken" banner and keeps the typed details.
    await page2.locator('[data-testid^="alt-"]').first().click();
    await expect(page2).not.toHaveURL(/start=13%3A00&end=14%3A00|start=13:00&end=14:00/);
    await expect(page2.getByTestId('slot-taken')).toHaveCount(0);
    await expect(page2.getByTestId('field-customerName')).toHaveValue('ลูกค้าคนที่สอง');
    await other.close();
  });

  test('OUTCOME_UNKNOWN: connection drops after the server saved; retry resends the same key, no double booking', async ({ page }) => {
    await page.goto('/book/details?room=A&date=2026-12-16&start=15:00&end=16:00');
    await page.getByTestId('field-customerName').fill('คุณเน็ตหลุด');
    await page.getByTestId('field-phone').fill('0812345678');
    await page.getByTestId('field-partySize').fill('2');

    // First POST reaches the server, but the browser never sees the answer.
    const keys: string[] = [];
    let dropped = false;
    await page.route('**/api/public/bookings', async (route) => {
      keys.push(route.request().headers()['idempotency-key'] ?? '');
      if (!dropped) {
        dropped = true;
        await route.fetch(); // server commits
        await route.abort('connectionreset');
        return;
      }
      await route.continue();
    });
    await page.getByTestId('submit-booking').click();
    await expect(page.getByTestId('outcome-unknown')).toBeVisible();
    await expect(page.getByTestId('submit-booking')).toHaveText(/ตรวจผลอีกครั้ง/);
    await page.getByTestId('submit-booking').click();
    await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);

    await loginApi(page);
    const sched = await (await page.request.get('/api/staff/schedule?date=2026-12-16')).json();
    expect(sched.bookings.filter((b: { customerName: string }) => b.customerName === 'คุณเน็ตหลุด')).toHaveLength(1);
  });

  test('server failure keeps the form and says nothing was saved (fault beforeCommit)', async ({ page }) => {
    await page.goto('/book/details?room=A&date=2026-12-16&start=16:00&end=17:00');
    await page.getByTestId('field-customerName').fill('คุณล้มเหลว');
    await page.getByTestId('field-phone').fill('0812345678');
    await page.getByTestId('field-partySize').fill('2');
    await armFault(page.request, 'beforeCommit');
    await page.getByTestId('submit-booking').click();
    await expect(page.getByTestId('submit-error')).toContainText('ยังไม่มีการกันห้อง');
    await expect(page.getByTestId('field-customerName')).toHaveValue('คุณล้มเหลว');
    await armFault(page.request, null);
  });

  test('status lookup: mismatch gives one neutral answer, then rate limit', async ({ page }) => {
    const b = await apiPublicBooking(page.request, { roomId: 'A', date: '2026-12-17', start: '10:00', end: '11:00', ...customer() });
    await page.goto('/status');
    await page.getByTestId('lookup-submit').click();
    await expect(page.getByTestId('error-summary')).toBeFocused();

    await page.getByTestId('field-ref').fill(b.publicRef);
    await page.getByTestId('field-last4').fill('0000');
    await page.getByTestId('lookup-submit').click();
    await expect(page.getByTestId('lookup-message')).toContainText('ไม่พบการจอง');
    await page.getByTestId('field-ref').fill('ZZZZZZZZ');
    await page.getByTestId('field-last4').fill('5678');
    await page.getByTestId('lookup-submit').click();
    await expect(page.getByTestId('lookup-message')).toContainText('ไม่พบการจองที่ตรงกับรหัสและเบอร์โทรนี้');
    await expectNoSeriousA11y(page, '/status not found');

    // 10 lookups per 10 minutes per IP; 2 used above.
    for (let i = 0; i < 8; i += 1) await page.request.post('/api/public/bookings/lookup', { data: { publicRef: 'ZZZZZZZZ', phoneLast4: '1111' } });
    await page.getByTestId('field-ref').fill(b.publicRef);
    await page.getByTestId('field-last4').fill('5678');
    await page.getByTestId('lookup-submit').click();
    await expect(page.getByTestId('lookup-message')).toContainText('ลองหลายครั้งเกินไป');
  });
});
