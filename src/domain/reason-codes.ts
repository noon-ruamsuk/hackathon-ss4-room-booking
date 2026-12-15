// One ReasonCode set shared by server errors, fieldErrors, getStartOptions and the Thai copy keys
// (docs/domain-contract.md §2.2).

export const REASON_CODES = [
  // Core set from UX (19)
  'CLOSED_SUNDAY', 'CLOSED_DATE', 'OUTSIDE_HOURS', 'DURATION_TOO_SHORT', 'DURATION_TOO_LONG',
  'INVALID_SLOT_MINUTE', 'SLOT_CONFLICT', 'BEYOND_BOOKING_WINDOW', 'LEAD_TIME_TOO_SHORT', 'PAST_TIME',
  'REQUIRED_FIELD', 'INVALID_PHONE', 'INVALID_PARTY_SIZE', 'STALE_VERSION', 'INVALID_STATE',
  'RELEASE_TOO_EARLY', 'ALREADY_STARTED', 'OUTCOME_UNKNOWN', 'SERVER_ERROR',
  // Added by SA
  'INVALID_FIELD', 'OUTSIDE_CHECK_IN_WINDOW', 'NO_CHANGE', 'NOT_FOUND',
  'UNAUTHENTICATED', 'FORBIDDEN', 'RATE_LIMITED', 'IDEMPOTENCY_KEY_REUSED',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

/** The server never sends these; the client sets them itself (e.g. after a timeout). */
export const CLIENT_ONLY_CODES = ['OUTCOME_UNKNOWN'] as const satisfies readonly ReasonCode[];

const REASON_SET: ReadonlySet<string> = new Set(REASON_CODES);
export function isReasonCode(value: unknown): value is ReasonCode {
  return typeof value === 'string' && REASON_SET.has(value);
}
