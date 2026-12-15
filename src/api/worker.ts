// Worker entry (PHASE 1 STUB). Phase 2 moves routes into app.ts + routes/* (docs/domain-contract.md §2.1).
import { Hono } from 'hono';
import { APP_VERSION, type AppEnv } from './env.ts';
import type { HealthResponse } from '../contracts/api-types.ts';
import { toIso } from '../domain/time.ts';

export { BookingStore } from '../store/booking-store.ts';

const app = new Hono<{ Bindings: AppEnv }>();

app.get('/api/healthz', (c) => {
  const body: HealthResponse = { ok: true, version: APP_VERSION, serverNow: toIso(Date.now()) };
  return c.json(body);
});

export default app;
