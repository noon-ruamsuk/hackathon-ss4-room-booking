// HTTP security middleware (Security baseline): response headers, request id, body limit (BE-01),
// JSON content type on mutations (BE-01), Origin / Sec-Fetch-Site check on every state-changing request (FE-06).
import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { HonoEnv } from './context.ts';
import { errorJson } from './error-mapping.ts';

export const BODY_LIMIT_BYTES = 16 * 1024;

/**
 * Headers on every Worker response. Static assets do not run the Worker (run_worker_first = /api/*), so the
 * same list must also be in public/_headers.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'X-Frame-Options': 'DENY',
};

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Local dev = the Worker itself is reached on localhost (wrangler dev / vite proxy). */
export function isLocalUrl(url: string): boolean {
  return LOCAL_HOSTS.has(new URL(url).hostname);
}

export const requestContext: MiddlewareHandler<HonoEnv> = async (c, next) => {
  c.set('requestId', crypto.randomUUID());
  c.set('receivedAt', Date.now());
  c.set('ip', c.req.header('CF-Connecting-IP') ?? 'local');
  c.set('session', null);
  await next();
};

export const securityHeaders: MiddlewareHandler<HonoEnv> = async (c, next) => {
  await next();
  if (c.res.status === 101) return; // WebSocket upgrade: the handshake response's headers are immutable
  const h = c.res.headers;
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) h.set(k, v);
  h.set('X-Request-Id', c.get('requestId'));
  if (c.req.path.startsWith('/api/')) h.set('Cache-Control', 'no-store'); // all API data is per-request; staff data must never be cached
  if (!isLocalUrl(c.req.url)) h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
};

export const limitBody: MiddlewareHandler<HonoEnv> = bodyLimit({
  maxSize: BODY_LIMIT_BYTES,
  onError: (c) => errorJson(c as never, { code: 'INVALID_FIELD', details: { reason: 'BODY_TOO_LARGE', maxBytes: BODY_LIMIT_BYTES } }, undefined, 413),
}) as MiddlewareHandler<HonoEnv>;

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isLocalOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && LOCAL_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

/**
 * FE-06 / CSRF: a state-changing request must come from this site. Allowed: Origin equal to the Worker's own
 * origin; in local dev also any localhost origin (vite on :5173). With no Origin header, Sec-Fetch-Site must be
 * absent, 'same-origin' or 'none'. Requests without both headers are non-browser clients (curl, tests): a browser
 * always sends Origin on POST/PUT/PATCH/DELETE, so CSRF from a browser cannot reach that branch.
 */
export const originGuard: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (!MUTATING.has(c.req.method)) return next();
  const self = new URL(c.req.url).origin;
  const local = isLocalUrl(c.req.url);
  const origin = c.req.header('Origin');
  const site = c.req.header('Sec-Fetch-Site');
  const allowed = origin !== undefined
    ? origin === self || (local && isLocalOrigin(origin))
    : site === undefined || site === 'same-origin' || site === 'none';
  if (!allowed) return errorJson(c, { code: 'FORBIDDEN', details: { reason: 'ORIGIN' } });
  return next();
};

function hasBody(c: { req: { header: (n: string) => string | undefined } }): boolean {
  const len = c.req.header('Content-Length');
  return (len !== undefined && len !== '0') || c.req.header('Transfer-Encoding') !== undefined;
}

/** POST/PUT/PATCH must be JSON; DELETE only when it has a body. Else 415. */
export const requireJson: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const m = c.req.method;
  const needs = m === 'POST' || m === 'PUT' || m === 'PATCH' || (m === 'DELETE' && hasBody(c));
  if (!needs) return next();
  const type = c.req.header('Content-Type') ?? '';
  if (!/^application\/json\s*(;|$)/i.test(type)) return errorJson(c, { code: 'INVALID_FIELD', details: { reason: 'CONTENT_TYPE' } }, undefined, 415);
  return next();
};
