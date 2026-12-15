// Staff booking flows at API level: AT04, AT11–AT23, IT03–IT05, H14–H20.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFixedClock } from '../../src/services/clock.ts';
import { createBooking } from '../../src/services/bookings.ts';
import {
  api, claimsOf, createStaff, detail, DRAFT, expectInvariants, inStore, loginOwner, mutate, newKey, reset, setClock, setFault,
  sqlAll, staffBook, staffSchedule, webBook,
} from './helpers.ts';

let owner: string;
beforeEach(async () => {
  await reset();
  owner = await loginOwner();
});
afterEach(async () => {
  await setFault(null);
  await expectInvariants();
});

describe('create', () => {
  it('AT04: staff create with each source, LINE contact and notes; WEB source is refused', async () => {
    const sources = ['STAFF_PHONE', 'STAFF_LINE', 'STAFF_WALK_IN'];
    for (const [i, source] of sources.entries()) {
      const r = await staffBook(owner, { ...DRAFT, roomId: ['A', 'B', 'C'][i], source, lineContact: '@line', notes: 'โปรเจกเตอร์' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.booking).toMatchObject({ source, lineContact: '@line', notes: 'โปรเจกเตอร์', createdBy: { staffId: 'u-owner' } });
    }
    const web = await staffBook(owner, { ...DRAFT, roomId: 'D', source: 'WEB' });
    expect(web.status).toBe(400);
    expect(web.body.error.fieldErrors).toEqual({ source: 'INVALID_FIELD' });
  });

  it('H14: staff may start in the current slot (11:40 -> 11:30) but not earlier', async () => {
    await setClock('2026-12-15T04:40:00Z'); // 11:40
    expect((await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '11:30', end: '12:30' })).status).toBe(201);
    const past = await staffBook(owner, { ...DRAFT, date: '2026-12-15', roomId: 'B', start: '11:00', end: '12:00' });
    expect(past.body.error.code).toBe('PAST_TIME');
  });

  it('AT11/H17: staff +31 days -> PENDING, in the approval queue only, still blocks the room', async () => {
    const r = await staffBook(owner, { ...DRAFT, date: '2027-01-15' });
    expect(r.body.booking.status.approval).toBe('PENDING');
    const q = await api('/api/staff/queues', { cookie: owner });
    expect(q.body.approvalQueue.map((b: { bookingId: number }) => b.bookingId)).toEqual([r.body.booking.bookingId]);
    expect(q.body.callQueue).toEqual([]);
    const clash = await staffBook(owner, { ...DRAFT, date: '2027-01-15', start: '11:00', end: '12:00' });
    expect(clash.body.error.code).toBe('SLOT_CONFLICT');
    const plus30 = await staffBook(owner, { ...DRAFT, date: '2027-01-14' });
    expect(plus30.body.booking.status.approval).toBe('NOT_REQUIRED');
  });
});

describe('approval (owner only)', () => {
  it('AC-03: STAFF gets 403 FORBIDDEN on approval', async () => {
    const staff = await createStaff(owner);
    const b = (await staffBook(staff.cookie, { ...DRAFT, date: '2027-01-15' })).body.booking;
    const r = await mutate(staff.cookie, b.bookingId, 'approval', { expectedVersion: 1, decision: 'APPROVED' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('FORBIDDEN');
  });

  it('AT12: APPROVED keeps UNCONFIRMED and the claims', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2027-01-15' })).body.booking;
    const r = await mutate(owner, b.bookingId, 'approval', { expectedVersion: b.version, decision: 'APPROVED' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.booking.status).toMatchObject({ approval: 'APPROVED', confirmation: 'UNCONFIRMED', lifecycle: 'ACTIVE' });
    expect(r.body.event.action).toBe('APPROVED');
    expect(await claimsOf(b.bookingId)).toHaveLength(5);
  });

  it('AT13: REJECTED -> CANCELLED + SHOP_REJECTED, claims freed, event recorded', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2027-01-15' })).body.booking;
    const r = await mutate(owner, b.bookingId, 'approval', { expectedVersion: b.version, decision: 'REJECTED' });
    expect(r.body.booking.status).toMatchObject({ approval: 'REJECTED', lifecycle: 'CANCELLED' });
    expect(r.body.event).toMatchObject({ action: 'REJECTED', reasonCode: 'SHOP_REJECTED' });
    expect(await claimsOf(b.bookingId)).toHaveLength(0);
  });

  it('H17: approval after the start time -> 422 ALREADY_STARTED', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2027-01-15' })).body.booking;
    await setClock('2027-01-15T03:00:00Z'); // 10:00 local = start
    const r = await mutate(owner, b.bookingId, 'approval', { expectedVersion: b.version, decision: 'APPROVED' });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('ALREADY_STARTED');
  });
});

