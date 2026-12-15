// /api/__test__/* exists only when APP_TEST_MODE = 1 (OP-04). Otherwise every path here answers 404 exactly
// like an unknown route. The store refuses these calls in production as a second layer.
import { Hono } from 'hono';
import { ALLOW, readJson } from '../body.ts';
import type { HonoEnv } from '../context.ts';
import { errorJson } from '../error-mapping.ts';
import { reply } from '../rpc.ts';

export const testRoutes = new Hono<HonoEnv>();

testRoutes.use('*', async (c, next) => {
  if (c.env.APP_TEST_MODE !== '1') return errorJson(c, { code: 'NOT_FOUND' });
  return next();
});

testRoutes.post('/reset', async (c) => {
  const body = await readJson(c, ALLOW.testReset);
  if (body instanceof Response) return body;
  return reply<null>(c, (s, m) => s.testReset(m, body), () => ({}));
});

testRoutes.put('/clock', async (c) => {
  const body = await readJson(c, ALLOW.testClock);
  if (body instanceof Response) return body;
  return reply<null>(c, (s, m) => s.testSetClock(m, body), () => ({}));
});

testRoutes.put('/faults', async (c) => {
  const body = await readJson(c, ALLOW.testFault);
  if (body instanceof Response) return body;
  return reply<null>(c, (s, m) => s.testSetFault(m, body), () => ({}));
});

testRoutes.post('/sweep', async (c) => {
  const body = await readJson(c, ALLOW.testSweep);
  if (body instanceof Response) return body;
  return reply<null>(c, (s, m) => s.testSweep(m, body), () => ({}));
});
