// PHASE 1 STUB. Phase 2 replaces this with the real store: migrations in blockConcurrencyWhile,
// one RPC method per use case, alarm() sweep (docs/domain-contract.md §2.1, §2.7, §2.9.6).
import { DurableObject } from 'cloudflare:workers';

export class BookingStore extends DurableObject<Env> {
  /** Smoke RPC so the binding can be exercised before phase 2. */
  ping(): { ok: true } {
    return { ok: true };
  }
}
