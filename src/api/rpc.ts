// Calls the BookingStore Durable Object. Domain errors come back as values; a failed RPC (object reset,
// unreachable, overloaded) becomes 503 SERVER_ERROR { retryable: true } so the client can retry with the same key.
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { DomainError } from '../domain/errors.ts';
import type { BookingStore } from '../store/booking-store.ts';
import type { RequestMeta, RpcResult } from '../store/rpc-types.ts';
import type { Ctx } from './context.ts';
import { errorJson, publicError } from './error-mapping.ts';
import { errorFields, logJson } from './log.ts';

export type Store = DurableObjectStub<BookingStore>;

export function storeOf(c: Ctx): Store {
  const ns = c.env.BOOKING_STORE as unknown as DurableObjectNamespace<BookingStore>;
  return ns.get(ns.idFromName('main'));
}

export function metaOf(c: Ctx): RequestMeta {
  return { receivedAt: c.get('receivedAt'), ip: c.get('ip'), requestId: c.get('requestId') };
}

export interface ReplyOptions {
  /** Public route: error details pass through the public allowlist (NFR06). */
  publicRoute?: boolean;
  status?: ContentfulStatusCode;
}

/**
 * Runs the RPC and turns the result into a Response. `build` maps the value to the JSON body (serverNow is added).
 * `build` may return a Response itself (e.g. 204 + cookie).
 */
export async function reply<T>(
  c: Ctx,
  call: (store: Store, meta: RequestMeta) => Promise<unknown>,
  build: (value: T, serverNow: string) => Record<string, unknown> | Response | Promise<Record<string, unknown> | Response>,
  opts: ReplyOptions = {},
): Promise<Response> {
  let result: RpcResult<T>;
  try {
    result = (await call(storeOf(c), metaOf(c))) as RpcResult<T>;
  } catch (err) {
    logJson('error', 'store_unreachable', { requestId: c.get('requestId'), path: c.req.path, ...errorFields(err) });
    return errorJson(c, { code: 'SERVER_ERROR', details: { retryable: true } });
  }
  if (!result.ok) {
    const error: DomainError = opts.publicRoute ? publicError(result.error) : result.error;
    return errorJson(c, error, result.serverNow);
  }
  const body = await build(result.value, result.serverNow);
  if (body instanceof Response) return body;
  return c.json({ serverNow: result.serverNow, ...body }, opts.status ?? 200);
}
