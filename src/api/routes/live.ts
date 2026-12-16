// GET /api/staff/live: WebSocket upgrade for the realtime channel (feature flag FEATURE_LIVE).
// requireSession has already verified the signed cookie. WebSocket handshakes are not covered by CORS, so the
// Origin must be this site (cross-site WebSocket hijacking). The store checks the session again, holds the socket
// and closes it when the session ends.
import { Hono } from 'hono';
import type { HonoEnv } from '../context.ts';
import { errorJson } from '../error-mapping.ts';
import { errorFields, logJson } from '../log.ts';
import { storeOf } from '../rpc.ts';
import { isLocalOrigin, isLocalUrl } from '../security.ts';

export const liveRoutes = new Hono<HonoEnv>();

liveRoutes.get('/live', async (c) => {
  if (c.env.FEATURE_LIVE !== '1') return errorJson(c, { code: 'NOT_FOUND' });
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
    return errorJson(c, { code: 'INVALID_FIELD', details: { reason: 'UPGRADE_REQUIRED' } }, undefined, 426);
  }
  const origin = c.req.header('Origin');
  const self = new URL(c.req.url).origin;
  if (!origin || !(origin === self || (isLocalUrl(c.req.url) && isLocalOrigin(origin)))) {
    return errorJson(c, { code: 'FORBIDDEN', details: { reason: 'ORIGIN' } });
  }
  const s = c.get('session');
  if (!s) return errorJson(c, { code: 'UNAUTHENTICATED' });
  const forward = new Request(c.req.url, { headers: { Upgrade: 'websocket', 'X-Live-Claim': `${s.staffId}.${s.sessionVersion}.${s.exp}` } });
  try {
    const res = await storeOf(c).fetch(forward);
    if (res.status === 401) return errorJson(c, { code: 'UNAUTHENTICATED' });
    return res;
  } catch (err) {
    logJson('error', 'store_unreachable', { requestId: c.get('requestId'), path: c.req.path, ...errorFields(err) });
    return errorJson(c, { code: 'SERVER_ERROR', details: { retryable: true } });
  }
});
