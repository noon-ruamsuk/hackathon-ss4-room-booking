// Web Push devices (§2.9.5). vapid-public-key answers { enabled: false } when push is off; the other routes 404.
import { Hono } from 'hono';
import type { ListPushSubscriptionsResponse, PushTestResponse, VapidKeyResponse } from '../../contracts/api-types.ts';
import { claimOf } from '../auth.ts';
import { ALLOW, readJson } from '../body.ts';
import type { HonoEnv } from '../context.ts';
import { errorJson } from '../error-mapping.ts';
import { reply } from '../rpc.ts';

export const pushRoutes = new Hono<HonoEnv>();

pushRoutes.use('*', async (c, next) => {
  if (c.env.FEATURE_NOTIFICATIONS !== '1') return errorJson(c, { code: 'NOT_FOUND' });
  if (c.req.path.endsWith('/vapid-public-key')) return next();
  if (c.env.FEATURE_PUSH !== '1') return errorJson(c, { code: 'NOT_FOUND' });
  return next();
});

pushRoutes.get('/vapid-public-key', (c) =>
  reply<Omit<VapidKeyResponse, 'serverNow'>>(c, (s, m) => s.getVapidKey(claimOf(c), m), (v) => ({ ...v })));

pushRoutes.get('/subscriptions', (c) =>
  reply<Omit<ListPushSubscriptionsResponse, 'serverNow'>>(c, (s, m) => s.listPushDevices(claimOf(c), m, c.req.query('endpoint') ?? null), (v) => ({ ...v })));

pushRoutes.post('/subscriptions', async (c) => {
  const body = await readJson(c, ALLOW.pushSubscribe);
  if (body instanceof Response) return body;
  return reply<{ subscriptionId: number }>(c, (s, m) => s.createPushSubscription(claimOf(c), m, body), (v) => ({ ...v }), { status: 201 });
});

pushRoutes.delete('/subscriptions', async (c) => {
  const body = await readJson(c, ALLOW.pushUnsubscribe);
  if (body instanceof Response) return body;
  return reply<null>(c, (s, m) => s.deletePushSubscription(claimOf(c), m, body), () => c.body(null, 204));
});

// Remove one of my other devices by id (gap d); the device itself can still use DELETE with its endpoint.
pushRoutes.delete('/subscriptions/:id', (c) =>
  reply<null>(c, (s, m) => s.deletePushSubscriptionById(claimOf(c), m, c.req.param('id')), () => c.body(null, 204)));

pushRoutes.post('/test', async (c) => {
  const body = await readJson(c, ALLOW.empty);
  if (body instanceof Response) return body;
  return reply<Omit<PushTestResponse, 'serverNow'>>(c, (s, m) => s.sendTestPush(claimOf(c), m), (v) => ({ ...v }));
});
