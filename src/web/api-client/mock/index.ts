// DEV-ONLY MOCK TRANSPORT. Loaded only when import.meta.env.DEV and ?mock=1 (see ../http.ts).
// Answers /api/* in the browser with the same JSON shapes as contracts/api-types.ts, after a short delay
// so loading states are visible. Unknown routes return 404 NOT_FOUND.
// Fault injection for manual testing: sessionStorage 'ss4.mockFault' = 'network' | 'server' | 'slow'.
import { matchPath } from '../../router.tsx';
import { notificationRoutes } from './notifications.ts';
import { publicRoutes, sessionRoutes } from './public.ts';
import { staffRoutes } from './staff.ts';
import { err, type MockRoute } from './util.ts';
import { isoNow } from './db.ts';

const ROUTES: MockRoute[] = [...publicRoutes, ...sessionRoutes, ...staffRoutes, ...notificationRoutes];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function mockTransport(req: Request): Promise<Response> {
  const url = new URL(req.url, window.location.origin);
  const fault = window.sessionStorage.getItem('ss4.mockFault');
  await sleep(fault === 'slow' ? 2000 : 150 + Math.random() * 250);
  if (fault === 'network') throw new TypeError('mock network failure');
  let body: unknown = null;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const text = await req.text();
    body = text ? JSON.parse(text) : null;
  }
  let res = fault === 'server' ? err(500, 'SERVER_ERROR', { details: { retryable: false } }) : null;
  if (!res) {
    for (const r of ROUTES) {
      if (r.method !== req.method) continue;
      const params = matchPath(r.pattern, url.pathname);
      if (!params) continue;
      res = r.handler({ method: req.method, path: url.pathname, query: url.searchParams, params, body, idempotencyKey: req.headers.get('Idempotency-Key') });
      break;
    }
  }
  res ??= { status: 404, body: { serverNow: isoNow(), error: { code: 'NOT_FOUND' } } };
  if (res.status === 204) return new Response(null, { status: 204 });
  return new Response(JSON.stringify(res.body), { status: res.status, headers: { 'Content-Type': 'application/json' } });
}
