// Shapes that cross the Worker -> Durable Object RPC boundary. Domain errors are returned as values (not
// thrown) because RPC keeps only an Error's message; unexpected failures still throw.
import type { DomainError } from '../domain/errors.ts';
import type { IsoInstant } from '../domain/types.ts';
import type { FeatureFlags } from '../contracts/api-types.ts';

export type RpcResult<T> =
  | { ok: true; value: T; serverNow: IsoInstant }
  | { ok: false; error: DomainError; serverNow: IsoInstant };

/** From the signed cookie, verified by the Worker; the store re-checks it against the staff row. */
export interface SessionClaim {
  staffId: string;
  sessionVersion: number;
}

export interface RequestMeta {
  receivedAt: number; // H15: Worker time the request arrived
  ip: string;
  requestId: string;
}

export type { FeatureFlags };
export type { BookingOperation, CreateBookingResult, MutationResult } from '../services/bookings.ts';
