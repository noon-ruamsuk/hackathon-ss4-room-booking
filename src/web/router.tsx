// Minimal history router (no react-router dependency). Routes are data (src/web/routes.tsx).
// After an in-app navigation, focus moves to the page h1 and document.title follows the route.
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react';

const NAV_EVENT = 'app:navigate';
let navigationCount = 0;

function subscribe(cb: () => void): () => void {
  window.addEventListener('popstate', cb);
  window.addEventListener(NAV_EVENT, cb);
  return () => {
    window.removeEventListener('popstate', cb);
    window.removeEventListener(NAV_EVENT, cb);
  };
}
const snapshot = () => window.location.pathname + window.location.search;

export interface Location {
  pathname: string;
  search: string;
  query: URLSearchParams;
  /** Increments on every in-app navigation (0 on first load). */
  navigation: number;
}

export function useLocation(): Location {
  const href = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => {
    const url = new URL(href, window.location.origin);
    return { pathname: url.pathname, search: url.search, query: url.searchParams, navigation: navigationCount };
  }, [href]);
}

export function navigate(to: string, opts: { replace?: boolean | undefined; keepFocus?: boolean | undefined } = {}): void {
  const current = snapshot();
  if (to === current && !opts.replace) return;
  if (opts.replace) window.history.replaceState({ keepFocus: !!opts.keepFocus }, '', to);
  else window.history.pushState({ keepFocus: !!opts.keepFocus }, '', to);
  if (!opts.keepFocus) navigationCount += 1;
  window.dispatchEvent(new Event(NAV_EVENT));
}

/** Update query params in place (replace by default so picker changes do not flood history). */
export function useQueryState(): [URLSearchParams, (patch: Record<string, string | null>, opts?: { push?: boolean }) => void] {
  const loc = useLocation();
  const set = useCallback((patch: Record<string, string | null>, opts?: { push?: boolean }) => {
    const q = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') q.delete(k);
      else q.set(k, v);
    }
    const qs = q.toString();
    navigate(`${window.location.pathname}${qs ? `?${qs}` : ''}`, { replace: !opts?.push, keepFocus: true });
  }, []);
  return [loc.query, set];
}

export function Link({ to, replace, children, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string; replace?: boolean | undefined; children: ReactNode }) {
  function handle(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to, { replace });
  }
  return <a {...rest} href={to} onClick={handle}>{children}</a>;
}

// ---- route matching ----

export type Params = Record<string, string>;

export function matchPath(pattern: string, pathname: string): Params | null {
  const p = pattern.split('/').filter(Boolean);
  const s = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Params = {};
  for (let i = 0; i < p.length; i++) {
    const seg = p[i] as string;
    const val = s[i] as string;
    if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(val);
    else if (seg !== val) return null;
  }
  return params;
}

export const ParamsContext = createContext<Params>({});
export function useParams(): Params {
  return useContext(ParamsContext);
}

/** Sets document.title ("{title} – จองห้องประชุม"). A feature may prefix it (e.g. unread count). */
let titlePrefix = '';
let currentTitle = '';
function applyTitle() {
  document.title = `${titlePrefix}${currentTitle} – จองห้องประชุม`;
}
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    currentTitle = title;
    applyTitle();
  }, [title]);
}
export function setTitlePrefix(prefix: string): void {
  if (prefix === titlePrefix) return;
  titlePrefix = prefix;
  applyTitle();
}

/** After an in-app navigation, focus the page h1 ([data-page-title]) once it exists. */
export function focusPageTitle(): void {
  let tries = 0;
  const tick = () => {
    const h1 = document.querySelector<HTMLElement>('[data-page-title]');
    if (h1) h1.focus();
    else if (tries++ < 40) setTimeout(tick, 50);
  };
  requestAnimationFrame(tick);
}
