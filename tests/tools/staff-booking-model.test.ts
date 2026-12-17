// Staff booking copy helpers (src/pages/staff/booking/model.ts): notice lead time, closed-booking sentence,
// and disabled-action reasons that name the date when the booking is not today.
import { describe, expect, it } from 'vitest';
import type { StaffBookingView } from '../../src/contracts/api-types.ts';
import { actionReasonText, closedText, leadText } from '../../src/pages/staff/booking/model.ts';

const booking = (date: string) => ({
  date, start: '10:00', end: '11:00',
  status: { lifecycle: 'ACTIVE', arrival: 'NOT_ARRIVED', confirmation: 'UNCONFIRMED', approval: 'NOT_REQUIRED' },
}) as unknown as StaffBookingView;

describe('leadText', () => {
  it('uses days from 24 hours up, hours and minutes below', () => {
    expect(leadText(45)).toBe('45 นาที');
    expect(leadText(60)).toBe('1 ชม.');
    expect(leadText(185)).toBe('3 ชม. 5 นาที');
    expect(leadText(669 * 60)).toBe('27 วัน 21 ชม.');
    expect(leadText(2 * 1440)).toBe('2 วัน');
  });
});

describe('closedText', () => {
  it('never doubles "แล้ว"', () => {
    expect(closedText('CANCELLED')).toBe('การจองนี้ยกเลิกแล้ว');
    expect(closedText('REJECTED')).toBe('การจองนี้ไม่ได้รับอนุมัติ');
    expect(closedText('RELEASED_NO_SHOW')).toBe('การจองนี้ปล่อยห้องแล้ว (ลูกค้าไม่มาตามนัด)');
  });
});

describe('actionReasonText', () => {
  const now = '2026-12-17T03:00:00Z'; // 17 Dec 10:00 Bangkok
  it('adds the date when the booking is on another day', () => {
    const t = actionReasonText('checkIn', { allowed: false, reason: 'OUTSIDE_CHECK_IN_WINDOW' }, booking('2027-01-14'), now);
    expect(t).toBe('เช็กอินได้ตั้งแต่ 14 ม.ค. 2570 09:30 น. จนถึงเวลาจบการจอง');
    expect(actionReasonText('release', { allowed: false, reason: 'RELEASE_TOO_EARLY' }, booking('2027-01-14'), now)).toContain('14 ม.ค. 2570');
  });
  it('keeps the time only for today', () => {
    const t = actionReasonText('checkIn', { allowed: false, reason: 'OUTSIDE_CHECK_IN_WINDOW' }, booking('2026-12-17'), now);
    expect(t).toBe('เช็กอินได้ตั้งแต่ 09:30 น. จนถึงเวลาจบการจอง');
  });
});
