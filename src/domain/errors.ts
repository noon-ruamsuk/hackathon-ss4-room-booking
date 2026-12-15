// DomainError and Result<T> (docs/domain-contract.md §2.2).
import type { ReasonCode } from './reason-codes.ts';

/**
 * Field names in reporting order. When several fields fail, the top-level code is the reason of the
 * first failing field in this order. The first ten come from the contract; the rest are additive
 * (staff source, account and push-subscription forms, status lookup).
 */
export const FIELD_NAMES = [
  'roomId', 'date', 'start', 'end', 'customerName', 'phone', 'partySize', 'lineContact', 'notes', 'reasonCode',
  'source', 'decision', 'expectedVersion',
  'username', 'displayName', 'password', 'temporaryPassword', 'currentPassword', 'newPassword', 'isActive',
  'publicRef', 'phoneLast4',
  'endpoint', 'p256dh', 'auth', 'uaLabel',
] as const;
export type FieldName = (typeof FIELD_NAMES)[number];
export type FieldReason = Extract<ReasonCode, 'REQUIRED_FIELD' | 'INVALID_PHONE' | 'INVALID_PARTY_SIZE' | 'INVALID_FIELD'>;
export type FieldErrors = Partial<Record<FieldName, FieldReason>>;

export interface DomainError {
  code: ReasonCode;
  fieldErrors?: FieldErrors; // present when code is a FieldReason
  details?: Record<string, unknown>; // e.g. { conflictingSlots }, { eligibleAt }, { maxDays, channel }
}
export type Result<T> = { ok: true; value: T } | { ok: false; error: DomainError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail(code: ReasonCode, details?: Record<string, unknown>): { ok: false; error: DomainError } {
  return details === undefined ? { ok: false, error: { code } } : { ok: false, error: { code, details } };
}

/**
 * Builds the error for a set of field errors: code = reason of the first field in FIELD_NAMES order.
 * Returns null when there are no field errors.
 */
export function fieldError(fieldErrors: FieldErrors, details?: Record<string, unknown>): DomainError | null {
  const first = FIELD_NAMES.find((name) => fieldErrors[name] !== undefined);
  if (first === undefined) return null;
  const code = fieldErrors[first] as FieldReason;
  return details === undefined ? { code, fieldErrors } : { code, fieldErrors, details };
}

/** Thrown by services to abort a transaction with a domain error (mapped to HTTP by the API layer). */
export class DomainException extends Error {
  readonly error: DomainError;
  constructor(error: DomainError) {
    super(error.code);
    this.name = 'DomainException';
    this.error = error;
  }
}
