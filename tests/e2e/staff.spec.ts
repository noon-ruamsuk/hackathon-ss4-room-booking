// Staff side on the real stack (wrangler dev + Durable Object): login, forced password change, board, detail,
// every booking action, reschedule, new booking > 30 days, owner approval, STAFF limits, closed dates, users,
// notifications (bell + "มีการจองใหม่" bar + preferences + devices), logout. Runs on desktop and mobile projects.
import { expect, test, type Page } from '@playwright/test';
import {
  apiPublicBooking, apiStaffBooking, customer, DEMO_STAFF, expectNoHorizontalOverflow, expectNoSeriousA11y, freshStart,
  kindOf, loginApi, OWNER, pick, setServerClock, shotPath,
} from './support/stack.ts';

const TODAY = '2026-12-15'; // Tue

/** Moves the server clock and the browser clock together. */
async function clockTo(page: Page, iso: string): Promise<void> {
  await setServerClock(page.request, iso);
  await page.clock.setFixedTime(new Date(iso));
}

async function loginUi(page: Page, who: { username: string; password: string }): Promise<void> {
  await page.goto('/staff/login');
  await page.getByTestId('login-username').fill(who.username);
  await page.getByTestId('login-password').fill(who.password);
  await page.getByTestId('login-submit').click();
}

/** Opens the account area (account menu >= 840px, the "เมนู" sheet below). */
async function openAccount(page: Page): Promise<void> {
  const compact = page.getByTestId('staff-menu-button');
  if (await compact.isVisible()) await compact.click();
  else await page.getByTestId('account-menu-button').click();
}

/** /staff/queues shows both lists side by side on wide screens and as tabs on narrow ones. */
async function showApprovalTab(page: Page): Promise<void> {
  const tab = page.getByTestId('queues-tab-approval');
  await expect(page.getByTestId('approval-queue').or(tab).first()).toBeVisible();
  if (await tab.isVisible()) await tab.click();
}

async function openDetail(page: Page, id: number): Promise<void> {
  await page.goto(`/staff/bookings/${id}`);
  await expect(page.getByTestId('booking-detail')).toBeVisible();
}

