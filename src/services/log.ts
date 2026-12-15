// Structured JSON logging with redaction (IR-02). One line per event: {"level","event",...fields}.
// Never logs passwords, cookies, session values, full phone numbers, push keys or full push endpoints.
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  log(level: LogLevel, event: string, fields?: Record<string, unknown>): void;
}

const SECRET_KEY = /pass(word)?|secret|cookie|session|authorization|token|p256dh|private|vapid|^auth$|^keys$/i;
const PHONE_KEY = /phone/i;
const ENDPOINT_KEY = /endpoint|url/i;
const MAX_DEPTH = 4;

function maskPhone(v: unknown): string {
  const s = String(v).replace(/\D/g, '');
  return s.length <= 2 ? '**' : `${'*'.repeat(s.length - 2)}${s.slice(-2)}`;
}

function originOnly(v: unknown): string {
  try {
    return new URL(String(v)).origin;
  } catch {
    return '[invalid-url]';
  }
}

/** Returns a copy with sensitive keys masked. Values under unknown keys are kept as they are. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[depth]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(k)) out[k] = '[REDACTED]';
    else if (PHONE_KEY.test(k) && v !== null && v !== undefined) out[k] = maskPhone(v);
    else if (ENDPOINT_KEY.test(k) && typeof v === 'string') out[k] = originOnly(v);
    else out[k] = redact(v, depth + 1);
  }
  return out;
}

export function createConsoleLogger(base: Record<string, unknown> = {}): Logger {
  return {
    log(level, event, fields = {}) {
      const line = JSON.stringify({ level, event, ...(redact({ ...base, ...fields }) as Record<string, unknown>) });
      if (level === 'error') console.error(line);
      else if (level === 'warn') console.warn(line);
      else console.log(line);
    },
  };
}

/** Collects lines in memory (tests). */
export function createMemoryLogger(): Logger & { lines: { level: LogLevel; event: string; fields: Record<string, unknown> }[] } {
  const lines: { level: LogLevel; event: string; fields: Record<string, unknown> }[] = [];
  return {
    lines,
    log(level, event, fields = {}) {
      lines.push({ level, event, fields: redact(fields) as Record<string, unknown> });
    },
  };
}