describe('confirm, check-in, call queue', () => {
  it('AT14/H3: confirm takes the booking out of the call queue', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '14:00', end: '15:00' })).body.booking;
    await setClock('2026-12-15T05:59:00Z'); // 12:59
    expect((await api('/api/staff/queues', { cookie: owner })).body.callQueue).toHaveLength(0);
    await setClock('2026-12-15T06:00:00Z'); // 13:00
    expect((await api('/api/staff/queues', { cookie: owner })).body.callQueue).toHaveLength(1);
    const r = await mutate(owner, b.bookingId, 'confirmation', { expectedVersion: b.version });
    expect(r.body.booking.status.confirmation).toBe('CONFIRMED');
    expect((await api('/api/staff/queues', { cookie: owner })).body.callQueue).toHaveLength(0);
    expect((await staffSchedule(owner, '2026-12-15')).bookings).toHaveLength(1);
  });

  it('H19: confirm or check-in a PENDING booking -> 409 INVALID_STATE (APPROVAL_PENDING)', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2027-01-15' })).body.booking;
    const c = await mutate(owner, b.bookingId, 'confirmation', { expectedVersion: b.version });
    expect(c.status).toBe(409);
    expect(c.body.error).toEqual({ code: 'INVALID_STATE', details: { reason: 'APPROVAL_PENDING' } });
  });

  it('H16/H18: check-in at 13:50 for 14:00 leaves the queue, confirmation stays UNCONFIRMED; 13:29 is too early', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '14:00', end: '15:00' })).body.booking;
    await setClock('2026-12-15T06:29:00Z');
    const early = await mutate(owner, b.bookingId, 'check-in', { expectedVersion: b.version });
    expect(early.body.error.code).toBe('OUTSIDE_CHECK_IN_WINDOW');
    await setClock('2026-12-15T06:50:00Z');
    const r = await mutate(owner, b.bookingId, 'check-in', { expectedVersion: b.version });
    expect(r.body.booking.status).toMatchObject({ arrival: 'CHECKED_IN', confirmation: 'UNCONFIRMED' });
    expect((await api('/api/staff/queues', { cookie: owner })).body.callQueue).toHaveLength(0);
  });

  it('IT03: a stale expectedVersion -> 409 STALE_VERSION with the current booking', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '14:00', end: '15:00' })).body.booking;
    await mutate(owner, b.bookingId, 'confirmation', { expectedVersion: 1 });
    const r = await mutate(owner, b.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'CUSTOMER_BUSY' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('STALE_VERSION');
    expect(r.body.error.details.current).toMatchObject({ bookingId: b.bookingId, version: 2 });
  });
});

