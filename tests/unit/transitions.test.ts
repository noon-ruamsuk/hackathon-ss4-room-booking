import { describe, expect, it } from 'vitest';
import {
  allowedActions, approvalAfterReschedule, checkApproval, checkApprovalPermission, checkCancel, checkCheckIn,
  checkConfirm, checkRelease, claimsReleasedOnNoShow, classifyNotice, planReschedule,
} from '../../src/domain/transitions.ts';
import { localTimeOf, toIso } from '../../src/domain/time.ts';
import type { Actor } from '../../src/domain/types.ts';
import { at, claimsOf, claimsSource, cfg, makeBooking, ROOMS, TODAY } from './helpers.ts';

const codeOf = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error?.code);
const OWNER: Actor = { kind: 'STAFF', staffId: 'u-owner', role: 'OWNER' };
const STAFF: Actor = { kind: 'STAFF', staffId: 'u-1', role: 'STAFF' };

describe('classifyNotice (BR13, BR15, BR16, AT16, AT19/20)', () => {
  const start = at(TODAY, '14:00');
  it('>= 4 h before the original start is NORMAL; later is SHORT_NOTICE', () => {
    expect(classifyNotice(start, at(TODAY, '10:00'))).toBe('NORMAL');
    expect(classifyNotice(start, at(TODAY, '10:00') + 1000)).toBe('SHORT_NOTICE');
    expect(classifyNotice(start, at(TODAY, '10:01'))).toBe('SHORT_NOTICE');
    expect(classifyNotice(start, at(TODAY, '09:00'))).toBe('NORMAL');
  });
});

describe('checkCancel (H6, H12, H20)', () => {
  const b = makeBooking({ start: '14:00', end: '15:00' });
  it('before start succeeds with a notice class', () => {
    expect(checkCancel(b, at(TODAY, '13:59'), 'CUSTOMER_BUSY')).toEqual({ ok: true, value: { noticeClass: 'SHORT_NOTICE', reason: 'CUSTOMER_BUSY' } });
    expect(checkCancel(b, at(TODAY, '10:00'), 'CUSTOMER_CHANGED_PLAN')).toMatchObject({ ok: true, value: { noticeClass: 'NORMAL' } });
  });
  it('at or after start -> ALREADY_STARTED', () => {
    expect(codeOf(checkCancel(b, at(TODAY, '14:00'), 'OTHER'))).toBe('ALREADY_STARTED');
  });
  it('not ACTIVE -> INVALID_STATE (checked first)', () => {
    expect(codeOf(checkCancel(makeBooking({ status: { lifecycle: 'CANCELLED' } }), at(TODAY, '15:00'), undefined))).toBe('INVALID_STATE');
  });
  it('reason: missing -> REQUIRED_FIELD, unknown or SHOP_REJECTED -> INVALID_FIELD, SHOP_CLOSED ok', () => {
    const now = at(TODAY, '09:00');
    const missing = checkCancel(b, now, undefined);
    expect(!missing.ok && missing.error).toEqual({ code: 'REQUIRED_FIELD', fieldErrors: { reasonCode: 'REQUIRED_FIELD' } });
    expect(codeOf(checkCancel(b, now, 'NOPE'))).toBe('INVALID_FIELD');
    expect(codeOf(checkCancel(b, now, 'SHOP_REJECTED'))).toBe('INVALID_FIELD');
    expect(codeOf(checkCancel(b, now, 'SHOP_CLOSED'))).toBe('OK');
  });
});

describe('approvalAfterReschedule (H11, H17)', () => {
  it.each([
    ['PENDING', 5, 'PENDING'],
    ['PENDING', 40, 'PENDING'],
    ['APPROVED', 38, 'PENDING'],
    ['APPROVED', 30, 'APPROVED'],
    ['NOT_REQUIRED', 31, 'PENDING'],
    ['NOT_REQUIRED', 30, 'NOT_REQUIRED'],
  ] as const)('%s moved to +%i days -> %s', (cur, days, expected) => {
    expect(approvalAfterReschedule(cur, days)).toBe(expected);
  });
});

