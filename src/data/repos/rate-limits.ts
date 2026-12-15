// rate_limits (AB-04): fixed window per (bucket, subject), stored in the Durable Object's SQLite so limits
// survive eviction and are shared by every Worker isolate. The window starts at the first hit.
import type { InstantMs } from '../../domain/types.ts';

type RateRow = { window_start_ms: number; hits: number };

export interface RateDecision {
  allowed: boolean;
  hits: number;
  retryAfterSeconds: number;
}

/** Counts one hit and says whether it is within `max` hits per `windowMs`. */
export function hitRateLimit(sql: SqlStorage, bucket: string, subject: string, now: InstantMs, max: number, windowMs: number): RateDecision {
  const row = sql.exec<RateRow>('SELECT window_start_ms, hits FROM rate_limits WHERE bucket = ? AND subject = ?', bucket, subject).toArray()[0];
  let start = now;
  let hits = 1;
  if (row && now - row.window_start_ms < windowMs) {
    start = row.window_start_ms;
    hits = row.hits + 1;
  }
  sql.exec(
    `INSERT INTO rate_limits (bucket, subject, window_start_ms, hits) VALUES (?, ?, ?, ?)
     ON CONFLICT(bucket, subject) DO UPDATE SET window_start_ms = excluded.window_start_ms, hits = excluded.hits`,
    bucket, subject, start, hits,
  );
  // Lazy pruning keeps the table small without a scheduled job.
  sql.exec(
    'DELETE FROM rate_limits WHERE (bucket, subject) IN (SELECT bucket, subject FROM rate_limits WHERE window_start_ms < ? LIMIT 20)',
    now - 24 * 3600_000,
  );
  const allowed = hits <= max;
  return { allowed, hits, retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((start + windowMs - now) / 1000)) };
}

/** Peeks without counting. */
export function isRateLimited(sql: SqlStorage, bucket: string, subject: string, now: InstantMs, max: number, windowMs: number): RateDecision {
  const row = sql.exec<RateRow>('SELECT window_start_ms, hits FROM rate_limits WHERE bucket = ? AND subject = ?', bucket, subject).toArray()[0];
  if (!row || now - row.window_start_ms >= windowMs || row.hits < max) return { allowed: true, hits: row?.hits ?? 0, retryAfterSeconds: 0 };
  return { allowed: false, hits: row.hits, retryAfterSeconds: Math.max(1, Math.ceil((row.window_start_ms + windowMs - now) / 1000)) };
}

export function clearRateLimit(sql: SqlStorage, bucket: string, subject: string): void {
  sql.exec('DELETE FROM rate_limits WHERE bucket = ? AND subject = ?', bucket, subject);
}
