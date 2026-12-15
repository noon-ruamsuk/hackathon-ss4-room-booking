import { describe, expect, it } from 'vitest';
import {
  approvalForNewBooking, matchesPhoneLast4, normalizeDraft, normalizePhone, publicRefFromRandom,
  validateBookingRequest, validateLookupRequest, validateSlotRequest,
} from '../../src/domain/booking-rules.ts';
import { localTimeOf, toIso } from '../../src/domain/time.ts';
import { at, claimsSource, draft, makeBooking, ROOMS, TODAY, vctx } from './helpers.ts';

const code = (r: ReturnType<typeof validateBookingRequest>) => (r.ok ? 'OK' : r.error.code);

describe('normalizeDraft: fields (FR05, AT02, AT03)', () => {
  it.each(['roomId', 'date', 'start', 'end', 'customerName', 'phone', 'partySize'])('missing %s -> REQUIRED_FIELD', (field) => {
    const r = normalizeDraft(draft({ [field]: '' }), { rooms: ROOMS });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('REQUIRED_FIELD');
      expect(r.error.fieldErrors).toEqual({ [field]: 'REQUIRED_FIELD' });
    }
  });

  it('collects every failing field; code = first field in form order', () => {
    const r = normalizeDraft(draft({ phone: '', partySize: 0, customerName: '   ' }), { rooms: ROOMS });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('REQUIRED_FIELD');
      expect(r.error.fieldErrors).toEqual({ customerName: 'REQUIRED_FIELD', phone: 'REQUIRED_FIELD', partySize: 'INVALID_PARTY_SIZE' });
    }
    const r2 = normalizeDraft(draft({ phone: 'abc', partySize: 0 }), { rooms: ROOMS });
    expect(!r2.ok && r2.error.code).toBe('INVALID_PHONE');
  });

  it('trims the name; whitespace-only is REQUIRED_FIELD (V-IN1)', () => {
    const r = normalizeDraft(draft({ customerName: '  สมชาย  ' }), { rooms: ROOMS });
    expect(r.ok && r.value.customerName).toBe('สมชาย');
  });

  it('phone: strips spaces and dashes, needs 0 + 8–9 digits (V-IN2, V-IN3)', () => {
    expect(normalizePhone('08-1234-5678')).toBe('0812345678');
    expect(normalizePhone('02 123 4567')).toBe('021234567');
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('812345678')).toBeNull();
    expect(normalizePhone('08123456789')).toBeNull();
    expect(normalizePhone('02123456')).toBeNull();
    expect(normalizePhone(812345678)).toBeNull();
    const r = normalizeDraft(draft({ phone: '08-1234-5678' }), { rooms: ROOMS });
    expect(r.ok && r.value.phone).toBe('0812345678');
  });

  it.each([
    [3, 3], ['5', 5], [' 7 ', 7], [50, 50],
  ])('partySize %j -> %i', (input, expected) => {
    const r = normalizeDraft(draft({ partySize: input }), { rooms: ROOMS });
    expect(r.ok && r.value.partySize).toBe(expected);
  });

  it.each([0, 51, -1, 2.5, '5.5', 'abc', '1e1', true])('partySize %j -> INVALID_PARTY_SIZE (H10)', (input) => {
    const r = normalizeDraft(draft({ partySize: input }), { rooms: ROOMS });
    expect(!r.ok && r.error.fieldErrors?.partySize).toBe('INVALID_PARTY_SIZE');
  });

  it('length limits and malformed values -> INVALID_FIELD', () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ customerName: 'ก'.repeat(101) }, 'customerName'],
      [{ notes: 'x'.repeat(501) }, 'notes'],
      [{ lineContact: 'x'.repeat(101) }, 'lineContact'],
      [{ roomId: 'Z' }, 'roomId'], // V-IN4
      [{ date: '16/12/2026' }, 'date'],
      [{ date: '2026-12-16T09:00' }, 'date'],
      [{ start: '9am' }, 'start'],
      [{ end: '25:00' }, 'end'],
    ];
    for (const [over, field] of cases) {
      const r = normalizeDraft(draft(over), { rooms: ROOMS });
      expect(!r.ok && r.error.fieldErrors?.[field as 'notes'], field).toBe('INVALID_FIELD');
    }
    const ok = normalizeDraft(draft({ customerName: 'ก'.repeat(100), notes: 'x'.repeat(500), lineContact: ' ' }), { rooms: ROOMS });
    expect(ok.ok && ok.value.lineContact).toBeNull();
  });

  it('unknown keys (e.g. customer type) -> INVALID_FIELD with details.unknownFields (BR11)', () => {
    const r = normalizeDraft(draft({ customerType: 'ORG', approval: 'APPROVED' }), { rooms: ROOMS });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('INVALID_FIELD');
      expect(r.error.details).toEqual({ unknownFields: ['approval', 'customerType'] });
    }
    expect(normalizeDraft(draft({ source: 'STAFF_PHONE' }), { rooms: ROOMS, extraAllowedKeys: ['source'] }).ok).toBe(true);
    expect(normalizeDraft(null, { rooms: ROOMS }).ok).toBe(false);
  });
});

