// BellButton + NotificationPanel (ux-flows §2.4). The panel is a non-modal role=dialog placed right after
// the bell in the DOM (Popover: 380px under the header >= 600px, full-screen sheet below).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Icon, LoadErrorPanel, Popover, SegmentedToggle, Skeleton, useDelayedSkeleton } from '../../../ui/index.ts';
import { fromIso, todayOf, type IsoInstant } from '../../../domain/index.ts';
import type { NotificationView } from '../../../contracts/api-types.ts';
import { notificationsApi, type ApiFail } from '../../api-client/index.ts';
import { formatInstant, formatRelative } from '../../format.ts';
import { Link, navigate } from '../../router.tsx';
import { NOTIF_COPY, bellSummary, targetUrl, typeUi } from './copy/notifications.th.ts';
import { PushCard } from './PushCard.tsx';
import { unreadText, useNotifications } from './state.tsx';
import '../../../ui/notif-kit.css';

const PANEL_ID = 'notif-panel';
const DISMISS_KEY = 'ss4.pushCardDismissed';

export function BellButton() {
  const n = useNotifications();
  const btn = useRef<HTMLButtonElement>(null);
  const label = NOTIF_COPY.bellLabel(n.unread ? n.unread.count : null, n.unread?.capped ?? false);
  const close = useCallback(() => n.setPanelOpen(false), [n]);
  return (
    <div className="notif-bell">
      <button
        ref={btn}
        type="button"
        className="ui-btn ui-btn--icon ui-btn--on-inverse notif-bell__btn"
        aria-label={label}
        aria-expanded={n.panelOpen}
        aria-controls={PANEL_ID}
        data-testid="bell-button"
        onClick={() => n.setPanelOpen(!n.panelOpen)}
      >
        <Icon name="bell" size={24} />
        {n.unread && n.unread.count > 0 ? <span className="ui-count notif-bell__count" aria-hidden="true" data-testid="bell-count">{unreadText(n.unread)}</span> : null}
      </button>
      <Popover open={n.panelOpen} onClose={close} triggerRef={btn} id={PANEL_ID} labelledBy="notif-panel-title" testId="notif-panel">
        <NotificationPanel onClose={() => { close(); btn.current?.focus(); }} onNavigate={close} />
      </Popover>
    </div>
  );
}

type Filter = 'all' | 'unread';