test.describe('staff auth', () => {
  test('login errors, wrong password copy, forced password change, logout', async ({ page }) => {
    await freshStart(page);
    await page.goto('/staff');
    await expect(page).toHaveURL(/\/staff\/login\?next=%2Fstaff/);
    await expectNoSeriousA11y(page, 'login');

    // Empty submit: both field errors, focus on the first.
    await page.getByTestId('login-submit').click();
    await expect(page.getByText('กรุณากรอกชื่อผู้ใช้')).toBeVisible();
    await expect(page.getByText('กรุณากรอกรหัสผ่าน')).toBeVisible();
    await expect(page.getByTestId('login-username')).toBeFocused();

    // Wrong password: one generic message (no user enumeration), focus moves to it, the password is cleared.
    await page.getByTestId('login-username').fill(OWNER.username);
    await page.getByTestId('login-password').fill('not-the-password');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toContainText('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    await expect(page.getByTestId('login-password')).toHaveValue('');
    await page.getByTestId('login-username').fill('nobody-here');
    await page.getByTestId('login-password').fill('whatever-123');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toContainText('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    await expectNoSeriousA11y(page, 'login error');

    // A new STAFF account must change the temporary password before anything else.
    await loginApi(page, OWNER);
    const created = await page.request.post('/api/staff/users', { data: { displayName: 'พนักงานใหม่', username: 'new.staff', temporaryPassword: 'Temp-pass-2026x' } });
    expect(created.status(), await created.text()).toBe(201);
    await page.request.delete('/api/staff/session');
    await loginUi(page, { username: 'new.staff', password: 'Temp-pass-2026x' });
    await expect(page).toHaveURL(/\/staff\/password/);
    await expect(page.getByTestId('pw-cancel')).toHaveCount(0); // forced: no way around it
    await page.goto('/staff/queues');
    await expect(page).toHaveURL(/\/staff\/password/); // every staff page redirects back
    await expectNoSeriousA11y(page, 'forced password');

    await page.getByTestId('pw-current').fill('Temp-pass-2026x');
    await page.getByTestId('pw-next').fill('short-pw'); // 8 < 12
    await page.getByTestId('pw-confirm').fill('short-pw');
    await page.getByTestId('pw-submit').click();
    await expect(page.getByText('รหัสผ่านใหม่ต้องยาวอย่างน้อย 12 ตัวอักษร').first()).toBeVisible();
    // 12 characters that the server rejects for another reason: the copy says why (not "too short").
    await page.getByTestId('pw-next').fill('new.staff-pw-2026');
    await page.getByTestId('pw-confirm').fill('new.staff-pw-2026');
    await page.getByTestId('pw-submit').click();
    await expect(page.getByText('รหัสผ่านใหม่ต้องไม่มีชื่อผู้ใช้อยู่ในรหัส').first()).toBeVisible();
    await page.getByTestId('pw-next').fill('Brand-new-pass-77');
    await page.getByTestId('pw-confirm').fill('Brand-new-pass-7');
    await page.getByTestId('pw-submit').click();
    await expect(page.getByText('รหัสผ่านใหม่ 2 ช่องไม่ตรงกัน').first()).toBeVisible();
    await page.getByTestId('pw-confirm').fill('Brand-new-pass-77');
    await page.getByTestId('pw-submit').click();
    await expect(page).toHaveURL(/\/staff\/queues/); // goes on to where the user was heading
    await expect(page.getByText('เปลี่ยนรหัสผ่านแล้ว')).toBeVisible();

    // Logout ends the session; staff pages need a login again.
    await openAccount(page);
    await page.getByTestId('logout').click();
    await expect(page).toHaveURL(/\/staff\/login/);
    expect((await page.request.get('/api/staff/schedule?date=2026-12-15')).status()).toBe(401);
    await page.goto('/staff');
    await expect(page).toHaveURL(/\/staff\/login/);
    await loginUi(page, { username: 'new.staff', password: 'Brand-new-pass-77' });
    await expect(page).toHaveURL(/\/staff$/);
  });
});

test.describe('board and booking actions', () => {
  test('board → detail; confirm, check-in, cancel with reason (short notice), release', async ({ page }, info) => {
    await freshStart(page);
    await loginApi(page);
    const web = await apiPublicBooking(page.request, { roomId: 'A', date: TODAY, start: '13:00', end: '14:00', ...customer({ customerName: 'ลูกค้าเว็บ ยืนยัน' }) });
    const arrive = await apiStaffBooking(page.request, { roomId: 'B', date: TODAY, start: '10:00', end: '11:00', ...customer({ customerName: 'ลูกค้ามาถึง' }) });
    const noShow = await apiStaffBooking(page.request, { roomId: 'C', date: TODAY, start: '10:00', end: '11:00', ...customer({ customerName: 'ลูกค้าไม่มา' }) });
    const webId = (await (await page.request.get(`/api/staff/schedule?date=${TODAY}`)).json()).bookings.find((b: { publicRef: string }) => b.publicRef === web.publicRef).bookingId as number;

    // Board: the web booking is on the board; opening it shows the detail.
    await page.goto('/staff');
    await expect(page.getByTestId('board-date')).toContainText('15 ธ.ค. 2569');
    const wide = (page.viewportSize()?.width ?? 0) >= 1024;
    if (wide) await page.getByTestId(`board-block-${webId}`).click();
    else await page.getByTestId(`open-booking-${webId}`).click();
    await expect(page).toHaveURL(new RegExp(`/staff/bookings/${webId}`));
    await expect(page.getByRole('heading', { name: 'ลูกค้าเว็บ ยืนยัน' })).toBeVisible(); // drawer/page title
    await expect(page.getByTestId('detail-when')).toContainText('13:00–14:00');
    await expectNoSeriousA11y(page, 'detail');
    await page.screenshot({ path: shotPath(kindOf(info), `20-staff-detail-${info.project.name}`) });

    // Confirm (quick action) → status row and history.
    await page.getByTestId('action-confirm').click();
    await expect(page.getByTestId('status-confirmation')).toContainText('ยืนยันแล้ว');
    await expect(page.getByTestId('action-confirm')).toHaveAttribute('aria-disabled', 'true');

    // Check-in opens 30 min before start (09:30 for 10:00).
    await openDetail(page, arrive.bookingId);
    await expect(page.getByTestId('action-checkIn')).toHaveAttribute('aria-disabled', 'true');
    await clockTo(page, '2026-12-15T02:40:00Z'); // 09:40
    await page.reload();
    await page.getByTestId('action-checkIn').click();
    await expect(page.getByTestId('status-arrival')).toContainText('มาถึงแล้ว');

    // Customer status page now says "มาถึงแล้ว" (gap a).
    const lookup = await page.request.post('/api/public/bookings/lookup', { data: { publicRef: arrive.publicRef, phoneLast4: '5678' } });
    expect((await lookup.json()).booking.status.arrival).toBe('CHECKED_IN');
    await page.goto('/status');
    await page.getByTestId('field-ref').fill(arrive.publicRef);
    await page.getByTestId('field-last4').fill('5678');
    await page.getByTestId('lookup-submit').click();
    await expect(page.getByTestId('lookup-result')).toContainText('มาถึงแล้ว');

    // Cancel needs a reason; 13:00 is within 4 h of 09:40 → short notice.
    await openDetail(page, webId);
    await page.getByTestId('action-cancel').click();
    const dlg = page.getByTestId('dialog-cancel');
    await expect(dlg).toBeVisible();
    await expect(page.getByTestId('dialog-cancel-back')).toBeFocused(); // safe button first
    await expect(page.getByTestId('notice-preview')).toContainText('ยกเลิกกระชั้นชิด');
    await page.getByTestId('dialog-cancel-submit').click();
    await expect(dlg.getByText('กรุณาเลือกเหตุผล').first()).toBeVisible();
    await expectNoSeriousA11y(page, 'cancel dialog');
    await pick(page, 'cancel-reason-CUSTOMER_BUSY');
    await page.getByTestId('dialog-cancel-submit').click();
    await expect(page.getByText(/ยกเลิกการจองแล้ว \(.*กระชั้นชิด/)).toBeVisible();
    await openDetail(page, webId);
    await expect(page.getByTestId('detail-closed')).toBeVisible();
    await expect(page.getByTestId('history')).toContainText('กระชั้นชิด');

    // Release (no-show) is possible 30 min after the start: 10:31 for the 10:00 booking.
    await openDetail(page, noShow.bookingId);
    await expect(page.getByTestId('action-release')).toHaveAttribute('aria-disabled', 'true');
    await clockTo(page, '2026-12-15T03:31:00Z');
    await page.reload();
    // Overdue: the badge says so, confirming is gone and "ปล่อยห้อง" is the primary action.
    await expect(page.getByTestId('detail-status')).toContainText('เกินเวลา');
    await expect(page.getByTestId('overdue-hint')).toBeVisible();
    await expect(page.getByTestId('action-confirm')).toHaveCount(0);
    await expect(page.getByTestId('action-release')).toHaveClass(/danger-solid/);
    // On the board (list on mobile, call queue on desktop) the quick button is "ปล่อยห้อง", not "ลูกค้ายืนยันแล้ว".
    await page.goto('/staff?date=2026-12-15');
    await expect(page.getByTestId(`quick-release-${noShow.bookingId}`).first()).toBeVisible();
    await expect(page.getByTestId(`quick-confirm-${noShow.bookingId}`)).toHaveCount(0);
    await openDetail(page, noShow.bookingId);
    await page.getByTestId('action-release').click();
    await expect(page.getByTestId('dialog-release')).toBeVisible();
    await pick(page, 'release-reason-UNREACHABLE');
    await page.getByTestId('dialog-release-submit').click();
    await openDetail(page, noShow.bookingId);
    await expect(page.getByTestId('detail-closed')).toBeVisible();
    await expect(page.getByTestId('detail-status')).toContainText('ไม่มาตามนัด');
  });

  test('reschedule shows the short-notice class before and after saving', async ({ page }) => {
    await freshStart(page, { now: '2026-12-15T03:35:00Z' }); // 10:35
    await loginApi(page);
    const b = await apiStaffBooking(page.request, { roomId: 'D', date: TODAY, start: '14:00', end: '15:00', ...customer({ customerName: 'ลูกค้าเลื่อนเวลา' }) });
    await openDetail(page, b.bookingId);
    await page.getByTestId('action-reschedule').click();
    await expect(page).toHaveURL(new RegExp(`/staff/bookings/${b.bookingId}/reschedule`));
    await expect(page.getByTestId('rs-original')).toContainText('14:00–15:00');
    await pick(page, 'start-option-1600');
    await pick(page, 'duration-option-60');
    await expect(page.getByTestId('rs-new')).toContainText('16:00–17:00');
    await expect(page.getByTestId('rs-notice')).toContainText('เปลี่ยนการจองกระชั้นชิด');
    await expectNoSeriousA11y(page, 'reschedule');
    await page.getByTestId('rs-submit').click();
    await expect(page.getByText(/เปลี่ยนการจองแล้ว \(.*กระชั้นชิด.*\) · ใหม่: ห้อง D/)).toBeVisible();
    await openDetail(page, b.bookingId);
    await expect(page.getByTestId('detail-when')).toContainText('16:00–17:00');
    await expect(page.getByTestId('history')).toContainText('กระชั้นชิด');
  });
});

test.describe('form helpers', () => {
  test('new booking: pick a past customer from the name suggestions (fills phone and LINE)', async ({ page }) => {
    await freshStart(page);
    await loginApi(page);
    await apiStaffBooking(page.request, { roomId: 'A', date: '2026-12-16', start: '10:00', end: '11:00', ...customer({ customerName: 'คุณลูกค้าประจำ', phone: '0861112222', lineContact: 'regular-line' }) });
    await page.goto('/staff/bookings/new?date=2026-12-17');
    const name = page.getByTestId('nb-name');
    await name.fill('ลูกค้าประ');
    const option = page.getByTestId('nb-name-suggest-option');
    await expect(option).toHaveCount(1);
    await expect(option).toContainText('086 111 2222');
    await expect(name).toHaveAttribute('aria-expanded', 'true');
    await expectNoSeriousA11y(page, 'name suggestions open');
    await name.press('ArrowDown');
    await name.press('Enter');
    await expect(name).toHaveValue('คุณลูกค้าประจำ');
    await expect(page.getByTestId('nb-phone')).toHaveValue('0861112222');
    await expect(page.getByTestId('nb-line')).toHaveValue('regular-line');
    await expect(page.getByTestId('nb-name-suggest-list')).toBeHidden();
    await expect(page.getByTestId('nb-party')).toHaveAttribute('type', 'number');
  });

  test('board date field shows the Buddhist year and picks from the calendar', async ({ page }) => {
    await freshStart(page);
    await loginApi(page);
    await page.goto('/staff');
    const input = page.getByTestId('board-date-input');
    await expect(input).toHaveValue('15/12/2569');
    // Typing in พ.ศ. moves the board.
    await input.fill('18/12/2569');
    await expect(page.getByTestId('board-date')).toContainText('18 ธ.ค. 2569');
    // The calendar heads the month in พ.ศ. and a day click sets the date.
    await page.getByTestId('board-date-input-calendar').click();
    const panel = page.getByTestId('board-date-input-panel');
    await expect(panel).toContainText('ธันวาคม 2569');
    await expectNoSeriousA11y(page, 'date calendar open');
    await panel.locator('[data-date="2026-12-21"]').click();
    await expect(panel).toBeHidden();
    await expect(input).toHaveValue('21/12/2569');
    await expect(page.getByTestId('board-date')).toContainText('21 ธ.ค. 2569');
  });
});

test.describe('approval (> 30 days)', () => {
  test('owner adds a booking 36 days ahead (pending), approves one and rejects another', async ({ page }) => {
    await freshStart(page);
    await loginApi(page);
    await page.goto('/staff/bookings/new?date=2027-01-20');
    await expect(page.getByTestId('needs-approval')).toBeVisible();
    await pick(page, 'room-option-D');
    await pick(page, 'start-option-0900');
    await pick(page, 'duration-option-180');
    await expect(page.getByTestId('nb-selection')).toContainText('09:00–12:00');
    // Corporate checkbox is required beyond 30 days.
    await pick(page, 'nb-source-STAFF_LINE');
    await page.getByTestId('nb-name').fill('บริษัท ทดสอบ จำกัด');
    await page.getByTestId('nb-phone').fill('0899999999');
    await page.getByTestId('nb-party').fill('10');
    await page.getByTestId('nb-submit').click();
    await expect(page.getByText('กรุณายืนยันว่าคำขอนี้มาจากลูกค้าองค์กร').first()).toBeVisible();
    await page.getByTestId('nb-corporate').check({ force: true });
    await expectNoSeriousA11y(page, 'new booking > 30 days');
    await page.getByTestId('nb-submit').click();
    await expect(page.getByText("บันทึกเป็น 'รอร้านอนุมัติ' แล้ว")).toBeVisible();
    await expect(page).toHaveURL(/\/staff\?date=2027-01-20/);

    const second = await apiStaffBooking(page.request, { roomId: 'A', date: '2027-01-21', start: '10:00', end: '11:00', ...customer({ customerName: 'จะไม่อนุมัติ' }) });
    const q = await (await page.request.get('/api/staff/queues')).json();
    const first = q.approvalQueue.find((x: { customerName: string }) => x.customerName === 'บริษัท ทดสอบ จำกัด');
    expect(first.status.approval).toBe('PENDING');

    // Approve from the queue page.
    await page.goto('/staff/queues');
    await showApprovalTab(page);
    // Escape on the reject dialog puts focus back on the button that opened it.
    await page.getByTestId(`reject-${first.bookingId}`).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('dialog-reject')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialog-reject')).toBeHidden();
    await expect(page.getByTestId(`reject-${first.bookingId}`)).toBeFocused();
    await page.getByTestId(`approve-${first.bookingId}`).click();
    await expect(page.getByTestId('dialog-approve')).toBeVisible();
    await page.getByTestId('dialog-approve-submit').click();
    await expect(page.getByTestId(`approval-row-${first.bookingId}`)).toHaveCount(0);
    await openDetail(page, first.bookingId);
    await expect(page.getByTestId('status-approval')).toContainText('อนุมัติแล้ว');

    // Reject from the detail: the booking ends as rejected.
    await openDetail(page, second.bookingId);
    await page.getByTestId('action-reject').click();
    await expect(page.getByTestId('dialog-reject')).toBeVisible();
    await page.getByTestId('dialog-reject-submit').click();
    await expect(page.getByTestId('detail-closed')).toContainText('ไม่ได้รับอนุมัติ');
  });

  test('a STAFF account sees approve/reject disabled with "เฉพาะเจ้าของร้าน" (queue + detail) and no users page', async ({ page }) => {
    await freshStart(page, { scenario: 'demo' });
    await loginApi(page, DEMO_STAFF);
    const q = await (await page.request.get('/api/staff/queues')).json();
    const pending = q.approvalQueue[0];
    expect(pending.allowedActions.approve).toEqual({ allowed: false, reason: 'FORBIDDEN' }); // gap e
    await page.goto('/staff/queues');
    await showApprovalTab(page);
    const approve = page.getByTestId(`approve-${pending.bookingId}`);
    await expect(approve).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId(`approval-row-${pending.bookingId}`)).toContainText('เฉพาะเจ้าของร้าน');
    await expect(page.getByTestId(`reject-${pending.bookingId}`)).toHaveAttribute('aria-disabled', 'true');
    await approve.click({ force: true }); // aria-disabled: pressing it opens nothing
    await expect(page.getByTestId('dialog-approve')).toHaveCount(0);
    await expectNoSeriousA11y(page, 'staff queue');

    await openDetail(page, pending.bookingId);
    await expect(page.getByTestId('action-approve')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('detail-actions')).toContainText('เฉพาะเจ้าของร้าน');

    await page.goto('/staff/users');
    await expect(page.getByTestId('owner-only')).toBeVisible();
    const direct = await page.request.post(`/api/staff/bookings/${pending.bookingId}/approval`, { data: { expectedVersion: pending.version, decision: 'APPROVED' } });
    expect(direct.status()).toBe(403);
  });
});

test.describe('owner admin', () => {
  test('closed dates: close a date with a booking (impact shown), customers see the label, reopen', async ({ page }) => {
    await freshStart(page);
    await loginApi(page);
    const closedBooking = await apiStaffBooking(page.request, { roomId: 'B', date: '2026-12-23', start: '10:00', end: '12:00', ...customer({ customerName: 'ลูกค้าวันปิด' }) });
    await page.goto('/staff/closed-dates');
    await expectNoSeriousA11y(page, 'closed dates');
    await page.getByTestId('closed-date-input').fill('2026-12-23');
    await page.getByTestId('closed-reason-input').fill('ทำความสะอาดใหญ่');
    await page.getByTestId('closed-date-submit').click();
    await expect(page.getByTestId('close-date-dialog')).toBeVisible();
    await expect(page.getByTestId('close-date-dialog')).toContainText('การจองเดิม 1 รายการยังอยู่');
    await page.getByTestId('close-date-confirm').click();
    await expect(page.getByTestId('closed-date-2026-12-23')).toContainText('ทำความสะอาดใหญ่');

    // The public schedule carries the label (gap b) and the date is closed for customers.
    const pub = await (await page.request.get('/api/public/schedule?date=2026-12-23')).json();
    expect(pub.closedLabel).toBe('ทำความสะอาดใหญ่');

    // On a closed date the cancel dialog offers "ร้านปิดวันนั้น".
    await page.goto(`/staff/bookings/${closedBooking.bookingId}`);
    await page.getByTestId('action-cancel').click();
    await expect(page.getByTestId('cancel-reason-SHOP_CLOSED')).toBeAttached();
    await page.keyboard.press('Escape');

    await page.goto('/staff/closed-dates');
    await page.getByTestId('closed-reopen-2026-12-23').click();
    await page.getByTestId('reopen-confirm').click();
    await expect(page.getByTestId('closed-date-2026-12-23')).toHaveCount(0);
    // Its row is gone, so focus lands on the page title instead of <body>.
    await expect(page.locator('h1[data-page-title="true"]')).toBeFocused();

    // On an open date it does not.
    await page.goto(`/staff/bookings/${closedBooking.bookingId}`);
    await page.getByTestId('action-cancel').click();
    await expect(page.getByTestId('cancel-reason-CUSTOMER_BUSY')).toBeAttached();
    await expect(page.getByTestId('cancel-reason-SHOP_CLOSED')).toHaveCount(0);
  });

  test('unknown staff path stays in the staff shell; own account offers a password change, not a reset', async ({ page }) => {
    await freshStart(page);
    await loginApi(page);
    await page.goto('/staff/nope');
    await expect(page.getByRole('heading', { level: 1, name: 'ไม่พบหน้านี้' })).toBeVisible();
    await expect(page.getByTestId('go-board')).toHaveAttribute('href', '/staff');
    await expect(page.getByTestId('nav-book')).toHaveCount(0);
    await page.goto('/staff/users');
    await expect(page.getByTestId(`user-own-password-${OWNER.username}`)).toHaveAttribute('href', '/staff/password');
    await expect(page.getByTestId(`user-reset-${OWNER.username}`)).toHaveCount(0);

  });

  test('users: add a staff account, deactivate it; the account can no longer log in', async ({ page }) => {
    await freshStart(page);
    await loginApi(page);
    await page.goto('/staff/users');
    await page.getByTestId('add-user').click();
    await page.getByTestId('create-user-submit').click();
    await expect(page.getByText('กรุณากรอกชื่อที่แสดง').first()).toBeVisible();
    await page.getByTestId('user-display-name').fill('สมศรี ทดสอบ');
    await page.getByTestId('user-username').fill('somsri');
    await page.getByTestId('user-temp-password').fill('Temp-pass-x9-1');
    await expectNoSeriousA11y(page, 'create user dialog');
    await page.getByTestId('create-user-submit').click();
    await expect(page.getByTestId('user-row-somsri')).toContainText('สมศรี ทดสอบ');
    await page.getByTestId('user-deactivate-somsri').click();
    await page.getByTestId('deactivate-confirm').click();
    await expect(page.getByTestId('user-activate-somsri')).toBeVisible();
    const login = await page.request.post('/api/staff/session', { data: { username: 'somsri', password: 'Temp-pass-x9-1' } });
    expect(login.status()).toBe(401);
  });
});

test.describe('notifications', () => {
  test('realtime: a new web booking reaches the bell and the "มีการจองใหม่ · ดู" bar in seconds (live channel, not the 30 s poll); ดู opens it and marks it read', async ({ page }) => {
    await freshStart(page);
    await loginApi(page);
    await page.goto('/staff');
    // Wait for the first unread count: anything before it is "already there", not new.
    await expect(page.getByTestId('bell-button')).toHaveAttribute('aria-label', 'การแจ้งเตือน, ไม่มีรายการที่ยังไม่อ่าน');
    await expect(page.getByTestId('bell-count')).toHaveCount(0);

    const b = await apiPublicBooking(page.request, { roomId: 'C', date: '2026-12-16', start: '15:00', end: '16:00', ...customer({ customerName: 'จองใหม่จากเว็บ' }) });
    // No focus event and no reload: only the live channel can deliver this within 5 s (the fallback poll is 30 s).
    await expect(page.getByTestId('bell-count')).toHaveText('1', { timeout: 5_000 });
    await expect(page.getByTestId('new-bookings-bar')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('new-bookings-text')).toHaveText('มีการจองใหม่ 1 รายการ');
    await expect(page.getByTestId('notif-live')).toContainText('มีการแจ้งเตือนใหม่');
    await expectNoSeriousA11y(page, 'board with new-bookings bar');
    await expectNoHorizontalOverflow(page, 'board with new-bookings bar');
    await page.getByTestId('new-bookings-view').click();
    await expect(page.getByRole('heading', { name: 'จองใหม่จากเว็บ' })).toBeVisible();
    await expect(page).toHaveURL(/\/staff\/bookings\/\d+/);
    await expect(page.getByTestId('bell-count')).toHaveCount(0);
    expect(b.publicRef).toBeTruthy();

    // A second one after a full page refresh: the bell shows it, the panel lists it.
    await apiPublicBooking(page.request, { roomId: 'D', date: '2026-12-16', start: '15:00', end: '16:00', ...customer({ customerName: 'จองใหม่รอบสอง' }) });
    await page.goto('/staff');
    await expect(page.getByTestId('bell-count')).toHaveText('1');
    await page.getByTestId('bell-button').click();
    await expect(page.getByTestId('notif-panel')).toContainText('จองใหม่รอบสอง');
    await expectNoSeriousA11y(page, 'notification panel');
    await page.getByTestId('notif-mark-all').click();
    await expect(page.getByTestId('bell-count')).toHaveCount(0);
  });

  test('settings: per-type preferences persist (gap c); another device is removable by id (gap d)', async ({ page }) => {
    await freshStart(page);
    await loginApi(page);
    for (const name of ['old-tablet', 'old-phone']) {
      const r = await page.request.post('/api/staff/push/subscriptions', {
        data: { endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${name}`, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) }, uaLabel: name },
      });
      expect(r.status(), await r.text()).toBe(201);
    }
    // Push is on in the E2E stack (throwaway VAPID pair from write-env.ts reached the Worker).
    expect((await (await page.request.get('/api/staff/push/vapid-public-key')).json()).enabled).toBe(true);
    await page.goto('/staff/settings/notifications');
    await expect(page.getByTestId('notif-settings')).toBeVisible();
    await expect(page.getByTestId('push-prefs-unavailable')).toHaveCount(0);
    const sw = page.getByTestId('push-type-NEW_WEB_BOOKING');
    await expect(sw).toBeChecked();
    await sw.click({ force: true });
    await expect(sw).not.toBeChecked();
    await page.reload();
    await expect(page.getByTestId('push-type-NEW_WEB_BOOKING')).not.toBeChecked();
    const prefs = await (await page.request.get('/api/staff/notifications/preferences')).json();
    expect(prefs.preferences.NEW_WEB_BOOKING).toBe(false);

    const devices = (await (await page.request.get('/api/staff/push/subscriptions')).json()).devices as { subscriptionId: number; label: string }[];
    expect(devices).toHaveLength(2);
    const remove = page.getByTestId(`device-remove-${devices[0]?.subscriptionId}`);
    await expect(remove).not.toHaveAttribute('aria-disabled', 'true');
    await remove.click();
    await expect(page.getByTestId(`device-remove-${devices[0]?.subscriptionId}`)).toHaveCount(0);
    const left = (await (await page.request.get('/api/staff/push/subscriptions')).json()).devices;
    expect(left).toHaveLength(1);
    await expectNoSeriousA11y(page, 'notification settings');
  });

  test('STAFF sees owner-only notification types switched off with a reason', async ({ page }) => {
    await freshStart(page, { scenario: 'demo' });
    await loginApi(page, DEMO_STAFF);
    await page.goto('/staff/settings/notifications');
    await expect(page.getByTestId('push-type-APPROVAL_REQUESTED')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('notif-settings')).toContainText('เฉพาะเจ้าของร้าน');
    await expect(page.getByTestId('push-type-NEW_WEB_BOOKING')).toBeChecked();
  });
});
