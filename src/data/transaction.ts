// Write transactions inside the Durable Object (docs/domain-contract.md §2.7).
// transactionSync only: no BEGIN, no await inside. Any throw rolls back the whole closure.
import { DomainException } from '../domain/errors.ts';

/** Maps a SQLite constraint error to a domain error, or returns null for anything else. */
export function mapSqliteError(err: unknown): DomainException | null {
  if (err instanceof DomainException) return err;
  const message = err instanceof Error ? err.message : String(err);
  // Primary key / unique on room_slot_claims = someone holds the slot (second line of defence after findConflicts).
  if (/constraint failed/i.test(message) && /room_slot_claims/.test(message)) {
    return new DomainException({ code: 'SLOT_CONFLICT' });
  }
  return null;
}

export function inWriteTransaction<T>(storage: DurableObjectStorage, fn: (sql: SqlStorage) => T): T {
  try {
    return storage.transactionSync(() => fn(storage.sql));
  } catch (err) {
    const mapped = mapSqliteError(err);
    if (mapped) throw mapped;
    throw err;
  }
}

/** Read-only work: one synchronous call, so every query sees the same committed state (§2.7). */
export function inReadTransaction<T>(storage: DurableObjectStorage, fn: (sql: SqlStorage) => T): T {
  return storage.transactionSync(() => fn(storage.sql));
}
