import { describe, expect, it } from 'vitest';
import { DomainException, fail, fieldError, FIELD_NAMES } from '../../src/domain/errors.ts';
import { CLIENT_ONLY_CODES, isReasonCode, REASON_CODES } from '../../src/domain/reason-codes.ts';

describe('reason codes and errors (§2.2)', () => {
  it('has the agreed code set with no duplicates', () => {
    expect(REASON_CODES).toHaveLength(27);
    expect(new Set(REASON_CODES).size).toBe(REASON_CODES.length);
    expect(CLIENT_ONLY_CODES).toEqual(['OUTCOME_UNKNOWN']);
    expect(isReasonCode('SLOT_CONFLICT')).toBe(true);
    expect(isReasonCode('VALIDATION')).toBe(false);
  });
  it('the first ten field names keep the contract order', () => {
    expect(FIELD_NAMES.slice(0, 10)).toEqual(['roomId', 'date', 'start', 'end', 'customerName', 'phone', 'partySize', 'lineContact', 'notes', 'reasonCode']);
  });
  it('fieldError picks the first field in order', () => {
    expect(fieldError({ partySize: 'INVALID_PARTY_SIZE', date: 'INVALID_FIELD' })).toEqual({
      code: 'INVALID_FIELD', fieldErrors: { partySize: 'INVALID_PARTY_SIZE', date: 'INVALID_FIELD' },
    });
    expect(fieldError({})).toBeNull();
  });
  it('fail and DomainException carry the error', () => {
    expect(fail('NOT_FOUND')).toEqual({ ok: false, error: { code: 'NOT_FOUND' } });
    const e = new DomainException({ code: 'STALE_VERSION', details: { current: 1 } });
    expect(e.error.code).toBe('STALE_VERSION');
    expect(e).toBeInstanceOf(Error);
  });
});
