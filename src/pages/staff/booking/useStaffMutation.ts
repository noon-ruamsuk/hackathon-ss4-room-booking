// One staff write at a time, with a request id that stays the same across automatic resends.
// When no response arrives (OUTCOME_UNKNOWN) the same call is resent with the SAME Idempotency-Key a few
// times; if the outcome is still unknown the caller shows "ตรวจผลอีกครั้ง", which calls retryLast()
// (docs/ux-flows.md §2.4 error table, domain-contract idempotency rules).
import { useCallback, useRef, useState } from 'react';
import { newRequestId, type ApiResult } from '../../../web/api-client/index.ts';

const RESEND_DELAYS_MS = [1000, 2000, 4000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface StaffMutation {
  /** Which action is in flight (null when idle). */
  busy: string | null;
  /** True while resending after an unknown outcome. */
  checking: boolean;
  run: <T>(kind: string, call: (idempotencyKey: string) => Promise<ApiResult<T>>) => Promise<ApiResult<T>>;
  /** Resend the last call with its original key (after OUTCOME_UNKNOWN). */
  retryLast: <T>() => Promise<ApiResult<T> | null>;
}

export function useStaffMutation(): StaffMutation {
  const [busy, setBusy] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const last = useRef<{ kind: string; key: string; call: (k: string) => Promise<ApiResult<unknown>> } | null>(null);
  const inFlight = useRef(false);

  const exec = useCallback(async <T,>(kind: string, key: string, call: (k: string) => Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
    inFlight.current = true;
    setBusy(kind);
    try {
      let r = await call(key);
      for (const delay of RESEND_DELAYS_MS) {
        if (r.ok || r.error.code !== 'OUTCOME_UNKNOWN') break;
        setChecking(true);
        await sleep(delay);
        r = await call(key);
      }
      return r;
    } finally {
      inFlight.current = false;
      setChecking(false);
      setBusy(null);
    }
  }, []);

  const run = useCallback(async <T,>(kind: string, call: (k: string) => Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
    if (inFlight.current) return { ok: false, status: 0, network: false, serverNow: null, error: { code: 'INVALID_STATE', details: { reason: 'BUSY' } } };
    const key = newRequestId();
    last.current = { kind, key, call: call as (k: string) => Promise<ApiResult<unknown>> };
    return exec(kind, key, call);
  }, [exec]);

  const retryLast = useCallback(async <T,>(): Promise<ApiResult<T> | null> => {
    const l = last.current;
    if (!l || inFlight.current) return null;
    return exec(l.kind, l.key, l.call) as Promise<ApiResult<T>>;
  }, [exec]);

  return { busy, checking, run, retryLast };
}
