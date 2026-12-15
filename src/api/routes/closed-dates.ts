// Closed dates (H8, H20). Reading is for all staff; changes are owner-only (AC-03).
import { Hono } from 'hono';
import type { ClosedDateView, CreateClosedDateResponse, ReopenClosedDateResponse, StaffBookingView } from '../../contracts/api-types.ts';
import { claimOf, requireOwner } from '../auth.ts';
import { ALLOW, readJson } from '../body.ts';
import type { HonoEnv } from '../context.ts';
import { reply } from '../rpc.ts';

export const closedDateRoutes = new Hono<HonoEnv>();

closedDateRoutes.get('/closed-dates', (c) =>
  reply<ClosedDateView[]>(c, (s, m) => s.listClosedDates(claimOf(c), m, c.req.query('from'), c.req.query('to')), (closedDates) => ({ closedDates })));

closedDateRoutes.get('/closed-dates/:date/impact', (c) =>
  reply<StaffBookingView[]>(c, (s, m) => s.getClosedDateImpact(claimOf(c), m, c.req.param('date')), (affectedBookings) => ({ affectedBookings })));

closedDateRoutes.post('/closed-dates', requireOwner, async (c) => {
  const body = await readJson(c, ALLOW.closedDate);
  if (body instanceof Response) return body;
  return reply<Omit<CreateClosedDateResponse, 'serverNow'>>(c, (s, m) => s.setClosedDate(claimOf(c), m, body), (v) => ({ ...v }), { status: 201 });
});

closedDateRoutes.delete('/closed-dates/:date', requireOwner, (c) =>
  reply<Omit<ReopenClosedDateResponse, 'serverNow'>>(c, (s, m) => s.reopenClosedDate(claimOf(c), m, c.req.param('date')), (v) => ({ ...v })));
