// Notifications state for the staff area: unread count (live channel + tab focus + SW message; 30 s poll as fallback), tab title
// prefix "(n) ", "new notification" announcement, ?n= deep-link read marking and the logout push hook.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { notificationsApi } from '../../api-client/index.ts';
import { setTitlePrefix, useLocation } from '../../router.tsx';
import { isLiveConnected, onLiveChange } from '../../state/live.ts';
import { POLL_MS } from '../../state/resource.ts';
import { registerLogoutHook, useSession } from '../../state/session.tsx';
import { NOTIF_COPY } from './copy/notifications.th.ts';
import { ensureRegistration, unsubscribeOnLogout } from './push-client.ts';

export interface Unread {
  count: number;
  capped: boolean;
  latestId: number | null;
}

interface NotificationsValue {
  unread: Unread | null;
  /** Text for the feature's polite live region. */
  announcement: string;
  refresh: () => Promise<void>;
  setUnread: (u: { unreadCount: number; unreadCapped: boolean }) => void;
  announce: (text: string) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  pushEnabled: boolean;
}

const Ctx = createContext<NotificationsValue | null>(null);

export function useNotifications(): NotificationsValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useNotifications outside NotificationsProvider');
  return v;
}

/** null when the feature is off for this session (route still reachable by URL). */
export function useNotificationsOptional(): NotificationsValue | null {
  return useContext(Ctx);
}

export function unreadText(u: Unread | null): string {
  if (!u) return '–';
  return u.capped ? '99+' : String(u.count);
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user, features } = useSession();
  const loc = useLocation();
  const [unread, setUnreadState] = useState<Unread | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [panelOpen, setPanelOpen] = useState(false);
  const prev = useRef<Unread | null>(null);
  const active = !!user && !user.mustChangePassword;

  const refresh = useCallback(async () => {
    if (!active) return;
    const r = await notificationsApi.unreadCount();
    if (!r.ok) return; // keep the last number; the bell stays usable
    const next = { count: r.data.unreadCount, capped: r.data.unreadCapped, latestId: r.data.latestId };
    const before = prev.current;
    if (before && next.latestId !== null && (before.latestId === null || next.latestId > before.latestId) && next.count > before.count) {
      setAnnouncement(`มีการแจ้งเตือนใหม่ · ยังไม่อ่าน ${next.capped ? '99+' : next.count} รายการ`);
    }
    prev.current = next;
    setUnreadState(next);
  }, [active]);

  const setUnread = useCallback((u: { unreadCount: number; unreadCapped: boolean }) => {
    setUnreadState((s) => {
      const next = { count: u.unreadCount, capped: u.unreadCapped, latestId: s?.latestId ?? null };
      prev.current = next;
      return next;
    });
  }, []);

  // Refresh on every live change (any tab state: the tab title shows the count), on focus / visibility, and
  // poll every 30 s only while the live channel is down.
  useEffect(() => {
    if (!active) return;
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !isLiveConnected()) void refresh();
    }, POLL_MS);
    const offLive = onLiveChange(() => void refresh());
    const onVis = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      window.clearInterval(id);
      offLive();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
  }, [active, refresh]);

  // The service worker posts {kind:'notification'} when a push arrives: refresh at once.
  useEffect(() => {
    if (!active || !('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      if ((e.data as { kind?: string } | null)?.kind === 'notification') void refresh();
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, [active, refresh]);

  // Register the SW only in the staff area after login, and unsubscribe this device before logout.
  useEffect(() => {
    if (!active || !features.push) return;
    void ensureRegistration();
    return registerLogoutHook(unsubscribeOnLogout);
  }, [active, features.push]);

  // Pages opened from a push click carry ?n={notificationId}: mark it read.
  const n = Number(loc.query.get('n') ?? '');
  useEffect(() => {
    if (!active || !Number.isInteger(n) || n <= 0) return;
    void notificationsApi.markRead({ ids: [n] }).then((r) => {
      if (r.ok) setUnread(r.data);
    });
  }, [active, n, setUnread]);

  // Tab title "(n) ตารางห้อง – จองห้องประชุม"; only changes when the number changes.
  useEffect(() => {
    if (!unread || unread.count === 0) setTitlePrefix('');
    else setTitlePrefix(`(${unread.capped ? '99+' : unread.count}) `);
  }, [unread]);
  useEffect(() => () => setTitlePrefix(''), []);

  const value = useMemo<NotificationsValue>(() => ({
    unread, announcement, refresh, setUnread, announce: setAnnouncement, panelOpen, setPanelOpen, pushEnabled: features.push,
  }), [unread, announcement, refresh, setUnread, panelOpen, features.push]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <p className="u-sr" aria-live="polite" data-testid="notif-live">{announcement}</p>
    </Ctx.Provider>
  );
}

export { NOTIF_COPY };
