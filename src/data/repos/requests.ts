// booking_requests: Idempotency-Key records (IT01/IT02). Only successful outcomes are stored.
import { toIso } from '../../domain/time.ts';
import type { InstantMs } from '../../domain/types.ts';

type RequestRow = { scope_key: string; request_key: string; payload_hash: string; booking_id: number | null; event_id: number | null };

export function findRequest(sql: SqlStorage, scope: string, key: string): RequestRow | null {
  return sql.exec<RequestRow>('SELECT scope_key, request_key, payload_hash, booking_id, event_id FROM booking_requests WHERE scope_key = ? AND request_key = ?', scope, key)
    .toArray()[0] ?? null;
}

/** `eventId` is set for staff mutations (replay returns that event); creates leave it null. */
export function insertRequest(sql: SqlStorage, scope: string, key: string, payloadHash: string, bookingId: number, now: InstantMs, eventId: number | null = null): void {
  sql.exec(`INSERT INTO booking_requests (scope_key, request_key, payload_hash, booking_id, outcome, created_at_utc, event_id) VALUES (?, ?, ?, ?, 'SUCCEEDED', ?, ?)`,
    scope, key, payloadHash, bookingId, toIso(now), eventId);
}
