// Error envelope + HTTP status per ReasonCode (docs/domain-contract.md §2.2, BE-13). Never includes a stack.
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiErrorBody } from '../contracts/api-types.ts';
import type { DomainError } from '../domain/errors.ts';
import type { ReasonCode } from '../domain/reason-codes.ts';
import { toIso } from '../domain/time.ts';
import type { Ctx } from './context.ts';

const STATUS: Partial<Record<ReasonCode, ContentfulStatusCode>> = {
  REQUIRED_FIELD: 400, INVALID_PHONE: 400, INVALID_PARTY_SIZE: 400, INVALID_FIELD: 400,
  CLOSED_SUNDAY: 422, CLOSED_DATE: 422, OUTSIDE_HOURS: 422, DURATION_TOO_SHORT: 422, DURATION_TOO_LONG: 422,
  INVALID_SLOT_MINUTE: 422, BEYOND_BOOKING_WINDOW: 422, LEAD_TIME_TOO_SHORT: 422, PAST_TIME: 422, ALREADY_STARTED: 422,
  RELEASE_TOO_EARLY: 422, OUTSIDE_CHECK_IN_WINDOW: 422, NO_CHANGE: 422,
  SLOT_CONFLICT: 409, STALE_VERSION: 409, INVALID_STATE: 409, IDEMPOTENCY_KEY_REUSED: 409,
  UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, RATE_LIMITED: 429,
};

export function statusOf(error: DomainError): ContentfulStatusCode {
  if (error.code === 'SERVER_ERROR') return error.details?.['retryable'] === true ? 503 : 500;
  return STATUS[error.code] ?? 500;
}

/** Detail keys a public route may return (NFR06: e.g. SLOT_CONFLICT only conflictingSlots). */
const PUBLIC_DETAIL_KEYS = new Set(['conflictingSlots', 'maxDays', 'channel', 'retryAfterSeconds', 'unknownFields', 'retryable', 'field', 'maxBytes']);
const PUBLIC_REASONS = new Set(['CONTENT_TYPE', 'BODY_TOO_LARGE', 'INVALID_JSON', 'IDEMPOTENCY_KEY_REQUIRED', 'ORIGIN']);

export function publicError(error: DomainError): DomainError {
  const out: DomainError = { code: error.code };
  if (error.fieldErrors) out.fieldErrors = error.fieldErrors;
  if (error.details) {
    const details: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(error.details)) {
      if (PUBLIC_DETAIL_KEYS.has(k) || (k === 'reason' && typeof v === 'string' && PUBLIC_REASONS.has(v))) details[k] = v;
    }
    if (Object.keys(details).length > 0) out.details = details;
  }
  return out;
}

export function errorJson(c: Ctx, error: DomainError, serverNow?: string, status?: number): Response {
  const body: ApiErrorBody = { serverNow: serverNow ?? toIso(Date.now()), error, requestId: c.get('requestId') };
  return c.json(body, (status ?? statusOf(error)) as ContentfulStatusCode);
}
