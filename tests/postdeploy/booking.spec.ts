// Group 2 · Customer booking flow on production, plus the SLOT_CONFLICT race (group 3) that needs the slot this flow
// books. Writes exactly one booking (QA_CUSTOMER, a free slot far in the web window) and records its ref in the
// ledger for cleanup. Public create budget used: 2 of 10 per 10 min (the booking + the losing race); lookups: 3 of 10.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  evidence, expectNoHorizontalOverflow, expectNoSeriousA11y, findFarFreeSlot, getMeta, pick, QA_CUSTOMER, recordCreated,
  watchConsole, type FreeSlot,
} from './support.ts';

test.describe.configure({ mode: 'serial' });

let slot: FreeSlot;
let ref = '';
let rival: { context: BrowserContext; page: Page } | null = null;

async function fillForm(p: Page, name: string): Promise<void> {
  await p.getByTestId('field-customerName').fill(name);
  await p.getByTestId('field-phone').fill(QA_CUSTOMER.phone);
  await p.getByTestId('field-partySize').fill(QA_CUSTOMER.partySize);
  await p.getByTestId('field-notes').fill(QA_CUSTOMER.notes);
}

test.describe('[2 flow] customer books on production', () => {
  test.afterAll(async () => {
    await rival?.context.close();
  });

  test('pick date (week paging), room, start, duration → details → submit → done page with ref and status', async ({ page, browser }, info) => {
    const errors = watchConsole(page, info);
    const meta = await getMeta(page.request);
    slot = await findFarFreeSlot(page.request, meta);
    info.annotations.push({ type: 'slot', description: `${slot.date} ห้อง ${slot.roomId} ${slot.start}–${slot.end}` });

    await test.step('date strip: first page is today, prev disabled; page forward to the target date', async () => {
      await page.goto('/book');
      await expect(page.getByRole('heading', { level: 1, name: 'จองห้องประชุม' })).toBeVisible();
      await expect(page.getByTestId(`date-option-${meta.today}`)).toBeVisible();
      await expect(page.getByTestId('week-prev')).toHaveAttribute('aria-disabled', 'true');
      const target = page.getByTestId(`date-option-${slot.date}`);
      for (let i = 0; i < 6 && !(await target.isVisible()); i += 1) await page.getByTestId('week-next').click();
      await expect(target).toBeVisible();
      await expect(page.getByTestId('week-prev')).not.toHaveAttribute('aria-disabled', 'true');
      await pick(page, `date-option-${slot.date}`);
      await expect(target).toBeChecked();
    });

    await test.step('room, start and 1-hour duration', async () => {
      await pick(page, `room-option-${slot.roomId}`);
      const start = page.getByTestId(`start-option-${slot.start.replace(':', '')}`);
      await expect(start).toBeEnabled();
      await pick(page, `start-option-${slot.start.replace(':', '')}`);
      await expect(page.getByTestId('duration-option-60')).toBeEnabled();
      await pick(page, 'duration-option-60');
      await evidence(page, info, 'flow-1-picker');
      await page.getByTestId('go-details').click();
    });

    const detailsUrl = new RegExp(`/book/details\\?.*room=${slot.roomId}.*date=${slot.date}.*start=${slot.start.replace(':', '%3A')}.*end=${slot.end.replace(':', '%3A')}`);
    await test.step('details form (and a rival customer opens the same slot in a second browser)', async () => {
      await expect(page).toHaveURL(detailsUrl);
      await expect(page.getByRole('heading', { level: 1, name: 'กรอกข้อมูลผู้จอง' })).toBeVisible();
      await expect(page.getByTestId('key-conditions')).toContainText('ไม่มีมัดจำ');
      await fillForm(page, QA_CUSTOMER.customerName);
      await expectNoSeriousA11y(page, '/book/details filled');

      // Second customer, own cookies/storage, form loaded before the first one submits (the real race).
      const context = await browser.newContext({ locale: 'th-TH', timezoneId: 'Asia/Bangkok', viewport: { width: 1280, height: 800 } });
      const p2 = await context.newPage();
      await p2.goto(page.url());
      await expect(p2.getByTestId('booking-form')).toBeVisible();
      await fillForm(p2, `${QA_CUSTOMER.customerName} คนที่สอง`);
      rival = { context, page: p2 };
      await evidence(page, info, 'flow-2-details');
    });

    await test.step('submit → done page shows the ref and "รอยืนยันทางโทรศัพท์"', async () => {
      await page.getByTestId('submit-booking').click();
      await expect(page.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toBeVisible();
      ref = (await page.getByTestId('booking-ref').innerText()).trim();
      expect(ref).toMatch(/^[A-Z0-9]{8,16}$/);
      recordCreated({ ...slot, ref, createdAt: new Date().toISOString(), via: 'web UI (booking.spec)' });
      info.annotations.push({ type: 'created-ref', description: ref });
      await expect(page.getByTestId('booking-status')).toContainText('รอยืนยันทางโทรศัพท์');
      await expect(page.getByTestId('booking-facts')).toContainText(`ห้อง ${slot.roomId}`);
      await expect(page.getByTestId('booking-facts')).toContainText(slot.start);
      await expectNoSeriousA11y(page, '/book/done');
      await expectNoHorizontalOverflow(page, '/book/done');
      await evidence(page, info, 'flow-3-done');
    });
    expect(errors.appErrors(), 'console errors during the flow').toEqual([]);
  });

  test('[3 validation] SLOT_CONFLICT: the rival submits the slot just booked and sees the conflict, form kept', async ({}, info) => {
    test.skip(!rival || !ref, 'needs the booking from the previous test');
    const p2 = rival!.page;
    await p2.getByTestId('submit-booking').click();
    const taken = p2.getByTestId('slot-taken');
    await expect(taken).toBeVisible();
    await expect(taken).toContainText('ถูกจองไปก่อน');
    await expect(p2.getByTestId('field-customerName')).toHaveValue(`${QA_CUSTOMER.customerName} คนที่สอง`);
    await expect(p2.getByRole('heading', { level: 1, name: 'จองห้องสำเร็จ' })).toHaveCount(0);
    await expectNoSeriousA11y(p2, 'slot conflict');
    await evidence(p2, info, 'validation-slot-conflict');
  });

  test('/status lookup: ref + last 4 digits finds it; a wrong phone and an unknown ref give the same not-found', async ({ page }, info) => {
    test.skip(!ref, 'needs the booking from the first test');
    const errors = watchConsole(page, info);
    await page.goto('/status');
    await page.getByTestId('field-ref').fill(ref.toLowerCase()); // case-insensitive per contract
    await page.getByTestId('field-last4').fill(QA_CUSTOMER.last4);
    await page.getByTestId('lookup-submit').click();
    const result = page.getByTestId('lookup-result');
    await expect(result).toContainText(ref);
    await expect(result).toContainText(`ห้อง ${slot.roomId}`);
    await expect(result).toContainText('รอยืนยันทางโทรศัพท์');
    await expectNoSeriousA11y(page, '/status found');
    await evidence(page, info, 'flow-4-status-found');

    await page.getByTestId('field-last4').fill('0000');
    const r1 = page.waitForResponse((r) => r.url().endsWith('/api/public/bookings/lookup'));
    await page.getByTestId('lookup-submit').click();
    const wrongPhoneRes = await r1;
    expect(wrongPhoneRes.status()).toBe(404);
    const wrongPhoneBody = (await wrongPhoneRes.json()) as { error: unknown };
    const msg = page.getByTestId('lookup-message');
    await expect(msg).toContainText('ไม่พบการจองที่ตรงกับรหัสและเบอร์โทรนี้');
    await expect(result).toHaveCount(0);
    const wrongPhone = (await msg.innerText()).trim();
    await evidence(page, info, 'flow-5-status-wrong-phone');

    // Unknown ref: the message is identical, so a wrong phone does not reveal that the ref exists.
    await page.getByTestId('field-ref').fill('ZZZZZZZZ');
    await page.getByTestId('field-last4').fill(QA_CUSTOMER.last4);
    const r2 = page.waitForResponse((r) => r.url().endsWith('/api/public/bookings/lookup'));
    await page.getByTestId('lookup-submit').click();
    const unknownRes = await r2;
    expect(unknownRes.status()).toBe(404);
    expect(((await unknownRes.json()) as { error: unknown }).error).toEqual(wrongPhoneBody.error);
    await expect(msg).toBeVisible();
    expect((await msg.innerText()).trim()).toBe(wrongPhone);
    // The two not-found answers are real HTTP 404s, which Chrome logs as "Failed to load resource"; anything else fails.
    expect(errors.appErrors([{ path: '/api/public/bookings/lookup', status: 404 }]), 'console errors').toEqual([]);
  });
});
