// /api/staff/session and /api/staff/me/password (H9, ID-06: new cookie on login and on password change).
import { Hono } from 'hono';
import type { FeatureFlags, SessionUser } from '../../contracts/api-types.ts';
import { claimOf, clearSessionCookie, issueSessionCookie } from '../auth.ts';
import { ALLOW, readJson } from '../body.ts';
import type { HonoEnv } from '../context.ts';
import { reply } from '../rpc.ts';

export const sessionRoutes = new Hono<HonoEnv>();

sessionRoutes.post('/session', async (c) => {
  const body = await readJson(c, ALLOW.login);
  if (body instanceof Response) return body;
  return reply<{ user: SessionUser; sessionVersion: number; features: FeatureFlags }>(c, (s, m) => s.login(m, body), async (v) => {
    await issueSessionCookie(c, v.user.staffId, v.user.role, v.sessionVersion);
    return { user: v.user, features: v.features };
  });
});

sessionRoutes.get('/session', (c) =>
  reply<{ user: SessionUser; features: FeatureFlags }>(c, (s, m) => s.getSession(claimOf(c), m), (v) => ({ user: v.user, features: v.features })));

sessionRoutes.delete('/session', (c) =>
  reply<null>(c, (s, m) => s.logout(claimOf(c), m), () => {
    clearSessionCookie(c);
    return c.body(null, 204);
  }));

sessionRoutes.post('/me/password', async (c) => {
  const body = await readJson(c, ALLOW.changePassword);
  if (body instanceof Response) return body;
  return reply<{ user: SessionUser; sessionVersion: number }>(c, (s, m) => s.changePassword(claimOf(c), m, body), async (v) => {
    await issueSessionCookie(c, v.user.staffId, v.user.role, v.sessionVersion);
    return c.body(null, 204);
  });
});
