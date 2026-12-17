// Activity log (feature: activity log): booking actions across all bookings, and the owner's CSV export.
// The store answers 404 when FEATURE_ACTIVITY_LOG is off and 403 when a STAFF account asks for the export.
import { Hono } from 'hono';
import type { ActivityResponse } from '../../contracts/api-types.ts';
import { claimOf } from '../auth.ts';
import type { HonoEnv } from '../context.ts';
import { errorJson } from '../error-mapping.ts';
import { reply } from '../rpc.ts';

export const activityRoutes = new Hono<HonoEnv>();

activityRoutes.use('*', async (c, next) => {
  if (c.env.FEATURE_ACTIVITY_LOG !== '1') return errorJson(c, { code: 'NOT_FOUND' });
  return next();
});

function queryOf(q: Record<string, string | undefined>) {
  return { from: q['from'], to: q['to'], action: q['action'], room: q['room'], actor: q['actor'], q: q['q'], limit: q['limit'], cursor: q['cursor'] };
}

activityRoutes.get('/', (c) =>
  reply<Omit<ActivityResponse, 'serverNow'>>(c, (s, m) => s.getActivity(claimOf(c), m, queryOf(c.req.query())), (v) => ({ ...v })));

activityRoutes.get('/export.csv', (c) =>
  reply<{ filename: string; body: string }>(c, (s, m) => s.exportActivity(claimOf(c), m, queryOf(c.req.query())), (v) =>
    new Response(v.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${v.filename}"`,
        'Cache-Control': 'no-store',
      },
    })));