describe('planReschedule (BR15–BR17, H11, H12, H17)', () => {
  const ctx = (now: number, others = [] as ReturnType<typeof makeBooking>[]) => ({
    now, rooms: ROOMS, isClosedDate: (d: string) => d === '2026-12-22', conflicts: claimsSource(others), cfg,
  });
  const b = makeBooking({ date: '2026-12-21', start: '10:00', end: '11:00', roomId: 'A', bookingId: 50, status: { confirmation: 'CONFIRMED' } });

  it('moves room and day; NORMAL notice; confirmation kept (AT15, H17)', () => {
    const r = planReschedule(b, { roomId: 'B', date: '2026-12-23', start: '13:00', end: '14:30' }, ctx(at(TODAY, '09:00')));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.next.roomId).toBe('B');
      expect(r.value.next.slots.map((s) => localTimeOf(s.slotStart))).toEqual(['13:00', '13:30', '14:00', '14:30']);
      expect(r.value.noticeClass).toBe('NORMAL');
      expect(r.value.confirmation).toBe('CONFIRMED');
      expect(r.value.approval).toBe('NOT_REQUIRED');
    }
  });

  it('short notice is measured from the ORIGINAL start (AT16)', () => {
    const today = makeBooking({ date: TODAY, start: '14:00', end: '15:00' });
    const r = planReschedule(today, { roomId: 'A', date: '2026-12-16', start: '14:00', end: '15:00' }, ctx(at(TODAY, '10:01')));
    expect(r.ok && r.value.noticeClass).toBe('SHORT_NOTICE');
  });

  it('own claims are ignored; overlapping self is fine', () => {
    const r = planReschedule(b, { roomId: 'A', date: '2026-12-21', start: '10:30', end: '11:30' }, ctx(at(TODAY, '09:00'), [b]));
    expect(r.ok).toBe(true);
  });

  it('conflict with another booking incl. cleaning (AT17)', () => {
    const other = makeBooking({ date: '2026-12-21', start: '12:00', end: '13:00', roomId: 'A' });
    expect(codeOf(planReschedule(b, { roomId: 'A', date: '2026-12-21', start: '11:00', end: '12:00' }, ctx(at(TODAY, '09:00'), [b, other])))).toBe('SLOT_CONFLICT');
  });

  it('closed target date (V-CL3, V-CL4) and NO_CHANGE', () => {
    expect(codeOf(planReschedule(b, { roomId: 'A', date: '2026-12-22', start: '13:00', end: '14:00' }, ctx(at(TODAY, '09:00'))))).toBe('CLOSED_DATE');
    expect(codeOf(planReschedule(b, { roomId: 'A', date: '2026-12-21', start: '10:00', end: '11:00' }, ctx(at(TODAY, '09:00'))))).toBe('NO_CHANGE');
  });

  it('state guards: started -> ALREADY_STARTED; checked-in or cancelled -> INVALID_STATE (H12)', () => {
    const t = makeBooking({ date: TODAY, start: '14:00', end: '15:00' });
    const req = { roomId: 'A', date: '2026-12-16', start: '10:00', end: '11:00' };
    expect(codeOf(planReschedule(t, req, ctx(at(TODAY, '14:00'))))).toBe('ALREADY_STARTED');
    expect(codeOf(planReschedule(makeBooking({ date: TODAY, status: { arrival: 'CHECKED_IN' } }), req, ctx(at(TODAY, '09:00'))))).toBe('INVALID_STATE');
    expect(codeOf(planReschedule(makeBooking({ date: TODAY, status: { lifecycle: 'CANCELLED' } }), req, ctx(at(TODAY, '09:00'))))).toBe('INVALID_STATE');
  });

  it('uses the STAFF channel: no lead time, 365-day window, PENDING beyond 30 days (H11)', () => {
    const today = makeBooking({ date: TODAY, start: '16:00', end: '17:00', status: { approval: 'APPROVED' } });
    expect(codeOf(planReschedule(today, { roomId: 'A', date: TODAY, start: '13:30', end: '14:30' }, ctx(at(TODAY, '13:10'))))).toBe('OK');
    const far = planReschedule(today, { roomId: 'A', date: '2027-01-22', start: '10:00', end: '11:00' }, ctx(at(TODAY, '09:00')));
    expect(far.ok && far.value.approval).toBe('PENDING');
    const near = planReschedule(today, { roomId: 'A', date: '2027-01-14', start: '10:00', end: '11:00' }, ctx(at(TODAY, '09:00')));
    expect(near.ok && near.value.approval).toBe('APPROVED');
  });

  it('bad fields -> field errors', () => {
    const r = planReschedule(b, { roomId: 'Z', date: '2026-13-01', start: '10:00', end: '11:00' }, ctx(at(TODAY, '09:00')));
    expect(!r.ok && r.error.fieldErrors).toEqual({ roomId: 'INVALID_FIELD', date: 'INVALID_FIELD' });
  });
});

