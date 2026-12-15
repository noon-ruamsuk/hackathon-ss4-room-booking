// Staff session cookie `rb_staff_session` (ID-06) and deny-by-default guard for /api/staff/* (AC-01, AC-03).
// Value: `${staffId}.${role}.${sessionVersion}.${expEpochSeconds}`, HMAC-signed with SESSION_SECRET.
// The Worker checks signature + expiry (+ role for owner routes); the store re-checks is_active,
// session_version, must_change_password and role against the database on every call.
import type { MiddlewareHandler } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { SECURITY_RULES } from '../domain/config.ts';
import type { StaffRole } from '../domain/types.ts';
import type { SessionClaim } from '../store/rpc-types.ts';
import type { Ctx, HonoEnv, SessionCookie } from './context.ts';
import { errorJson } from './error-mapping.ts';
import { logJson } from './log.ts';
import { isLocalUrl } from './security.ts';

export const SESSION_COOKIE = 'rb_staff_session';
const MIN_SECRET_LENGTH = 32;
let devSecret: string | null = null;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** SESSION_SECRET is required in production. Local dev without one gets a random per-isolate secret. */
export function sessionSecret(c: Ctx): string {
  const s = c.env.SESSION_SECRET;
  if (s && s.length >= MIN_SECRET_LENGTH) return s;
  if (isLocalUrl(c.req.url)) {
    if (s) return s;
    devSecret ??= Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
    return devSecret;
  }
  throw new ConfigError(`SESSION_SECRET must be set (at least ${MIN_SECRET_LENGTH} characters)`);
}

function cookieOptions(c: Ctx, maxAge: number) {
  return {
    httpOnly: true,
    secure: !isLocalUrl(c.req.url), // Secure everywhere except plain-http local dev
    sameSite: 'Strict' as const,
    path: '/',
    maxAge,
    expires: new Date(Date.now() + maxAge * 1000),
  };
}

export async function issueSessionCookie(c: Ctx, staffId: string, role: StaffRole, sessionVersion: number): Promise<void> {
  const maxAge = SECURITY_RULES.sessionMaxAgeSeconds;
  const exp = Math.floor(Date.now() / 1000) + maxAge;
  await setSignedCookie(c, SESSION_COOKIE, `${staffId}.${role}.${sessionVersion}.${exp}`, sessionSecret(c), cookieOptions(c, maxAge));
}

export function clearSessionCookie(c: Ctx): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: !isLocalUrl(c.req.url), httpOnly: true, sameSite: 'Strict' });
}

const VALUE_RE = /^(u-[a-z0-9-]{1,40})\.(OWNER|STAFF)\.(\d{1,9})\.(\d{1,12})$/;

export function parseSessionValue(value: string): SessionCookie | null {
  const m = VALUE_RE.exec(value);
  if (!m) return null;
  return { staffId: m[1] as string, role: m[2] as StaffRole, sessionVersion: Number(m[3]), exp: Number(m[4]) };
}

export async function readSession(c: Ctx): Promise<SessionCookie | null> {
  const raw = await getSignedCookie(c, sessionSecret(c), SESSION_COOKIE);
  if (typeof raw !== 'string') return null;
  const s = parseSessionValue(raw);
  if (!s || s.exp <= Math.floor(Date.now() / 1000)) return null;
  return s;
}

export function claimOf(c: Ctx): SessionClaim | null {
  const s = c.get('session');
  return s ? { staffId: s.staffId, sessionVersion: s.sessionVersion } : null;
}

/** Routes under /api/staff/* that work without a session. Everything else is denied by default. */
const PUBLIC_STAFF_ROUTES = new Set(['POST /api/staff/session']);

export const requireSession: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (PUBLIC_STAFF_ROUTES.has(`${c.req.method} ${c.req.path}`)) return next();
  const s = await readSession(c);
  if (!s) {
    logJson('info', 'unauthenticated', { requestId: c.get('requestId'), path: c.req.path });
    return errorJson(c, { code: 'UNAUTHENTICATED' });
  }
  c.set('session', s);
  return next();
};

/** Owner-only routes (AC-03). The store checks the role again against the database. */
export const requireOwner: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const s = c.get('session');
  if (!s) return errorJson(c, { code: 'UNAUTHENTICATED' });
  if (s.role !== 'OWNER') return errorJson(c, { code: 'FORBIDDEN' });
  return next();
};