describe('validateBookingRequest: rule order and examples', () => {
  const v = (over: Record<string, unknown>, ctx = {}) => code(validateBookingRequest(draft(over), vctx(ctx)));

  it('business hours (BR01, H1, V-HR1–4, AT05)', () => {
    expect(v({ start: '08:00', end: '09:00' })).toBe('OK');
    expect(v({ start: '07:30', end: '08:30' })).toBe('OUTSIDE_HOURS');
    expect(v({ start: '19:00', end: '20:00' })).toBe('OK');
    expect(v({ start: '19:30', end: '20:30' })).toBe('OUTSIDE_HOURS');
    expect(v({ start: '16:00', end: '20:30' })).toBe('DURATION_TOO_LONG'); // duration is checked before hours
  });

  it('duration (BR04, V-DU1–5, AT07)', () => {
    expect(v({ start: '10:00', end: '14:00' })).toBe('OK');
    expect(v({ start: '10:00', end: '14:30' })).toBe('DURATION_TOO_LONG');
    expect(v({ start: '10:00', end: '10:30' })).toBe('DURATION_TOO_SHORT');
    expect(v({ start: '10:00', end: '10:00' })).toBe('DURATION_TOO_SHORT');
    expect(v({ start: '11:00', end: '10:00' })).toBe('DURATION_TOO_SHORT');
    expect(v({ start: '09:00', end: '09:30' })).toBe('DURATION_TOO_SHORT');
    expect(v({ start: '09:00', end: '13:30' })).toBe('DURATION_TOO_LONG');
  });

  it('30-minute slots (BR05, V-SL1–3)', () => {
    expect(v({ start: '09:15', end: '10:15' })).toBe('INVALID_SLOT_MINUTE');
    expect(v({ start: '09:00', end: '10:45' })).toBe('INVALID_SLOT_MINUTE');
    expect(v({ start: '09:00:30', end: '10:00' })).toBe('INVALID_SLOT_MINUTE');
    expect(v({ start: '09:00:00', end: '10:00' })).toBe('OK');
  });

  it('closed days (BR02, BR03, V-CL1/2, AT06) come first', () => {
    expect(v({ date: '2026-12-20', start: '09:15', end: '08:00' })).toBe('CLOSED_SUNDAY');
    expect(v({ date: '2026-12-22' }, { isClosedDate: (d: string) => d === '2026-12-22' })).toBe('CLOSED_DATE');
    expect(v({ date: '2026-12-22' }, { isClosedDate: (d: string) => d === '2026-12-22', channel: 'STAFF' })).toBe('CLOSED_DATE');
  });

  it('past date / past slot (H14, V-WD2)', () => {
    expect(v({ date: '2026-12-14' })).toBe('PAST_TIME');
    const now = at(TODAY, '11:40');
    expect(v({ date: TODAY, start: '11:30', end: '12:30' }, { now, channel: 'STAFF' })).toBe('OK');
    expect(v({ date: TODAY, start: '11:00', end: '12:00' }, { now, channel: 'STAFF' })).toBe('PAST_TIME');
    expect(v({ date: '2026-12-14' }, { now, channel: 'STAFF' })).toBe('PAST_TIME');
  });

  it('web lead time >= 60 min; staff exempt (H2, V-LT1–6)', () => {
    const d = { date: TODAY, start: '14:00', end: '15:00' };
    expect(v(d, { now: at(TODAY, '13:00') })).toBe('OK');
    expect(v(d, { now: at(TODAY, '13:01') })).toBe('LEAD_TIME_TOO_SHORT');
    expect(v(d, { now: at(TODAY, '13:00') + 1000 })).toBe('LEAD_TIME_TOO_SHORT'); // seconds count
    expect(v({ ...d, start: '14:30', end: '15:30' }, { now: at(TODAY, '13:01') })).toBe('OK');
    expect(v(d, { now: at(TODAY, '13:59'), channel: 'STAFF' })).toBe('OK');
    expect(v(d, { now: at(TODAY, '13:30'), channel: 'STAFF' })).toBe('OK');
  });

  it('web window is 30 calendar days in Bangkok (BR08, H13, AT10)', () => {
    const now = at(TODAY, '23:50');
    expect(v({ date: '2027-01-14' }, { now })).toBe('OK');
    expect(v({ date: '2027-01-15' }, { now })).toBe('BEYOND_BOOKING_WINDOW');
    const r = validateBookingRequest(draft({ date: '2027-01-15' }), vctx({ now }));
    expect(!r.ok && r.error.details).toEqual({ maxDays: 30, channel: 'WEB' });
  });

  it('staff window is 365 days (H20)', () => {
    expect(v({ date: '2027-12-15' }, { channel: 'STAFF' })).toBe('OK'); // Wed, +365
    expect(v({ date: '2027-12-16' }, { channel: 'STAFF' })).toBe('BEYOND_BOOKING_WINDOW');
  });

  it('staff > 30 days ahead is PENDING; web never (BR09, H17, AT11, V-WD3/4)', () => {
    const r31 = validateBookingRequest(draft({ date: '2027-01-15' }), vctx({ channel: 'STAFF' }));
    expect(r31.ok && r31.value.approval).toBe('PENDING');
    const r30 = validateBookingRequest(draft({ date: '2027-01-14' }), vctx({ channel: 'STAFF' }));
    expect(r30.ok && r30.value.approval).toBe('NOT_REQUIRED');
    expect(approvalForNewBooking('WEB', 31)).toBe('NOT_REQUIRED');
  });

  it('capacity warns but does not block (H10)', () => {
    const r = validateBookingRequest(draft({ roomId: 'A', partySize: 5 }), vctx());
    expect(r.ok && r.value.capacityWarning).toBe(true);
    const r2 = validateBookingRequest(draft({ roomId: 'A', partySize: 4 }), vctx());
    expect(r2.ok && r2.value.capacityWarning).toBe(false);
  });

  it('returns instants and USE + CLEANING slots', () => {
    const r = validateBookingRequest(draft({ start: '10:00', end: '12:00' }), vctx());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(toIso(r.value.startsAt)).toBe('2026-12-16T03:00:00Z');
      expect(r.value.slots.map((s) => `${localTimeOf(s.slotStart)}${s.kind[0]}`)).toEqual(['10:00U', '10:30U', '11:00U', '11:30U', '12:00C']);
      expect(r.value.phone).toBe('0812345678');
    }
  });

  it('field errors are reported before any slot rule', () => {
    expect(v({ date: '2026-12-20', phone: 'x' })).toBe('INVALID_PHONE');
  });

  it('conflicts including cleaning (BR06/BR07, V-CF1–4)', () => {
    const date = '2026-12-16';
    const a11 = makeBooking({ date, start: '11:00', end: '12:00', roomId: 'A' });
    expect(v({ roomId: 'B', start: '11:00', end: '12:00' }, { conflicts: claimsSource([a11]) })).toBe('OK'); // V-CF1
    const pending = makeBooking({ date, start: '09:00', end: '11:00', roomId: 'A', status: { approval: 'PENDING' } });
    expect(v({ start: '11:00', end: '12:00' }, { conflicts: claimsSource([pending]) })).toBe('SLOT_CONFLICT'); // V-CF2
    const cancelled = makeBooking({ date, start: '09:00', end: '11:00', roomId: 'A', status: { lifecycle: 'CANCELLED' } });
    expect(v({ start: '10:00', end: '11:00' }, { conflicts: claimsSource([cancelled]) })).toBe('OK'); // V-CF3
    const late = makeBooking({ date, start: '19:00', end: '20:00', roomId: 'A' });
    expect(v({ date: '2026-12-17', start: '08:00', end: '09:00' }, { conflicts: claimsSource([late]) })).toBe('OK'); // V-CF4
  });

  it('server mode skips the conflict check (done under lock in the service)', () => {
    const b = makeBooking({ date: '2026-12-16', start: '10:00', end: '11:00' });
    expect(v({}, { conflicts: { kind: 'none' } })).toBe('OK');
    expect(v({}, { conflicts: claimsSource([b]) })).toBe('SLOT_CONFLICT');
  });
});

