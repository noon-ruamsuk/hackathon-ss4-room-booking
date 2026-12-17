// Staff session state (docs/domain-contract.md "ระบบสมาชิก"). Loads GET /api/staff/session once,
// exposes login/logout, and reacts to a 401 anywhere on /api/staff/* by sending the user to the login page
// with "หมดเวลาใช้งาน" and a ?next= back to the page they were on.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { FeatureFlags, SessionResponse, SessionUser } from '../../contracts/api-types.ts';
import { onUnauthenticated, sessionApi, type ApiResult } from '../api-client/index.ts';
import { navigate } from '../router.tsx';

export type SessionStatus = 'loading' | 'anonymous' | 'authenticated' | 'error';

/** Hooks a feature may register to run before logout (e.g. push unsubscribe, §2.9.9). Core never names features. */
type LogoutHook = () => Promise<void>;
const logoutHooks = new Set<LogoutHook>();
export function registerLogoutHook(fn: LogoutHook): () => void {
  logoutHooks.add(fn);
  return () => logoutHooks.delete(fn);
}

interface SessionValue {
  status: SessionStatus;
  user: SessionUser | null;
  features: FeatureFlags;
  /** Set when the session ended while in use; the login page shows it once. */
  expired: boolean;
  refresh: () => Promise<void>;
  login: (username: string, password: string) => Promise<ApiResult<SessionResponse>>;
  logout: () => Promise<void>;
  markPasswordChanged: () => void;
}

const NO_FEATURES: FeatureFlags = { notifications: false, push: false, live: false, activityLog: false };
const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [features, setFeatures] = useState<FeatureFlags>(NO_FEATURES);
  const [expired, setExpired] = useState(false);

  const refresh = useCallback(async () => {
    const r = await sessionApi.get();
    if (r.ok) {
      setUser(r.data.user);
      setFeatures(r.data.features ?? NO_FEATURES);
      setStatus('authenticated');
    } else if (r.status === 401) {
      setUser(null);
      setStatus('anonymous');
    } else {
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (!window.location.pathname.startsWith('/staff')) {
      setStatus('anonymous');
      return;
    }
    void refresh();
  }, [refresh]);

  useEffect(() => onUnauthenticated(() => {
    setUser(null);
    setStatus('anonymous');
    setExpired(true);
    const here = window.location.pathname + window.location.search;
    if (!window.location.pathname.startsWith('/staff/login')) navigate(`/staff/login?next=${encodeURIComponent(here)}`, { replace: true });
  }), []);

  const login = useCallback(async (username: string, password: string) => {
    const r = await sessionApi.login({ username, password });
    if (r.ok) {
      setUser(r.data.user);
      setFeatures(r.data.features ?? NO_FEATURES);
      setStatus('authenticated');
      setExpired(false);
    }
    return r;
  }, []);

  const logout = useCallback(async () => {
    for (const hook of logoutHooks) {
      try {
        await hook();
      } catch {
        // a failing feature hook must not block logout
      }
    }
    await sessionApi.logout();
    setUser(null);
    setStatus('anonymous');
    navigate('/staff/login', { replace: true });
  }, []);

  const markPasswordChanged = useCallback(() => {
    setUser((u) => (u ? { ...u, mustChangePassword: false } : u));
  }, []);

  const value = useMemo<SessionValue>(
    () => ({ status, user, features, expired, refresh, login, logout, markPasswordChanged }),
    [status, user, features, expired, refresh, login, logout, markPasswordChanged],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
