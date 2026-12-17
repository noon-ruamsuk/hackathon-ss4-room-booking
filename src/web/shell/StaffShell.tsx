// Staff shell: session guard, forced password change, header (nav, feature items, account menu),
// offline banner and <main>. Layout + wiring only; features plug in through STAFF_FEATURES.
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import './shell.css';
import { Button, Icon, OfflineBanner, PageTitle, type IconName } from '../../ui/index.ts';
import { COPY, ROLE_LABEL } from '../copy/messages.th.ts';
import { STAFF_FEATURES } from '../features/index.ts';
import { Link, navigate, useLocation } from '../router.tsx';
import type { RouteDef } from '../routes.tsx';
import { startLive } from '../state/live.ts';
import { useOnline } from '../state/resource.ts';
import { useSession } from '../state/session.tsx';

const NAV: readonly { to: string; label: string; icon: IconName; ownerOnly?: boolean; match: (p: string) => boolean }[] = [
  { to: '/staff', label: 'ตารางห้อง', icon: 'grid', match: (p) => p === '/staff' || p.startsWith('/staff/bookings') },
  { to: '/staff/queues', label: 'งานรอติดตาม', icon: 'list', match: (p) => p === '/staff/queues' },
  { to: '/staff/closed-dates', label: 'วันปิดร้าน', icon: 'calendarX', match: (p) => p === '/staff/closed-dates' },
  { to: '/staff/users', label: 'บัญชีพนักงาน', icon: 'users', ownerOnly: true, match: (p) => p === '/staff/users' },
];

type NavItem = { to: string; label: string; icon: IconName; current: boolean };

/** Closes a popover on Escape (focus back to its button) and on a pointer down outside it. */
function useDismiss(open: boolean, close: () => void, btn: RefObject<HTMLButtonElement | null>, panel: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        btn.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open, close, btn, panel]);
}

function AccountBody({ onNavigate }: { onNavigate: () => void }) {
  const { user, logout } = useSession();
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  const role = ROLE_LABEL[user.role] ?? user.role;
  return (
    <div className="ui-stack ui-stack--sm staff-account__body">
      <p className="u-strong u-wrap-any">{user.displayName}</p>
      <p className="u-small u-muted">{role} · {user.username}</p>
      <Link to="/staff/password" className="ui-link-btn" onClick={onNavigate}>เปลี่ยนรหัสผ่าน</Link>
      <Button
        variant="secondary"
        icon="logout"
        loading={busy}
        loadingLabel="กำลังออกจากระบบ…"
        data-testid="logout"
        onClick={async () => {
          setBusy(true);
          await logout();
        }}
      >
        ออกจากระบบ
      </Button>
    </div>
  );
}

/** Wide screens (>= 1024px): the side navigation with the brand and the page links (with icons). */
function SideNav({ items }: { items: readonly NavItem[] }) {
  return (
    <aside className="ui-sidenav staff-sidebar staff-wide-only u-on-inverse" aria-label="แถบนำทาง">
      <Link to="/staff" className="ui-brand">
        <span className="ui-brand__mark" aria-hidden="true"><Icon name="calendar" size={22} /></span>
        {COPY.appName} · ร้าน
      </Link>
      {items.length ? (
        <nav aria-label="เมนูร้าน" className="ui-sidenav__section">
          <span className="ui-sidenav__caption" aria-hidden="true">เมนู</span>
          {items.map((n) => (
            <Link key={n.to} to={n.to} className="ui-sidenav__link" aria-current={n.current ? 'page' : undefined}>
              <Icon name={n.icon} />
              {n.label}
            </Link>
          ))}
        </nav>
      ) : null}
    </aside>
  );
}

