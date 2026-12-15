// Worker-side structured logs (IR-02). Only fixed, non-personal fields are logged here (method, path, status,
// requestId, error name/message); request bodies, cookies and headers are never logged.
export function logJson(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, string | number | boolean | null>): void {
  const line = JSON.stringify({ level, event, component: 'api', ...fields });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export function errorFields(err: unknown): { errorName: string; errorMessage: string } {
  if (err instanceof Error) return { errorName: err.name, errorMessage: err.message.slice(0, 300) };
  return { errorName: 'NonError', errorMessage: String(err).slice(0, 300) };
}
