// push_preferences (§2.9.5): per account and type, whether a notification may pop up on the account's devices.
// No row = on. The bell (in-app list) is never filtered by this table.
import { toIso } from '../../domain/time.ts';
import type { InstantMs } from '../../domain/types.ts';

type PrefRow = { type: string; enabled: number };

export function listPushPreferences(sql: SqlStorage, staffId: string): { type: string; enabled: boolean }[] {
  return sql.exec<PrefRow>('SELECT type, enabled FROM push_preferences WHERE staff_id = ? ORDER BY type', staffId)
    .toArray().map((r) => ({ type: r.type, enabled: r.enabled === 1 }));
}

export function upsertPushPreference(sql: SqlStorage, staffId: string, type: string, enabled: boolean, now: InstantMs): void {
  sql.exec(
    `INSERT INTO push_preferences (staff_id, type, enabled, updated_at_utc) VALUES (?, ?, ?, ?)
     ON CONFLICT(staff_id, type) DO UPDATE SET enabled = excluded.enabled, updated_at_utc = excluded.updated_at_utc`,
    staffId, type, enabled ? 1 : 0, toIso(now),
  );
}