describe('validateSlotRequest', () => {
  it('checks fields then slot rules without customer fields', () => {
    expect(validateSlotRequest({ roomId: 'A', date: '2026-12-16', start: '10:00', end: '11:00' }, vctx()).ok).toBe(true);
    const r = validateSlotRequest({ roomId: '', date: 'x', start: '10:00', end: '11:00' }, vctx());
    expect(!r.ok && r.error.fieldErrors).toEqual({ roomId: 'REQUIRED_FIELD', date: 'INVALID_FIELD' });
    const r2 = validateSlotRequest({ roomId: 'A', date: '2026-12-20', start: '10:00', end: '11:00' }, vctx());
    expect(!r2.ok && r2.error.code).toBe('CLOSED_SUNDAY');
  });
});

describe('status lookup helpers', () => {
  it('publicRefFromRandom uses only the unambiguous alphabet', () => {
    const ref = publicRefFromRandom(new Uint8Array([0, 1, 2, 29, 30, 255, 100, 7, 8, 9]));
    expect(ref).toMatch(/^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{10}$/);
    expect(() => publicRefFromRandom(new Uint8Array(3))).toThrow();
  });

  it('validateLookupRequest normalises the ref and needs exactly 4 digits', () => {
    expect(validateLookupRequest({ publicRef: 'abcd-efgh-23', phoneLast4: '5678' })).toEqual({ ok: true, value: { publicRef: 'ABCDEFGH23', phoneLast4: '5678' } });
    const r = validateLookupRequest({ publicRef: '', phoneLast4: '567' });
    expect(!r.ok && r.error.fieldErrors).toEqual({ publicRef: 'REQUIRED_FIELD', phoneLast4: 'INVALID_FIELD' });
    const r2 = validateLookupRequest({ publicRef: 'O0O0O0O0', phoneLast4: '1234' });
    expect(!r2.ok && r2.error.fieldErrors).toEqual({ publicRef: 'INVALID_FIELD' });
  });

  it('matchesPhoneLast4', () => {
    expect(matchesPhoneLast4('0812345678', '5678')).toBe(true);
    expect(matchesPhoneLast4('0812345678', '5679')).toBe(false);
  });
});
