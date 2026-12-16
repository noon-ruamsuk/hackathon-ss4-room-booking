// Data loading hooks: one fetch shape with loading / error / stale / lastUpdated, optional live refetch (30 s polling as fallback)
// and refetch when the tab regains focus (docs/ux-flows.md §2.1 NFR04, domain-contract §2.9.7).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ApiFail, ApiResult } from '../api-client/index.ts';
import { isLiveConnected, onLiveChange } from './live.ts';

export interface Resource<T> {
  data: T | null;
  error: ApiFail | null;
  /** First load or a reload after the key changed (no data for this key yet). */
  loading: boolean;
  /** A background refresh is running while older data is shown. */
  refreshing: boolean;
  /** The last refresh failed but older data is still shown. */
  stale: boolean;
  /** serverNow of the last successful load. */
  updatedAt: string | null;
  reload: () => Promise<void>;
  /** Replace data locally (after a mutation response) without refetching. */
  setData: (updater: (prev: T | null) => T | null) => void;
}

export const POLL_MS = 30_000;

export function useResource<T extends { serverNow: string }>(
  key: string | null,
  fetcher: () => Promise<ApiResult<T>>,
  opts: { pollMs?: number; refetchOnFocus?: boolean } = {},
): Resource<T> {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: ApiFail | null; refreshing: boolean; stale: boolean; updatedAt: string | null }>({
    key: null, data: null, error: null, refreshing: false, stale: false, updatedAt: null,
  });
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const keyRef = useRef(key);
  keyRef.current = key;
  const seq = useRef(0);

  const load = useCallback(async () => {
    const k = keyRef.current;
    if (k === null) return;
    const mine = ++seq.current;
    setState((s) => (s.key === k ? { ...s, refreshing: true } : { key: k, data: null, error: null, refreshing: true, stale: false, updatedAt: null }));
    const r = await fetcherRef.current();
    if (mine !== seq.current || keyRef.current !== k) return;
    setState((s) => {
      if (r.ok) return { key: k, data: r.data, error: null, refreshing: false, stale: false, updatedAt: r.data.serverNow };
      const hasData = s.key === k && s.data !== null;
      return { key: k, data: hasData ? s.data : null, error: r, refreshing: false, stale: hasData, updatedAt: s.key === k ? s.updatedAt : null };
    });
  }, []);

  useEffect(() => {
    void load();
  }, [key, load]);

  // Polled resources are live data: refetch when the live channel reports a change, and poll only while the
  // channel is down (fallback). A hidden tab skips both; refetchOnFocus catches it up.
  const pollMs = opts.pollMs;
  useEffect(() => {
    if (!pollMs || key === null) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible' && !isLiveConnected()) void load();
    }, pollMs);
    const off = onLiveChange(() => {
      if (document.visibilityState === 'visible') void load();
    });
    return () => {
      clearInterval(id);
      off();
    };
  }, [pollMs, key, load]);

  const refetchOnFocus = opts.refetchOnFocus;
  useEffect(() => {
    if (!refetchOnFocus) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
  }, [refetchOnFocus, load]);

  const setData = useCallback((updater: (prev: T | null) => T | null) => {
    setState((s) => ({ ...s, data: updater(s.data) }));
  }, []);

  const sameKey = state.key === key;
  return {
    data: sameKey ? state.data : null,
    error: sameKey ? state.error : null,
    loading: key !== null && (!sameKey || (state.data === null && state.error === null)),
    refreshing: sameKey && state.refreshing,
    stale: sameKey && state.stale,
    updatedAt: sameKey ? state.updatedAt : null,
    reload: load,
    setData,
  };
}

// ---- online / offline ----
function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}
