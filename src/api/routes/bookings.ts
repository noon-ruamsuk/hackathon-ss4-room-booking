// Staff schedule, queues and booking commands (§2.6).
import { Hono } from 'hono';
import type { BookingDetailResponse, CustomerSearchResponse, StaffScheduleResponse, WorkQueuesResponse } from '../../contracts/api-types.ts';
import type { BookingOperation, CreateBookingResult, MutationResult } from '../../store/rpc-types.ts';
import { claimOf, requireOwner } from '../auth.ts';
import { ALLOW, idempotencyKeyOf, optionalIdempotencyKeyOf, readJson } from '../body.ts';
import type { Ctx, HonoEnv } from '../context.ts';
import { errorJson } from '../error-mapping.ts';
import { reply } from '../rpc.ts';

export const bookingRoutes = new Hono<HonoEnv>();

function bookingIdOf(c: Ctx): number | null {
  const raw = c.req.param('id') ?? '';
  return /^\d{1,12}$/.test(raw) ? Number(raw) : null;
}

bookingRoutes.get('/schedule', (c) =>
  reply<Omit<StaffScheduleResponse, 'serverNow'>>(c, (s, m) => s.getStaffSchedule(claimOf(c), m, c.req.query('date')), (v) => ({ ...v })));

bookingRoutes.get('/queues', (c) =>
  reply<Omit<WorkQueuesResponse, 'serverNow'>>(c, (s, m) => s.getWorkQueues(claimOf(c), m), (v) => ({ ...v })));

bookingRoutes.get('/customers', (c) =>
  reply<Omit<CustomerSearchResponse, 'serverNow'>>(c, (s, m) => s.searchCustomers(claimOf(c), m, c.req.query('q')), (v) => ({ ...v })));

bookingRoutes.get('/bookings/:id', (c) => {
  const id = bookingIdOf(c);
  if (id === null) return errorJson(c, { code: 'NOT_FOUND' });
  return reply<Omit<BookingDetailResponse, 'serverNow'>>(c, (s, m) => s.getBookingDetail(claimOf(c), m, id), (v) => ({ ...v }));
});

bookingRoutes.post('/bookings', async (c) => {
  const key = idempotencyKeyOf(c);
  if (key instanceof Response) return key;
  const body = await readJson(c, ALLOW.staffBooking);
  if (body instanceof Response) return body;
  return reply<CreateBookingResult>(c, (s, m) => s.createStaffBooking(claimOf(c), m, key, body), (v) => ({ ...v }), { status: 201 });
});

const OPERATIONS: readonly BookingOperation[] = ['approval', 'confirmation', 'check-in', 'reschedule', 'cancel', 'release'];
bookingRoutes.use('/bookings/:id/approval', requireOwner);

for (const op of OPERATIONS) {
  bookingRoutes.post(`/bookings/:id/${op}`, async (c) => {
    const id = bookingIdOf(c);
    if (id === null) return errorJson(c, { code: 'NOT_FOUND' });
    const key = optionalIdempotencyKeyOf(c);
    if (key instanceof Response) return key;
    const body = await readJson(c, ALLOW[op]);
    if (body instanceof Response) return body;
    return reply<MutationResult>(c, (s, m) => s.mutateBooking(claimOf(c), m, op, id, body, key), (v) => ({ ...v }));
  });
}