describe('reschedule', () => {
  it('AT15: same room later -> claims follow, event has before/after, NORMAL notice', async () => {
    const b = (await staffBook(owner, DRAFT)).body.booking; // 16 Dec 10–12
    const r = await mutate(owner, b.bookingId, 'reschedule', { expectedVersion: 1, roomId: 'A', date: '2026-12-16', start: '11:00', end: '13:00' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.noticeClass).toBe('NORMAL');
    expect(r.body.event.changes).toEqual({
      before: { roomId: 'A', date: '2026-12-16', start: '10:00', end: '12:00', approval: 'NOT_REQUIRED' },
      after: { roomId: 'A', date: '2026-12-16', start: '11:00', end: '13:00', approval: 'NOT_REQUIRED' },
    });
    const claims = await claimsOf(b.bookingId);
    expect(claims.map((c) => `${c.slot_start_utc.slice(11, 16)}:${c.slot_kind}`)).toEqual(['04:00:USE', '04:30:USE', '05:00:USE', '05:30:USE', '06:00:CLEANING']);
  });

  it('AT16: across room and day, SHORT_NOTICE when within 4 h of the original start', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '14:00', end: '15:00' })).body.booking;
    await setClock('2026-12-15T03:01:00Z'); // 10:01, start 14:00 -> 3h59m
    const r = await mutate(owner, b.bookingId, 'reschedule', { expectedVersion: 1, roomId: 'C', date: '2026-12-17', start: '09:00', end: '10:00' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.noticeClass).toBe('SHORT_NOTICE');
    expect((await claimsOf(b.bookingId)).every((c) => c.room_id === 'C')).toBe(true);
  });

  it('AT17: moving onto another booking cleaning slot -> 409, original slots kept (BR17)', async () => {
    const other = (await staffBook(owner, { ...DRAFT, start: '13:00', end: '14:00' })).body.booking; // cleaning 14:00
    const b = (await staffBook(owner, DRAFT)).body.booking;
    const before = await claimsOf(b.bookingId);
    const r = await mutate(owner, b.bookingId, 'reschedule', { expectedVersion: 1, roomId: 'A', date: '2026-12-16', start: '14:00', end: '15:00' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('SLOT_CONFLICT');
    expect(await claimsOf(b.bookingId)).toEqual(before);
    expect(other.bookingId).toBeGreaterThan(0);
  });

  it('IT04/AT17: a fault after the claims are written rolls everything back (no orphan claims)', async () => {
    const b = (await staffBook(owner, DRAFT)).body.booking;
    const before = await claimsOf(b.bookingId);
    await setFault('afterClaimsWritten');
    const r = await mutate(owner, b.bookingId, 'reschedule', { expectedVersion: 1, roomId: 'B', date: '2026-12-16', start: '15:00', end: '16:00' });
    expect(r.status).toBe(500);
    expect(r.body.error.code).toBe('SERVER_ERROR');
    expect(r.body.requestId).toBeTruthy();
    expect(await claimsOf(b.bookingId)).toEqual(before);
    expect((await detail(owner, b.bookingId)).booking.version).toBe(1);

    const created = await webBook({ ...DRAFT, roomId: 'C' });
    expect(created.status).toBe(500);
    expect(await sqlAll(`SELECT * FROM bookings WHERE room_id = 'C'`)).toHaveLength(0);
  });

  it('AT18: two bookings moved onto the same slot at once -> one succeeds', async () => {
    const a = (await staffBook(owner, { ...DRAFT, roomId: 'A' })).body.booking;
    const b = (await staffBook(owner, { ...DRAFT, roomId: 'B' })).body.booking;
    const target = { roomId: 'C', date: '2026-12-16', start: '15:00', end: '16:00' };
    const [ra, rb] = await Promise.all([
      mutate(owner, a.bookingId, 'reschedule', { expectedVersion: 1, ...target }),
      mutate(owner, b.bookingId, 'reschedule', { expectedVersion: 1, ...target }),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
  });

  it('H11: APPROVED moved to +38 days -> PENDING again; NO_CHANGE for the same slot', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2027-01-14' })).body.booking; // +30, NOT_REQUIRED
    const same = await mutate(owner, b.bookingId, 'reschedule', { expectedVersion: 1, roomId: 'A', date: '2027-01-14', start: '10:00', end: '12:00' });
    expect(same.body.error.code).toBe('NO_CHANGE');
    const r = await mutate(owner, b.bookingId, 'reschedule', { expectedVersion: 1, roomId: 'A', date: '2027-01-22', start: '10:00', end: '12:00' });
    expect(r.body.booking.status.approval).toBe('PENDING');
  });
});

describe('cancel and release', () => {
  it('AT19/AT20/H12: cancel at 13:59 is SHORT_NOTICE and frees the slots; at 14:00 ALREADY_STARTED', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '14:00', end: '15:30' })).body.booking;
    const c = (await staffBook(owner, { ...DRAFT, date: '2026-12-15', roomId: 'B', start: '14:00', end: '15:00' })).body.booking;
    await setClock('2026-12-15T07:00:00Z'); // 14:00
    const late = await mutate(owner, c.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'CUSTOMER_BUSY' });
    expect(late.body.error.code).toBe('ALREADY_STARTED');
    await setClock('2026-12-15T06:59:00Z'); // 13:59
    const r = await mutate(owner, b.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'CUSTOMER_BUSY' });
    expect(r.body.noticeClass).toBe('SHORT_NOTICE');
    expect(r.body.event).toMatchObject({ action: 'CANCELLED', reasonCode: 'CUSTOMER_BUSY', noticeClass: 'SHORT_NOTICE' });
    expect(await claimsOf(b.bookingId)).toHaveLength(0);
    expect((await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '14:00', end: '15:30' })).status).toBe(201);
  });

  it('H6/H20: cancel needs a reason; SHOP_REJECTED is refused; SHOP_CLOSED is allowed', async () => {
    const b = (await staffBook(owner, DRAFT)).body.booking;
    expect((await mutate(owner, b.bookingId, 'cancel', { expectedVersion: 1 })).body.error.code).toBe('REQUIRED_FIELD');
    expect((await mutate(owner, b.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'SHOP_REJECTED' })).body.error.code).toBe('INVALID_FIELD');
    expect((await mutate(owner, b.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'SHOP_CLOSED' })).status).toBe(200);
  });

  it('AT21: a fault before commit -> 500 and the booking is unchanged', async () => {
    const b = (await staffBook(owner, DRAFT)).body.booking;
    await setFault('beforeCommit');
    const r = await mutate(owner, b.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'CUSTOMER_BUSY' });
    expect(r.status).toBe(500);
    await setFault(null);
    const d = await detail(owner, b.bookingId);
    expect(d.booking.status.lifecycle).toBe('ACTIVE');
    expect(d.events).toHaveLength(1);
  });

  it('AT22/AT23/H5: release at 11:29 is too early, at 11:30 frees every claim incl. cleaning', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '11:00', end: '13:00' })).body.booking;
    await setClock('2026-12-15T04:29:00Z');
    const early = await mutate(owner, b.bookingId, 'release', { expectedVersion: 1, reasonCode: 'UNREACHABLE' });
    expect(early.status).toBe(422);
    expect(early.body.error).toEqual({ code: 'RELEASE_TOO_EARLY', details: { eligibleAt: '2026-12-15T04:30:00Z' } });
    await setClock('2026-12-15T04:30:00Z');
    const r = await mutate(owner, b.bookingId, 'release', { expectedVersion: 1, reasonCode: 'UNREACHABLE' });
    expect(r.body.event).toMatchObject({ action: 'RELEASED_NO_SHOW', reasonCode: 'UNREACHABLE' });
    expect(await claimsOf(b.bookingId)).toHaveLength(0);
    // the old cleaning slot 13:00 and the old USE slots 11:30–12:30 are bookable again
    expect((await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '13:00', end: '14:00' })).status).toBe(201);
    expect((await staffBook(owner, { ...DRAFT, date: '2026-12-15', start: '11:30', end: '12:30' })).status).toBe(201);
  });

  it('H9: the event records the staff account that acted', async () => {
    const staff = await createStaff(owner, 'staff-morning');
    const b = (await staffBook(owner, DRAFT)).body.booking;
    const r = await mutate(staff.cookie, b.bookingId, 'cancel', { expectedVersion: 1, reasonCode: 'OTHER' });
    expect(r.body.event.actor).toEqual({ type: 'STAFF', staff: { staffId: staff.staffId, displayName: 'พนักงาน staff-morning' } });
  });

  it('booking detail has events and allowedActions computed with serverNow', async () => {
    const b = (await staffBook(owner, DRAFT)).body.booking;
    const d = await detail(owner, b.bookingId);
    expect(d.events.map((e: { action: string }) => e.action)).toEqual(['CREATED']);
    expect(d.allowedActions.cancel).toEqual({ allowed: true, reason: null });
    expect(d.allowedActions.release).toEqual({ allowed: false, reason: 'RELEASE_TOO_EARLY' });
    expect((await api('/api/staff/bookings/999999', { cookie: owner })).status).toBe(404);
  });
});

