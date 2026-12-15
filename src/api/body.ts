// Strict per-route field allowlists (AC-04): unknown keys -> 400 INVALID_FIELD + details.unknownFields.
// Clients can never send approval, status, version bumps, createdBy or similar server-owned fields.
import type { Ctx } from './context.ts';
import { errorJson } from './error-mapping.ts';

export type JsonObject = Record<string, unknown>;

export interface AllowSpec {
  keys: readonly string[];
  /** Allowed keys of nested objects, e.g. { keys: ['p256dh', 'auth'] } for push subscriptions. */
  nested?: Readonly<Record<string, readonly string[]>>;
}

export async function readJson(c: Ctx, spec: AllowSpec): Promise<JsonObject | Response> {
  let body: unknown;
  try {
    const text = await c.req.text();
    body = text === '' ? {} : JSON.parse(text);
  } catch {
    return errorJson(c, { code: 'INVALID_FIELD', details: { reason: 'INVALID_JSON' } });
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return errorJson(c, { code: 'INVALID_FIELD', details: { reason: 'INVALID_JSON' } });
  }
  const obj = body as JsonObject;
  const allowed = new Set(spec.keys);
  const unknownFields = Object.keys(obj).filter((k) => !allowed.has(k));
  for (const [key, nestedKeys] of Object.entries(spec.nested ?? {})) {
    const v = obj[key];
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      const ok = new Set(nestedKeys);
      for (const k of Object.keys(v)) if (!ok.has(k)) unknownFields.push(`${key}.${k}`);
    }
  }
  if (unknownFields.length > 0) return errorJson(c, { code: 'INVALID_FIELD', details: { unknownFields: unknownFields.sort() } });
  return obj;
}

export const ALLOW = {
  publicBooking: { keys: ['roomId', 'date', 'start', 'end', 'customerName', 'phone', 'partySize', 'lineContact', 'notes'] },
  staffBooking: { keys: ['roomId', 'date', 'start', 'end', 'customerName', 'phone', 'partySize', 'lineContact', 'notes', 'source'] },
  lookup: { keys: ['publicRef', 'phoneLast4'] },
  login: { keys: ['username', 'password'] },
  changePassword: { keys: ['currentPassword', 'newPassword'] },
  createUser: { keys: ['username', 'displayName', 'temporaryPassword'] },
  updateUser: { keys: ['displayName', 'isActive', 'temporaryPassword'] },
  closedDate: { keys: ['date', 'reason'] },
  markRead: { keys: ['ids', 'all', 'upToId'] },
  pushSubscribe: { keys: ['endpoint', 'keys', 'expirationTime', 'uaLabel'], nested: { keys: ['p256dh', 'auth'] } },
  pushUnsubscribe: { keys: ['endpoint'] },
  pushPreference: { keys: ['type', 'enabled'] },
  empty: { keys: [] },
  approval: { keys: ['expectedVersion', 'decision'] },
  confirmation: { keys: ['expectedVersion'] },
  'check-in': { keys: ['expectedVersion'] },
  reschedule: { keys: ['expectedVersion', 'roomId', 'date', 'start', 'end'] },
  cancel: { keys: ['expectedVersion', 'reasonCode'] },
  release: { keys: ['expectedVersion', 'reasonCode'] },
  testReset: { keys: ['now', 'scenario'] },
  testClock: { keys: ['now'] },
  testFault: { keys: ['point'] },
  testSweep: { keys: ['now'] },
} as const satisfies Record<string, AllowSpec>;

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function idempotencyKeyOf(c: Ctx): string | Response {
  const key = c.req.header('Idempotency-Key');
  if (!key || !IDEMPOTENCY_KEY_RE.test(key)) return errorJson(c, { code: 'INVALID_FIELD', details: { reason: 'IDEMPOTENCY_KEY_REQUIRED' } });
  return key;
}

/** Optional key (staff mutations, §2.6): absent -> null; present but malformed -> 400 like the required case. */
export function optionalIdempotencyKeyOf(c: Ctx): string | null | Response {
  const key = c.req.header('Idempotency-Key');
  if (key === undefined) return null;
  if (!IDEMPOTENCY_KEY_RE.test(key)) return errorJson(c, { code: 'INVALID_FIELD', details: { reason: 'IDEMPOTENCY_KEY_INVALID' } });
  return key;
}