function NotificationPanel({ onClose, onNavigate }: { onClose: () => void; onNavigate: () => void }) {
  const ctx = useNotifications();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [items, setItems] = useState<NotificationView[] | null>(null);
  const [serverNow, setServerNow] = useState<IsoInstant | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [error, setError] = useState<ApiFail | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [marking, setMarking] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [showPushCard, setShowPushCard] = useState(() => window.localStorage.getItem(DISMISS_KEY) !== '1');
  const showSkeleton = useDelayedSkeleton(items === null && error === null);

  const load = useCallback(async (more: number | null) => {
    if (more) setLoadingMore(true);
    const r = await notificationsApi.list(more ?? undefined);
    setLoadingMore(false);
    if (!r.ok) {
      setError(r);
      return;
    }
    setError(null);
    setServerNow(r.data.serverNow);
    setItems((prev) => (more && prev ? [...prev, ...r.data.items] : r.data.items));
    setCursor(r.data.nextCursor);
    ctx.setUnread(r.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ctx.setUnread is stable
  }, []);

  useEffect(() => {
    void load(null);
    titleRef.current?.focus();
  }, [load]);

  async function markAll() {
    const top = items?.[0];
    if (!top) return;
    const count = ctx.unread?.count ?? 0;
    setMarking(true);
    const r = await notificationsApi.markRead({ all: true, upToId: top.notificationId });
    setMarking(false);
    if (!r.ok) {
      ctx.announce('ทำเครื่องหมายอ่านแล้วไม่สำเร็จ กรุณาลองอีกครั้ง');
      return;
    }
    ctx.setUnread(r.data);
    setItems((prev) => prev?.map((x) => ({ ...x, read: true })) ?? prev);
    ctx.announce(NOTIF_COPY.markedAll(count));
    titleRef.current?.focus();
  }

  function open(item: NotificationView) {
    if (!item.read) {
      void notificationsApi.markRead({ ids: [item.notificationId] }).then((r) => {
        if (r.ok) ctx.setUnread(r.data);
      });
    }
    onNavigate();
    navigate(targetUrl(item));
  }

  const unreadCount = ctx.unread?.count ?? 0;
  const visible = (items ?? []).filter((x) => filter === 'all' || !x.read);
  const today = serverNow ? todayOf(fromIso(serverNow)) : null;
  const groups: { title: string; list: NotificationView[] }[] = [
    { title: NOTIF_COPY.today, list: [] },
    { title: NOTIF_COPY.earlier, list: [] },
  ];
  for (const x of visible) {
    const day = todayOf(fromIso(x.createdAt));
    (day === today ? groups[0] : groups[1])?.list.push(x);
  }
  if (filter === 'unread') {
    for (const g of groups) g.list.sort((a, b) => Number(typeUi(b.type).urgent) - Number(typeUi(a.type).urgent) || b.notificationId - a.notificationId);
  }

  return (
    <div className="notif-panel">
      <div className="notif-panel__head">
        <h2 id="notif-panel-title" ref={titleRef} tabIndex={-1} className="notif-panel__title">{NOTIF_COPY.panelTitle}</h2>
        {unreadCount > 0 && items && items.length > 0 ? (
          <Button variant="tertiary" loading={marking} loadingLabel="กำลังบันทึก…" onClick={markAll} data-testid="notif-mark-all">{NOTIF_COPY.markAll}</Button>
        ) : null}
        <Button variant="tertiary" iconOnly icon="close" aria-label="ปิดการแจ้งเตือน" onClick={onClose} data-testid="notif-close" />
      </div>
      <div className="notif-panel__body">
        {ctx.pushEnabled && showPushCard ? (
          <PushCard placement="panel" onDismiss={() => { window.localStorage.setItem(DISMISS_KEY, '1'); setShowPushCard(false); titleRef.current?.focus(); }} />
        ) : null}
        <SegmentedToggle<Filter>
          label="ตัวกรองการแจ้งเตือน"
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'all', label: NOTIF_COPY.filterAll, testId: 'notif-filter-all' },
            { value: 'unread', label: NOTIF_COPY.filterUnread(unreadText(ctx.unread)), testId: 'notif-filter-unread' },
          ]}
        />
        {error && !items ? (
          <LoadErrorPanel title={NOTIF_COPY.loadError} onRetry={() => { setError(null); void load(null); }} testId="notif-load-error" />
        ) : items === null ? (
          <div aria-busy="true">{showSkeleton ? <Skeleton count={3} minHeight="64px" /> : null}<p className="u-sr" role="status">กำลังโหลดการแจ้งเตือน…</p></div>
        ) : visible.length === 0 ? (
          <p className="u-muted notif-panel__empty" data-testid="notif-empty">{filter === 'unread' ? NOTIF_COPY.emptyUnread : NOTIF_COPY.empty}</p>
        ) : (
          groups.filter((g) => g.list.length > 0).map((g) => (
            <section key={g.title} aria-label={g.title} className="ui-stack ui-stack--sm">
              <h3 className="u-small u-muted">{g.title}</h3>
              <ul className="notif-list">
                {g.list.map((x) => <NotificationItem key={x.notificationId} item={x} serverNow={serverNow} onOpen={() => open(x)} />)}
              </ul>
            </section>
          ))
        )}
        {cursor && items ? (
          <Button variant="secondary" fullWidth loading={loadingMore} loadingLabel="กำลังโหลด…" onClick={() => void load(cursor)} data-testid="notif-load-more">{NOTIF_COPY.loadMore}</Button>
        ) : null}
        {error && items ? <p role="alert" className="ui-field__error">{NOTIF_COPY.loadError}</p> : null}
      </div>
      <div className="notif-panel__foot">
        <Link to="/staff/settings/notifications" className="ui-link-btn" onClick={onNavigate} data-testid="notif-settings-link">
          <Icon name="settings" />{NOTIF_COPY.settingsLink}
        </Link>
      </div>
    </div>
  );
}

function NotificationItem({ item, serverNow, onOpen }: { item: NotificationView; serverNow: IsoInstant | null; onOpen: () => void }) {
  const ui = typeUi(item.type);
  const summary = bellSummary(item);
  const urgent = ui.urgent && !item.read;
  // The accessible name is the visible text plus a screen-reader-only tail (full time, unread), so it starts with
  // what sighted voice-control users read on screen (WCAG 2.5.3 Label in Name).
  const srTail = [formatInstant(item.createdAt), item.read ? '' : NOTIF_COPY.unread].filter(Boolean).join(' ');
  return (
    <li>
      <button
        type="button"
        className="notif-item"
        data-read={item.read ? 'true' : 'false'}
        data-urgent={urgent ? 'true' : 'false'}
        data-testid={`notif-item-${item.notificationId}`}
        onClick={onOpen}
      >
        <span className="notif-item__icon" aria-hidden="true"><Icon name={ui.icon} /></span>
        <span className="notif-item__text">
          <span className="notif-item__label">
            {!item.read ? <span className="notif-item__dot" aria-hidden="true" /> : null}
            {ui.label}
            {urgent ? <span className="ui-badge" data-tone="warning">{NOTIF_COPY.urgent}</span> : null}
          </span>
          {summary ? <span className="notif-item__summary u-clamp-2 u-wrap-any">{summary}</span> : null}
          <span className="u-small u-muted">{serverNow ? formatRelative(item.createdAt, serverNow) : formatInstant(item.createdAt)}</span>
          <span className="u-sr"> · {srTail}</span>
        </span>
      </button>
    </li>
  );
}
