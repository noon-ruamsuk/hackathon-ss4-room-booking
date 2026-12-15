// Customer shell: skip link, header (brand + opening hours + shop phone), <main>. Layout only.
import type { ReactNode } from 'react';
import { Icon } from '../../ui/index.ts';
import { COPY } from '../copy/messages.th.ts';
import { Link } from '../router.tsx';
import { MetaProvider, useMeta } from '../state/meta.tsx';

function ShopLine() {
  const meta = useMeta();
  const c = meta.data?.shopContact;
  return (
    <span className="u-small u-muted" data-testid="shop-contact">
      เปิด จ.–ส. 08:00–20:00 น.
      {c ? <> · โทร <span className="u-nowrap">{c.phone}{c.isSample ? ` ${COPY.sample}` : ''}</span></> : null}
    </span>
  );
}

export function CustomerShell({ children }: { children: ReactNode }) {
  return (
    <MetaProvider>
      <a className="ui-skip" href="#main">ข้ามไปเนื้อหาหลัก</a>
      <header className="ui-header">
        <div className="ui-header__inner">
          <Link to="/book" className="ui-brand">
            <span className="ui-brand__icon"><Icon name="calendar" size={28} /></span>
            {COPY.appName}
          </Link>
          <ShopLine />
        </div>
      </header>
      <main id="main" className="ui-page">
        {children}
      </main>
    </MetaProvider>
  );
}
