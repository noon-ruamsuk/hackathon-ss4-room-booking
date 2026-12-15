// Abuse limits (AB-04, login rate limit). Counters live in the Durable Object's SQLite (rate_limits table),
// a fixed window that starts at the first hit. Each hit is committed in its own short transaction so a
// later failure in the use case cannot roll the count back.
import { SECURITY_RULES } from '../domain/config.ts';
import { DomainException } from '../domain/errors.ts';
import { minutes } from '../domain/time.ts';
import type { InstantMs } from '../domain/types.ts';
import { clearRateLimit, hitRateLimit } from '../data/repos/rate-limits.ts';
import { inWriteTransaction } from '../data/transaction.ts';
import type { ServiceDeps } from './deps.ts';

export interface Limit {
  max: number;
  windowMs: number;
}

export const LIMITS = {
  /** POST /api/staff/session: 5 attempts / 5 min per IP + username (counts every attempt, reset on success). */
  staffLogin: { max: SECURITY_RULES.staffLogin.maxAttempts, windowMs: minutes(SECURITY_RULES.staffLogin.windowMinutes) },
  /** POST /api/public/bookings/lookup: 10 / 10 min per IP. */
  publicLookup: { max: SECURITY_RULES.publicLookup.maxAttempts, windowMs: minutes(SECURITY_RULES.publicLookup.windowMinutes) },
  /** POST /api/public/bookings: 10 / 10 min per IP (a shop of 4 rooms; a real customer books once or twice). */
  publicCreate: { max: 10, windowMs: minutes(10) },
  /** POST /api/staff/me/password: 5 / 5 min per account (guessing the current password). */
  passwordChange: { max: 5, windowMs: minutes(5) },
  /** POST /api/staff/push/test: once per 30 s per account. */
  pushTest: { max: 1, windowMs: SECURITY_RULES.pushTest.minIntervalSeconds * 1000 },
} as const satisfies Record<string, Limit>;

export type LimitName = keyof typeof LIMITS;

/** Counts a hit and throws RATE_LIMITED { retryAfterSeconds } when over the limit. */
export function enforceRateLimit(deps: ServiceDeps, name: LimitName, subject: string, now: InstantMs): void {
  const limit = LIMITS[name];
  const decision = inWriteTransaction(deps.storage, (sql) => hitRateLimit(sql, name, subject.slice(0, 200), now, limit.max, limit.windowMs));
  if (!decision.allowed) {
    deps.log.log('warn', 'rate_limited', { limit: name, retryAfterSeconds: decision.retryAfterSeconds });
    throw new DomainException({ code: 'RATE_LIMITED', details: { retryAfterSeconds: decision.retryAfterSeconds } });
  }
}

export function resetRateLimit(deps: ServiceDeps, name: LimitName, subject: string): void {
  inWriteTransaction(deps.storage, (sql) => clearRateLimit(sql, name, subject.slice(0, 200)));
}
