import { describe, expect, it } from 'vitest';
import {
  businessMinutesBetween, closedDatePredicate, isApprovalOverdue, isInApprovalQueue, isInCallQueue, isReleasable,
} from '../../src/domain/queues.ts';
import { at, makeBooking, TODAY } from './helpers.ts';

const noClosed = () => false;

describe('isInCallQueue (FR08, H3, H16, H19, AT14)', () => {
  const b = makeBooking({ start: '14:00', end: '15:00' });
  it('enters at start - 60 min and stays until handled (H3)', () => {
    expect(isInCallQueue(b, at(TODAY, '12:59'))).toBe(false);
    expect(isInCallQueue(b, at(TODAY, '13:00'))).toBe(true);
    expect(isInCallQueue(b, at(TODAY, '14:45'))).toBe(true);
  });
  it('leaves when confirmed or checked in; confirmation untouched by check-in (H16)', () => {
    expect(isInCallQueue(makeBooking({ start: '14:00', end: '15:00', status: { confirmation: 'CONFIRMED' } }), at(TODAY, '13:30'))).toBe(false);
    expect(isInCallQueue(makeBooking({ start: '14:00', end: '15:00', status: { arrival: 'CHECKED_IN' } }), at(TODAY, '13:50'))).toBe(false);
  });
  it('PENDING never; APPROVED yes; cancelled no (H19)', () => {
    expect(isInCallQueue(makeBooking({ start: '14:00', end: '15:00', status: { approval: 'PENDING' } }), at(TODAY, '13:30'))).toBe(false);
    expect(isInCallQueue(makeBooking({ start: '14:00', end: '15:00', status: { approval: 'APPROVED' } }), at(TODAY, '13:30'))).toBe(true);
    expect(isInCallQueue(makeBooking({ start: '14:00', end: '15:00', status: { lifecycle: 'CANCELLED' } }), at(TODAY, '13:30'))).toBe(false);
  });
  it('future dates are never in the queue; earlier dates stay (localDate <= today)', () => {
    expect(isInCallQueue(makeBooking({ date: '2026-12-16', start: '08:00', end: '09:00' }), at(TODAY, '19:30'))).toBe(false);
    expect(isInCallQueue(makeBooking({ date: '2026-12-14', start: '14:00', end: '15:00' }), at(TODAY, '09:00'))).toBe(true);
  });
  it('releasable flag follows checkRelease', () => {
    expect(isReleasable(b, at(TODAY, '14:29'))).toBe(false);
    expect(isReleasable(b, at(TODAY, '14:30'))).toBe(true);
  });
});

describe('isInApprovalQueue (FR11, AT11)', () => {
  it('ACTIVE + PENDING only, any date', () => {
    expect(isInApprovalQueue(makeBooking({ date: '2027-06-01', status: { approval: 'PENDING' } }))).toBe(true);
    expect(isInApprovalQueue(makeBooking({ status: { approval: 'APPROVED' } }))).toBe(false);
    expect(isInApprovalQueue(makeBooking({ status: { approval: 'REJECTED', lifecycle: 'CANCELLED' } }))).toBe(false);
  });
});

describe('businessMinutesBetween (H21)', () => {
  it('Saturday 19:00 -> Monday 09:30 = 60 + 90 (Sunday skipped)', () => {
    expect(businessMinutesBetween(at('2026-12-19', '19:00'), at('2026-12-21', '09:30'), noClosed)).toBe(150);
  });
  it('ignores time before 08:00 and after 20:00', () => {
    expect(businessMinutesBetween(at(TODAY, '06:00'), at(TODAY, '08:30'), noClosed)).toBe(30);
    expect(businessMinutesBetween(at(TODAY, '19:30'), at('2026-12-16', '07:59'), noClosed)).toBe(30);
    expect(businessMinutesBetween(at(TODAY, '20:00'), at(TODAY, '23:00'), noClosed)).toBe(0);
  });
  it('skips special closed dates', () => {
    expect(businessMinutesBetween(at('2026-12-21', '19:00'), at('2026-12-23', '09:00'), closedDatePredicate(['2026-12-22']))).toBe(120);
  });
  it('is 0 for an empty or reversed range', () => {
    expect(businessMinutesBetween(at(TODAY, '10:00'), at(TODAY, '10:00'), noClosed)).toBe(0);
    expect(businessMinutesBetween(at(TODAY, '11:00'), at(TODAY, '10:00'), noClosed)).toBe(0);
  });
});

describe('isApprovalOverdue (H7, H21: >= 120 business minutes)', () => {
  const p = makeBooking({ date: '2027-01-20', status: { approval: 'PENDING' }, createdAt: at('2026-12-19', '19:00') });
  it('Monday 08:59 not yet; 09:00 overdue', () => {
    expect(isApprovalOverdue(p, at('2026-12-21', '08:59'), noClosed)).toBe(false);
    expect(isApprovalOverdue(p, at('2026-12-21', '09:00'), noClosed)).toBe(true);
  });
  it('a closed Monday pushes it to Tuesday', () => {
    const closed = closedDatePredicate(['2026-12-21']);
    expect(isApprovalOverdue(p, at('2026-12-21', '19:00'), closed)).toBe(false);
    expect(isApprovalOverdue(p, at('2026-12-22', '09:00'), closed)).toBe(true);
  });
  it('only PENDING bookings can be overdue', () => {
    expect(isApprovalOverdue({ ...p, status: { ...p.status, approval: 'APPROVED' } }, at('2026-12-22', '09:00'), noClosed)).toBe(false);
  });
});