/** Wide screens (>= 1024px): the account button with name and role. */
function AccountMenu({ className }: { className?: string }) {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, btn, menu);
  if (!user) return null;
  const role = ROLE_LABEL[user.role] ?? user.role;
  return (
    <div className={`staff-account ${className ?? ''}`}>
      <button
        ref={btn}
        type="button"
        className="ui-btn ui-btn--on-inverse staff-account__btn"
        aria-expanded={open}
        aria-controls="account-menu"
        data-testid="account-menu-button"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="user" />
        <span className="u-sr">บัญชี </span>
        {/* Full name in the DOM, cut with "…" by CSS (20ch): the accessible name contains the visible text. */}
        <span className="u-ellipsis staff-account__name">{user.displayName}</span>
        <span className="u-nowrap">· {role}</span>
      </button>
      {open ? (
        <div ref={menu} id="account-menu" className="ui-popover staff-account__menu" role="group" aria-label="เมนูบัญชี">
          <AccountBody onNavigate={close} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Narrow screens (< 1024px): one "เมนู" button holds the page links and the account, so the header stays one row
 * (brand · feature items · เมนู) instead of wrapping to three rows at 390px.
 */
function CompactMenu({ items, className }: { items: readonly NavItem[]; className?: string }) {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, btn, panel);
  if (!user) return null;
  const current = items.find((i) => i.current);
  return (
    <div className={`staff-account ${className ?? ''}`}>
      <button
        ref={btn}
        type="button"
        className="ui-btn ui-btn--on-inverse"
        aria-expanded={open}
        aria-controls="staff-menu"
        aria-label={current ? `เมนู · อยู่ที่ ${current.label}` : 'เมนู'}
        data-testid="staff-menu-button"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="menu" />
        <span className="staff-menu__label">เมนู</span>
      </button>
      {open ? (
        <div ref={panel} id="staff-menu" className="ui-popover staff-menu" role="group" aria-label="เมนูร้าน">
          <div className="ui-row staff-menu__head">
            <p className="u-strong">เมนู</p>
            <Button variant="secondary" icon="close" onClick={() => { close(); btn.current?.focus(); }} data-testid="staff-menu-close">ปิด</Button>
          </div>
          <nav aria-label="เมนูร้าน" className="staff-menu__nav">
            {items.map((n) => (
              <Link key={n.to} to={n.to} className="ui-nav__link staff-menu__link" aria-current={n.current ? 'page' : undefined} onClick={close}>{n.label}</Link>
            ))}
          </nav>
          <AccountBody onNavigate={close} />
        </div>
      ) : null}
    </div>
  );
}

function OwnerOnlyPage() {
  return (
    <div className="ui-stack" data-testid="owner-only">
      <PageTitle>หน้านี้ใช้ได้เฉพาะเจ้าของร้าน</PageTitle>
      <p>บัญชีพนักงานเปิดหน้านี้ไม่ได้ ถ้าต้องการเปลี่ยนแปลง กรุณาแจ้งเจ้าของร้าน</p>
      <Link to="/staff" className="ui-btn ui-btn--primary">กลับไปตารางห้อง</Link>
    </div>
  );
}

export function StaffShell({ route, children }: { route: RouteDef; children: ReactNode }) {
  const session = useSession();
  const loc = useLocation();
  const online = useOnline();
  const { status, user, features } = session;

  useEffect(() => {
    if (status === 'anonymous' && !route.public) {
      const here = loc.pathname + loc.search;
      navigate(`/staff/login?next=${encodeURIComponent(here)}`, { replace: true });
    }
    if (status === 'authenticated' && user?.mustChangePassword && route.pattern !== '/staff/password') {
      navigate(`/staff/password?next=${encodeURIComponent(loc.pathname + loc.search)}`, { replace: true });
    }
  }, [status, user, route, loc.pathname, loc.search]);

  // Realtime channel for every staff page once the session is usable (not while a password change is forced).
  const liveReady = status === 'authenticated' && !!user && !user.mustChangePassword && features.live;
  useEffect(() => (liveReady ? startLive() : undefined), [liveReady]);

  const active = STAFF_FEATURES.filter((f) => status === 'authenticated' && f.enabled(features));
  const ready = route.public || (status === 'authenticated' && (!user?.mustChangePassword || route.pattern === '/staff/password'));
  const navItems: NavItem[] = [
    ...NAV.filter((n) => !n.ownerOnly || user?.role === 'OWNER').map((n) => ({ to: n.to, label: n.label, icon: n.icon, current: n.match(loc.pathname) })),
    ...active.flatMap((f) => f.navLinks ?? []).map((n) => ({ to: n.to, label: n.label, icon: n.icon ?? ('settings' as IconName), current: loc.pathname === n.to })),
  ];

  let body: ReactNode;
  if (!ready) body = <div aria-busy="true" className="ui-stack"><p className="u-sr" role="status">กำลังตรวจสอบการเข้าสู่ระบบ…</p></div>;
  else if (route.ownerOnly && user?.role !== 'OWNER') body = <OwnerOnlyPage />;
  else body = children;

  const header = route.bare ? (
    <header className="ui-header ui-header--inverse u-on-inverse">
      <div className="ui-header__inner">
        <span className="ui-brand"><Icon name="calendar" size={28} />{COPY.appName} · ร้าน</span>
        {status === 'authenticated' && route.pattern === '/staff/password' ? <AccountMenu /> : null}
      </div>
    </header>
  ) : (
    <header className="ui-header ui-header--inverse ui-header--adaptive u-on-inverse staff-topbar">
      <div className="ui-header__inner">
        <Link to="/staff" className="ui-brand staff-narrow-only"><Icon name="calendar" size={28} />{COPY.appName} · ร้าน</Link>
        <div className="ui-row staff-header__right">
          {ready ? active.map((f) => (f.HeaderItem ? <f.HeaderItem key={f.id} /> : null)) : null}
          <AccountMenu className="staff-wide-only" />
          {ready ? <CompactMenu items={navItems} className="staff-narrow-only" /> : null}
        </div>
      </div>
    </header>
  );

  const content = (
    <>
      <a className="ui-skip" href="#main">ข้ามไปเนื้อหาหลัก</a>
      {route.bare ? null : <SideNav items={ready ? navItems : []} />}
      {header}
      <main id="main" className="ui-page staff-main">
        {!online ? <OfflineBanner text={COPY.offlineStaff} /> : null}
        {ready ? active.map((f) => (f.PageOverlay ? <f.PageOverlay key={f.id} /> : null)) : null}
        {body}
      </main>
    </>
  );

  // Feature providers wrap the whole staff area (header item + pages share state).
  return active.reduceRight<ReactNode>((acc, f) => (f.Provider ? <f.Provider key={f.id}>{acc}</f.Provider> : <Fragment key={f.id}>{acc}</Fragment>), content);
}