describe('checkApproval (BR09, FR11, H17, AT12, AT13)', () => {
  const p = makeBooking({ date: '2027-01-20', start: '10:00', end: '11:00', status: { approval: 'PENDING' } });
  it('PENDING before start may be decided', () => {
    expect(checkApproval(p, at(TODAY, '09:00'), 'APPROVED')).toEqual({ ok: true, value: { decision: 'APPROVED' } });
    expect(checkApproval(p, at(TODAY, '09:00'), 'REJECTED')).toEqual({ ok: true, value: { decision: 'REJECTED' } });
  });
  it('after start -> ALREADY_STARTED; not PENDING -> INVALID_STATE; bad decision -> field error', () => {
    expect(codeOf(checkApproval(p, at('2027-01-20', '10:00'), 'APPROVED'))).toBe('ALREADY_STARTED');
    expect(codeOf(checkApproval(makeBooking(), at(TODAY, '09:00'), 'APPROVED'))).toBe('INVALID_STATE');
    expect(codeOf(checkApproval(p, at(TODAY, '09:00'), 'MAYBE'))).toBe('INVALID_FIELD');
    expect(codeOf(checkApproval(p, at(TODAY, '09:00'), null))).toBe('REQUIRED_FIELD');
  });
  it('only the owner may approve (H9)', () => {
    expect(checkApprovalPermission(OWNER).ok).toBe(true);
    expect(codeOf(checkApprovalPermission(STAFF))).toBe('FORBIDDEN');
    expect(codeOf(checkApprovalPermission({ kind: 'CUSTOMER_WEB' }))).toBe('FORBIDDEN');
  });
});

describe('checkConfirm (FR09, H19)', () => {
  const b = makeBooking({ start: '14:00', end: '15:00' });
  it('UNCONFIRMED until the booking is overdue (start + 30 min, not arrived)', () => {
    expect(codeOf(checkConfirm(b, at(TODAY, '14:29')))).toBe('OK');
    const r = checkConfirm(b, at(TODAY, '14:30'));
    expect(!r.ok && r.error).toEqual({ code: 'INVALID_STATE', details: { reason: 'NO_SHOW_OVERDUE' } });
  });
  it('checked in: confirm still allowed until the end', () => {
    const inRoom = makeBooking({ start: '14:00', end: '15:00', status: { arrival: 'CHECKED_IN' } });
    expect(codeOf(checkConfirm(inRoom, at(TODAY, '14:59')))).toBe('OK');
    expect(codeOf(checkConfirm(inRoom, at(TODAY, '15:00')))).toBe('INVALID_STATE');
  });
  it('already confirmed or not active -> INVALID_STATE', () => {
    expect(codeOf(checkConfirm(makeBooking({ status: { confirmation: 'CONFIRMED' } }), at(TODAY, '09:00')))).toBe('INVALID_STATE');
    expect(codeOf(checkConfirm(makeBooking({ status: { lifecycle: 'RELEASED_NO_SHOW' } }), at(TODAY, '09:00')))).toBe('INVALID_STATE');
  });
  it('PENDING -> INVALID_STATE with reason APPROVAL_PENDING', () => {
    const r = checkConfirm(makeBooking({ status: { approval: 'PENDING' } }), at(TODAY, '09:00'));
    expect(!r.ok && r.error).toEqual({ code: 'INVALID_STATE', details: { reason: 'APPROVAL_PENDING' } });
  });
});

