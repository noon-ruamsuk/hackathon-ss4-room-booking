// app_meta: small key/value settings (last cleanup date, test clock).
export function getMeta(sql: SqlStorage, key: string): string | null {
  return sql.exec<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', key).toArray()[0]?.value ?? null;
}

export function setMeta(sql: SqlStorage, key: string, value: string | null): void {
  if (value === null) sql.exec('DELETE FROM app_meta WHERE key = ?', key);
  else sql.exec('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}