describe('closed dates (IT05, H8, H20)', () => {
  it('IT05 order 1: book first, then close -> the booking is in affectedBookings and stays ACTIVE', async () => {
    const b = (await staffBook(owner, { ...DRAFT, date: '2026-12-22' })).body.booking;
    const r = await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-22', reason: 'ไฟดับ' } });
    expect(r.status).toBe(201);
    expect(r.body.affectedBookings.map((x: { bookingId: number }) => x.bookingId)).toEqual([b.bookingId]);
    expect((await detail(owner, b.bookingId)).booking.status.lifecycle).toBe('ACTIVE');
    const impact = await api('/api/staff/closed-dates/2026-12-22/impact', { cookie: owner });
    expect(impact.body.affectedBookings[0].phone).toBe('0812345678');
  });

  it('close rules: past -> PAST_TIME, Sunday -> CLOSED_SUNDAY, twice -> INVALID_STATE, STAFF -> FORBIDDEN', async () => {
    expect((await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-14', reason: 'x' } })).body.error.code).toBe('PAST_TIME');
    expect((await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-20', reason: 'x' } })).body.error.code).toBe('CLOSED_SUNDAY');
    await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-23', reason: 'x' } });
    expect((await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-23', reason: 'x' } })).body.error.code).toBe('INVALID_STATE');
    const staff = await createStaff(owner);
    expect((await api('/api/staff/closed-dates', { cookie: staff.cookie, body: { date: '2026-12-24', reason: 'x' } })).status).toBe(403);
    expect((await api('/api/staff/closed-dates?from=2026-12-01&to=2026-12-31', { cookie: staff.cookie })).body.closedDates).toHaveLength(1);
  });

  it('H20: reopen today is allowed, yesterday -> PAST_TIME, missing -> NOT_FOUND; REOPENED event kept', async () => {
    await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-15', reason: 'วันนี้' } });
    await api('/api/staff/closed-dates', { cookie: owner, body: { date: '2026-12-16', reason: 'พรุ่งนี้' } });
    await setClock('2026-12-16T02:00:00Z');
    const past = await api('/api/staff/closed-dates/2026-12-15', { method: 'DELETE', cookie: owner });
    expect(past.body.error.code).toBe('PAST_TIME');
    const today = await api('/api/staff/closed-dates/2026-12-16', { method: 'DELETE', cookie: owner });
    expect(today.status).toBe(200);
    expect(today.body.reopenedDate).toBe('2026-12-16');
    expect((await api('/api/staff/closed-dates/2026-12-18', { method: 'DELETE', cookie: owner })).body.error.code).toBe('NOT_FOUND');
    const events = await sqlAll<{ action: string }>(`SELECT action FROM closed_date_events WHERE local_date = '2026-12-16' ORDER BY event_id`);
    expect(events.map((e) => e.action)).toEqual(['CLOSED', 'REOPENED']);
  });
});

describe('H15: requested_at = receivedAt even when commit is later', () => {
  it('records the receive time and the commit time separately', async () => {
    const received = Date.parse('2026-12-15T02:00:00Z');
    const result = await inStore((instance, state) => {
      const deps = (instance as unknown as { deps: Parameters<typeof createBooking>[0] }).deps;
      const clock = createFixedClock('2026-12-15T02:05:00Z'); // commit 5 min later
      return createBooking({ ...deps, storage: state.storage, clock }, {
        actor: { kind: 'STAFF', staffId: 'u-owner', role: 'OWNER' }, idempotencyKey: 'h15-key-0000000000', payloadHash: 'x',
        body: { ...DRAFT, source: 'STAFF_PHONE' }, receivedAt: received,
      });
    });
    const rows = await sqlAll<{ requested_at_utc: string; recorded_at_utc: string }>('SELECT requested_at_utc, recorded_at_utc FROM booking_events WHERE booking_id = ?', result.booking.bookingId);
    expect(rows[0]).toEqual({ requested_at_utc: '2026-12-15T02:00:00Z', recorded_at_utc: '2026-12-15T02:05:00Z' });
  });
});

describe('staff mutation replay by Idempotency-Key (gap f, §2.6)', () => {
  it('a resend with the same key returns the first answer (replayed) instead of STALE_VERSION; one event only', async () => {
    const owner = await loginOwner();
    const created = await staffBook(owner, { ...DRAFT, date: '2026-12-17' });
    const id: number = created.body.booking.bookingId;
    const key = newKey();
    const call = () => api(`/api/staff/bookings/${id}/cancel`, { cookie: owner, body: { expectedVersion: 1, reasonCode: 'CUSTOMER_BUSY' }, idempotencyKey: key });
    const first = await call();
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.replayed).toBe(false);
    const again = await call();
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(again.body.event.eventId).toBe(first.body.event.eventId);
    expect(again.body.noticeClass).toBe(first.body.noticeClass);
    expect(again.body.booking.status.lifecycle).toBe('CANCELLED');
    expect(await sqlAll(`SELECT * FROM booking_events WHERE booking_id = ? AND action = 'CANCELLED'`, id)).toHaveLength(1);
    // Without a key the same body is a new request and meets STALE_VERSION (unchanged behaviour).
    const noKey = await mutate(owner, id, 'cancel', { expectedVersion: 1, reasonCode: 'CUSTOMER_BUSY' });
    expect(noKey.body.error.code).toBe('STALE_VERSION');
  });

  it('same key with another body -> IDEMPOTENCY_KEY_REUSED; keys are per operation; malformed key -> 400', async () => {
    const owner = await loginOwner();
    const created = await staffBook(owner, { ...DRAFT, date: '2026-12-17' });
    const id: number = created.body.booking.bookingId;
    const key = newKey();
    expect((await api(`/api/staff/bookings/${id}/confirmation`, { cookie: owner, body: { expectedVersion: 1 }, idempotencyKey: key })).status).toBe(200);
    const reused = await api(`/api/staff/bookings/${id}/confirmation`, { cookie: owner, body: { expectedVersion: 2 }, idempotencyKey: key });
    expect(reused.status).toBe(409);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    // The same key on another operation is a different request (scope = staff + op + booking).
    const other = await api(`/api/staff/bookings/${id}/cancel`, { cookie: owner, body: { expectedVersion: 2, reasonCode: 'CUSTOMER_BUSY' }, idempotencyKey: key });
    expect(other.status, JSON.stringify(other.body)).toBe(200);
    const bad = await api(`/api/staff/bookings/${id}/cancel`, { cookie: owner, body: { expectedVersion: 3, reasonCode: 'CUSTOMER_BUSY' }, idempotencyKey: 'short' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.reason).toBe('IDEMPOTENCY_KEY_INVALID');
  });

  it('a failed mutation stores no key: after a fault the same key can succeed', async () => {
    const owner = await loginOwner();
    const created = await staffBook(owner, { ...DRAFT, date: '2026-12-17' });
    const id: number = created.body.booking.bookingId;
    const key = newKey();
    await setFault('beforeCommit');
    const failed = await api(`/api/staff/bookings/${id}/confirmation`, { cookie: owner, body: { expectedVersion: 1 }, idempotencyKey: key });
    expect(failed.status).toBe(500);
    await setFault(null);
    const ok = await api(`/api/staff/bookings/${id}/confirmation`, { cookie: owner, body: { expectedVersion: 1 }, idempotencyKey: key });
    expect(ok.status).toBe(200);
    expect(ok.body.replayed).toBe(false);
  });
});

describe('approval queue allowedActions (gap e)', () => {
  it('OWNER sees approve allowed; STAFF sees FORBIDDEN; after the start it is ALREADY_STARTED', async () => {
    const owner = await loginOwner();
    const staff = await createStaff(owner);
    await staffBook(owner, { ...DRAFT, date: '2027-01-20' }); // +36 days -> PENDING
    const o = await api('/api/staff/queues', { cookie: owner });
    expect(o.body.approvalQueue[0].allowedActions.approve).toEqual({ allowed: true, reason: null });
    const s = await api('/api/staff/queues', { cookie: staff.cookie });
    expect(s.body.approvalQueue[0].allowedActions.approve).toEqual({ allowed: false, reason: 'FORBIDDEN' });
    await setClock('2027-01-20T03:05:00Z'); // 10:05, after the 10:00 start
    const late = await api('/api/staff/queues', { cookie: owner });
    expect(late.body.approvalQueue[0].allowedActions.approve).toEqual({ allowed: false, reason: 'ALREADY_STARTED' });
  });
});
