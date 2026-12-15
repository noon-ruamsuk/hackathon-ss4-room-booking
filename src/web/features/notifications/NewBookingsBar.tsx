// "มีการจองใหม่ n รายการ · ดู" (ux-flows §2.4): a floating bar over the board that appears when a poll brings
// notifications of a type marked `newBookingBar` that arrived after the board was opened. It does not push the
// page content. "ดู" marks them read and opens the newest booking; × hides the bar until the next new one.
// Plugs in as the feature's PageOverlay; it reads only the feature's own state and API.
import { useEffect, useRef, useState } from 'react';
import './notifications.css';
import { Button, Icon } from '../../../ui/index.ts';
import type { NotificationView } from '../../../contracts/api-types.ts';
import { notificationsApi } from '../../api-client/index.ts';
import { navigate, useLocation } from '../../router.tsx';
import { NEW_BAR, targetUrl, typeUi } from './copy/notifications.th.ts';
import { useNotificationsOptional } from './state.tsx';

const BOARD_PATH = '/staff';

export function NewBookingsBar() {
  const ctx = useNotificationsOptional();
  const loc = useLocation();
  const latestId = ctx?.unread?.latestId ?? null;
  const loaded = ctx?.unread != null;
  // Everything up to this id was there when the board opened (or was already shown / dismissed).
  const baseline = useRef<number | null>(null);
  const [fresh, setFresh] = useState<NotificationView[]>([]);

  useEffect(() => {
    if (!loaded) return;
    if (baseline.current === null) {
      baseline.current = latestId ?? 0;
      return;
    }
    if (latestId === null || latestId <= baseline.current) return;
    const since = baseline.current;
    let live = true;
    void notificationsApi.list(undefined, 20).then((r) => {
      if (!live || !r.ok) return;
      setFresh(r.data.items.filter((x) => x.notificationId > since && !x.read && typeUi(x.type).newBookingBar && x.bookingId !== null));
    });
    return () => {
      live = false;
    };
  }, [loaded, latestId]);

  if (loc.pathname !== BOARD_PATH || fresh.length === 0 || !ctx) return null;
  const n = fresh.length;
  const newest = fresh[0] as NotificationView;

  function settle() {
    baseline.current = Math.max(baseline.current ?? 0, ...fresh.map((x) => x.notificationId));
    setFresh([]);
  }

  return (
    <div className="notif-newbar" data-testid="new-bookings-bar">
      <div className="ui-toast notif-newbar__inner">
        <Icon name="globe" />
        <span className="ui-toast__text u-strong" data-testid="new-bookings-text">{NEW_BAR.text(n)}</span>
        <Button
          variant="secondary"
          aria-label={NEW_BAR.viewLabel(n)}
          data-testid="new-bookings-view"
          onClick={() => {
            const ids = fresh.map((x) => x.notificationId);
            settle();
            void notificationsApi.markRead({ ids }).then((r) => {
              if (r.ok) ctx.setUnread(r.data);
            });
            navigate(targetUrl(newest));
          }}
        >
          {NEW_BAR.view}
        </Button>
        <Button variant="tertiary" icon="close" iconOnly aria-label={NEW_BAR.dismiss} data-testid="new-bookings-dismiss" onClick={settle} />
      </div>
    </div>
  );
}
