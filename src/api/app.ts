// Hono app: middleware order matters.
// requestContext -> securityHeaders (wraps everything, also errors) -> body limit -> origin check (FE-06) ->
// JSON content type -> deny-by-default session on /api/staff/* -> routes. Unknown -> 404 envelope; thrown -> 500 envelope.
import { Hono } from 'hono';
import type { HealthResponse } from '../contracts/api-types.ts';
import { toIso } from '../domain/time.ts';
import { ConfigError, requireSession } from './auth.ts';
import type { HonoEnv } from './context.ts';
import { APP_VERSION } from './env.ts';
import { errorJson } from './error-mapping.ts';
import { errorFields, logJson } from './log.ts';
import { bookingRoutes } from './routes/bookings.ts';
import { closedDateRoutes } from './routes/closed-dates.ts';
import { notificationRoutes } from './routes/notifications.ts';
import { activityRoutes } from './routes/activity.ts';
import { publicRoutes } from './routes/public.ts';
import { pushRoutes } from './routes/push.ts';
import { sessionRoutes } from './routes/session.ts';
import { testRoutes } from './routes/test-only.ts';
import { userRoutes } from './routes/users.ts';
import { liveRoutes } from './routes/live.ts';
import { limitBody, originGuard, requestContext, requireJson, securityHeaders } from './security.ts';

export function createApp(): Hono<HonoEnv> {
  const app = new Hono<HonoEnv>();

  app.use('*', requestContext);
  app.use('*', securityHeaders);
  app.use('/api/*', limitBody);
  app.use('/api/*', originGuard);
  app.use('/api/*', requireJson);
  app.use('/api/staff/*', requireSession);

  app.get('/api/healthz', (c) => {
    const body: HealthResponse = { ok: true, version: APP_VERSION, serverNow: toIso(Date.now()) };
    return c.json(body);
  });

  app.route('/api/public', publicRoutes);
  app.route('/api/staff', sessionRoutes);
  app.route('/api/staff', userRoutes);
  app.route('/api/staff', bookingRoutes);
  app.route('/api/staff', closedDateRoutes);
  app.route('/api/staff/notifications', notificationRoutes); // feature: notifications
  app.route('/api/staff/activity', activityRoutes); // feature: activity log
  app.route('/api/staff/push', pushRoutes); // feature: web push
  app.route('/api/staff', liveRoutes); // feature: realtime channel
  app.route('/api/__test__', testRoutes); // APP_TEST_MODE only

  app.notFound((c) => errorJson(c, { code: 'NOT_FOUND' }));

  app.onError((err, c) => {
    logJson('error', 'unhandled_error', { requestId: c.get('requestId') ?? null, method: c.req.method, path: c.req.path, ...errorFields(err) });
    if (err instanceof ConfigError) return errorJson(c, { code: 'SERVER_ERROR', details: { retryable: false } }, undefined, 500);
    return errorJson(c, { code: 'SERVER_ERROR', details: { retryable: false } }, undefined, 500);
  });

  return app;
}
