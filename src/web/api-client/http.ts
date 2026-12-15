// Fetch wrapper for the Worker API (docs/domain-contract.md §2.6, contracts/api-types.ts).
// - Every response is JSON with serverNow; errors are { serverNow, error: { code, fieldErrors?, details? } }.
// - Mutations without a response (network drop / timeout) become the client-only OUTCOME_UNKNOWN; the caller
//   resends with the SAME Idempotency-Key.
// - 401 on a staff route (other than login) emits an "unauthenticated" event for the session layer.
// - There is no mock transport: dev runs against the real Worker (`bun run dev`), E2E against `wrangler dev`.
import { isReasonCode, type ReasonCode } from '../../domain/index.ts';
import type { ApiError } from '../../contracts/api-types.ts';

export type Transport = (req: Request) => Promise<Response>;

export interface ApiOk<T> {
  ok: true;
  status: number;
  data: T;
}
export interface ApiFail {
  ok: false;
  /** HTTP status, or 0 when no response arrived. */
  status: number;
  error: ApiError;
  serverNow: string | null;
  /** True when no response arrived (offline, timeout, connection reset). */
  network: boolean;
}
export type ApiResult<T> = ApiOk<T> | ApiFail;

const TIMEOUT_MS = 15_000;

const transport: Transport = (req) => fetch(req);

type Listener = () => void;
const unauthListeners = new Set<Listener>();
export function onUnauthenticated(fn: Listener): () => void {
  unauthListeners.add(fn);
  return () => unauthListeners.delete(fn);
}

export interface RequestOptions {
  idempotencyKey?: string;
  /** Do not emit the global "unauthenticated" event on 401 (login, password change, session probe). */
  allow401?: boolean;
  signal?: AbortSignal;
}

function failure(status: number, code: ReasonCode, network: boolean, extra?: Partial<ApiError>, serverNow: string | null = null): ApiFail {
  return { ok: false, status, network, serverNow, error: { code, ...extra } };
}

export async function request<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown, opts: RequestOptions = {}): Promise<ApiResult<T>> {
  const headers = new Headers({ Accept: 'application/json' });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (opts.idempotencyKey) headers.set('Idempotency-Key', opts.idempotencyKey);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const req = new Request(path, {
    method,
    headers,
    body: body === undefined ? null : JSON.stringify(body),
    credentials: 'same-origin',
    signal,
  });
  const mutating = method !== 'GET';
  let res: Response;
  try {
    res = await transport(req);
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    // No response: for a mutation we do not know whether the server committed it.
    return failure(0, mutating ? 'OUTCOME_UNKNOWN' : 'SERVER_ERROR', true);
  }

  if (res.status === 204) return { ok: true, status: 204, data: undefined as T };
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  const serverNow = typeof (json as { serverNow?: unknown })?.serverNow === 'string' ? (json as { serverNow: string }).serverNow : null;
  if (res.ok) return { ok: true, status: res.status, data: json as T };

  const err = (json as { error?: ApiError } | null)?.error;
  const code: ReasonCode = err && isReasonCode(err.code) ? err.code : res.status === 401 ? 'UNAUTHENTICATED' : res.status === 403 ? 'FORBIDDEN' : res.status === 404 ? 'NOT_FOUND' : 'SERVER_ERROR';
  if (res.status === 401 && !opts.allow401 && path.startsWith('/api/staff/')) {
    for (const fn of unauthListeners) fn();
  }
  const out: ApiFail = { ok: false, status: res.status, network: false, serverNow, error: { code } };
  if (err?.fieldErrors) out.error.fieldErrors = err.fieldErrors;
  if (err?.details) out.error.details = err.details;
  return out;
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body: unknown = {}, opts?: RequestOptions) => request<T>('POST', path, body, opts),
  patch: <T>(path: string, body: unknown, opts?: RequestOptions) => request<T>('PATCH', path, body, opts),
  put: <T>(path: string, body: unknown, opts?: RequestOptions) => request<T>('PUT', path, body, opts),
  del: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('DELETE', path, body, opts),
};

/** New idempotency key / requestId (one per user submit; reused on "ตรวจผลอีกครั้ง"). */
export function newRequestId(): string {
  return crypto.randomUUID();
}