describe('checkCheckIn (H4, H16, H18, V-CI1–4)', () => {
  const b = makeBooking({ start: '14:00', end: '15:00' });
  it('window is [start - 30, end)', () => {
    expect(codeOf(checkCheckIn(b, at(TODAY, '13:30')))).toBe('OK');
    expect(codeOf(checkCheckIn(b, at(TODAY, '13:50')))).toBe('OK');
    expect(codeOf(checkCheckIn(b, at(TODAY, '14:59')))).toBe('OK');
    const early = checkCheckIn(b, at(TODAY, '13:29'));
    expect(!early.ok && early.error).toEqual({
      code: 'OUTSIDE_CHECK_IN_WINDOW', details: { opensAt: toIso(at(TODAY, '13:30')), closesAt: toIso(at(TODAY, '15:00')) },
    });
    expect(codeOf(checkCheckIn(b, at(TODAY, '15:00')))).toBe('OUTSIDE_CHECK_IN_WINDOW');
  });
  it('cancelled/released/checked-in -> INVALID_STATE; PENDING -> APPROVAL_PENDING', () => {
    expect(codeOf(checkCheckIn(makeBooking({ status: { lifecycle: 'CANCELLED' } }), at(TODAY, '14:00')))).toBe('INVALID_STATE');
    expect(codeOf(checkCheckIn(makeBooking({ status: { lifecycle: 'RELEASED_NO_SHOW' } }), at(TODAY, '14:00')))).toBe('INVALID_STATE');
    expect(codeOf(checkCheckIn(makeBooking({ status: { arrival: 'CHECKED_IN' } }), at(TODAY, '14:00')))).toBe('INVALID_STATE');
    const p = checkCheckIn(makeBooking({ status: { approval: 'PENDING' } }), at(TODAY, '14:00'));
    expect(!p.ok && p.error.details).toEqual({ reason: 'APPROVAL_PENDING' });
  });
});

describe('checkRelease (BR18, H4, AT22)', () => {
  const b = makeBooking({ start: '11:00', end: '13:00', status: { confirmation: 'CONFIRMED' } });
  it('11:29 too early, 11:30 allowed, regardless of confirmation', () => {
    const early = checkRelease(b, at(TODAY, '11:29'));
    expect(!early.ok && early.error).toEqual({ code: 'RELEASE_TOO_EARLY', details: { eligibleAt: toIso(at(TODAY, '11:30')) } });
    expect(checkRelease(b, at(TODAY, '11:30'), 'UNREACHABLE')).toEqual({ ok: true, value: { reason: 'UNREACHABLE' } });
  });
  it('checked in -> INVALID_STATE (H4); bad reason -> field error', () => {
    expect(codeOf(checkRelease(makeBooking({ start: '11:00', end: '13:00', status: { arrival: 'CHECKED_IN' } }), at(TODAY, '11:30')))).toBe('INVALID_STATE');
    expect(codeOf(checkRelease(b, at(TODAY, '11:30'), 'CUSTOMER_BUSY'))).toBe('INVALID_FIELD');
    expect(codeOf(checkRelease(b, at(TODAY, '11:30'), ''))).toBe('REQUIRED_FIELD');
  });
  it('a PENDING booking can still be released after start (H17)', () => {
    expect(codeOf(checkRelease(makeBooking({ start: '11:00', end: '13:00', status: { approval: 'PENDING' } }), at(TODAY, '11:30')))).toBe('OK');
  });
});

describe('claimsReleasedOnNoShow (H5, AT23)', () => {
  it('frees USE and CLEANING claims', () => {
    const claims = claimsOf(makeBooking({ start: '11:00', end: '13:00' }));
    expect(claimsReleasedOnNoShow(claims)).toEqual(claims);
    expect(claimsReleasedOnNoShow(claims, { ...cfg, noShowReleasesCleaning: false } as unknown as typeof cfg).every((c) => c.kind === 'USE')).toBe(true);
  });
});

describe('allowedActions (§2.6)', () => {
  it('uses the same guards and serverNow', () => {
    const b = makeBooking({ start: '14:00', end: '15:00' });
    expect(allowedActions(b, at(TODAY, '13:40'), STAFF)).toEqual({
      cancel: { allowed: true, reason: null },
      reschedule: { allowed: true, reason: null },
      confirm: { allowed: true, reason: null },
      checkIn: { allowed: true, reason: null },
      release: { allowed: false, reason: 'RELEASE_TOO_EARLY' },
      approve: { allowed: false, reason: 'FORBIDDEN' },
    });
    const after = allowedActions(b, at(TODAY, '14:30'), OWNER);
    expect(after.cancel.reason).toBe('ALREADY_STARTED');
    expect(after.release.allowed).toBe(true);
    expect(after.confirm).toEqual({ allowed: false, reason: 'INVALID_STATE' }); // overdue: release instead
    expect(after.approve.reason).toBe('INVALID_STATE');
    const pending = makeBooking({ date: '2027-01-20', start: '10:00', end: '11:00', status: { approval: 'PENDING' } });
    expect(allowedActions(pending, at(TODAY, '09:00'), OWNER).approve).toEqual({ allowed: true, reason: null });
    expect(allowedActions(pending, at(TODAY, '09:00'), STAFF).approve).toEqual({ allowed: false, reason: 'FORBIDDEN' });
  });
});
