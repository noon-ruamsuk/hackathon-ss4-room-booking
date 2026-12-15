// Runs pending migrations (docs/domain-contract.md §2.5). Each migration and its schema_meta bump run in ONE
// transactionSync, so a failed migration leaves the previous version intact.
import { MIGRATIONS, type Migration } from './schema.ts';

type VersionRow = { version: number };

export function currentSchemaVersion(sql: SqlStorage): number {
  sql.exec('CREATE TABLE IF NOT EXISTS schema_meta (version INTEGER NOT NULL) STRICT');
  const rows = sql.exec<VersionRow>('SELECT version FROM schema_meta').toArray();
  return rows[0]?.version ?? 0;
}

/** Applies every migration newer than the stored version. Returns the final version. */
export function migrate(storage: DurableObjectStorage, migrations: readonly Migration[] = MIGRATIONS): number {
  let version = storage.transactionSync(() => currentSchemaVersion(storage.sql));
  for (const m of migrations) {
    if (m.version <= version) continue;
    if (m.version !== version + 1) throw new Error(`migration gap: at ${version}, next is ${m.version}`);
    storage.transactionSync(() => {
      for (const stmt of m.statements) storage.sql.exec(stmt);
      storage.sql.exec('DELETE FROM schema_meta');
      storage.sql.exec('INSERT INTO schema_meta (version) VALUES (?)', m.version);
    });
    version = m.version;
  }
  return version;
}
