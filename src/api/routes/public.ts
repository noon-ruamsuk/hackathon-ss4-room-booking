// /api/public/* (no login). Responses go through projections.ts (NFR06); errors through publicError().
import { Hono } from 'hono';
import type {
  CreatePublicBookingResponse, MetaResponse, PublicScheduleResponse, PublicScheduleResult, StaffBookingView,
} from '../../contracts/api-types.ts';
import type { CreateBookingResult } from '../../store/rpc-types.ts';
import { ALLOW, idempotencyKeyOf, readJson } from '../body.ts';
import type { HonoEnv } from '../context.ts';
import { toPublicBookingView, toPublicSchedule } from '../projections.ts';
import { reply } from '../rpc.ts';

export const publicRoutes = new Hono<HonoEnv>();
const pub = { publicRoute: true } as const;

publicRoutes.get('/meta', (c) =>
  reply<Omit<MetaResponse, 'serverNow'>>(c, (s, m) => s.getMeta(m), (v) => ({ ...v }), pub));

publicRoutes.get('/schedule', (c) =>
  reply<PublicScheduleResult>(
    c,
    (s, m) => s.getPublicSchedule(m, c.req.query('date')),
    (v): Omit<PublicScheduleResponse, 'serverNow'> => ({ schedule: toPublicSchedule(v.schedule), closedLabel: v.closedLabel }),
    pub,
  ));

publicRoutes.post('/bookings', async (c) => {
  const key = idempotencyKeyOf(c);
  if (key instanceof Response) return key;
  const body = await readJson(c, ALLOW.publicBooking);
  if (body instanceof Response) return body;
  return reply<CreateBookingResult>(
    c,
    (s, m) => s.createPublicBooking(m, key, body),
    (v): Omit<CreatePublicBookingResponse, 'serverNow'> => ({ booking: toPublicBookingView(v.booking), capacityWarning: v.capacityWarning, replayed: v.replayed }),
    { ...pub, status: 201 },
  );
});

publicRoutes.post('/bookings/lookup', async (c) => {
  const body = await readJson(c, ALLOW.lookup);
  if (body instanceof Response) return body;
  return reply<StaffBookingView>(c, (s, m) => s.lookupBooking(m, body), (v) => ({ booking: toPublicBookingView(v) }), pub);
});
