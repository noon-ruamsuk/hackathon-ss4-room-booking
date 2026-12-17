// Customer shell: skip link, header (brand + opening hours + shop phone), <main>. Layout only.
import type { ReactNode } from 'react';
import { Icon } from '../../ui/index.ts';
import { COPY } from '../copy/messages.th.ts';
import { Link, useLocation } from '../router.tsx';
import { MetaProvider, useMeta } from '../state/meta.tsx';

function ShopLine() {
  const meta = useMeta();
  const c = meta.data?.shopContact;
  return (
    <span className="u-small u-muted cust-header__shop" data-testid="shop-contact">
      <span className="u-nowrap">เปิด จ.–ส. 08:00–20:00 น.</span>
      {c ? <> · <span className="u-nowrap">โทร</span> <span className="u-nowrap">{c.phone}{c.isSample ? ` ${COPY.sample}` : ''}</span></> : null}
    </span>
  );
}

export function CustomerShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const on = (prefix: string) => (pathname === prefix || pathname.startsWith(`${prefix}/`) ? 'page' : undefined);
  return (
    <MetaProvider>
      <a className="ui-skip" href="#main">ข้ามไปเนื้อหาหลัก</a>
      <header className="ui-header cust-header">
        <div className="ui-header__inner">
          <Link to="/book" className="ui-brand">
            <span className="ui-brand__icon"><Icon name="calendar" size={28} /></span>
            {COPY.appName}
          </Link>
          <nav aria-label="เมนูลูกค้า" className="ui-nav">
            <Link to="/book" className="ui-nav__link" aria-current={on('/book')} data-testid="nav-book">จองห้อง</Link>
            <Link to="/status" className="ui-nav__link" aria-current={on('/status')} data-testid="nav-status">ตรวจสถานะ</Link>
          </nav>
          <ShopLine />
        </div>
      </header>
      <main id="main" className="ui-page">
        {children}
      </main>
    </MetaProvider>
  );
}
