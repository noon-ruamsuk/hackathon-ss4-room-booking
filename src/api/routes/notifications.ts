// Bell (§2.9.5). 404 when FEATURE_NOTIFICATIONS != 1 (the store refuses too).
import { Hono } from 'hono';
import type { ListNotificationsResponse, MarkReadResponse, PushPreferencesView, UnreadCountResponse } from '../../contracts/api-types.ts';
import { claimOf } from '../auth.ts';
import { ALLOW, readJson } from '../body.ts';
import type { HonoEnv } from '../context.ts';
import { errorJson } from '../error-mapping.ts';
import { reply } from '../rpc.ts';

export const notificationRoutes = new Hono<HonoEnv>();

notificationRoutes.use('*', async (c, next) => {
  if (c.env.FEATURE_NOTIFICATIONS !== '1') return errorJson(c, { code: 'NOT_FOUND' });
  return next();
});

notificationRoutes.get('/', (c) => {
  const query: { cursor?: string; limit?: string } = {};
  const cursor = c.req.query('cursor');
  const limit = c.req.query('limit');
  if (cursor !== undefined) query.cursor = cursor;
  if (limit !== undefined) query.limit = limit;
  return reply<Omit<ListNotificationsResponse, 'serverNow'>>(c, (s, m) => s.listNotifications(claimOf(c), m, query), (v) => ({ ...v }));
});

notificationRoutes.post('/read', async (c) => {
  const body = await readJson(c, ALLOW.markRead);
  if (body instanceof Response) return body;
  return reply<Omit<MarkReadResponse, 'serverNow'>>(c, (s, m) => s.markNotificationsRead(claimOf(c), m, body), (v) => ({ ...v }));
});

notificationRoutes.get('/unread-count', (c) =>
  reply<Omit<UnreadCountResponse, 'serverNow'>>(c, (s, m) => s.getUnreadCount(claimOf(c), m), (v) => ({ ...v })));

// Per-type push preferences (gap c). Only filters Web Push; the bell keeps every type.
notificationRoutes.get('/preferences', (c) =>
  reply<PushPreferencesView>(c, (s, m) => s.getPushPreferences(claimOf(c), m), (v) => ({ ...v })));

notificationRoutes.put('/preferences', async (c) => {
  const body = await readJson(c, ALLOW.pushPreference);
  if (body instanceof Response) return body;
  return reply<PushPreferencesView>(c, (s, m) => s.setPushPreference(claimOf(c), m, body), (v) => ({ ...v }));
});
