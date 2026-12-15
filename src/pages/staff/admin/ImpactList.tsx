// ImpactedBookingsList: ACTIVE bookings on a date, with tel: links (H8: bookings are not cancelled automatically).
import { useEffect } from 'react';
import type { StaffBookingView } from '../../../contracts/api-types.ts';
import { Alert, Icon, LoadErrorPanel, Skeleton, useDelayedSkeleton } from '../../../ui/index.ts';
import { staffApi } from '../../../web/api-client/index.ts';
import { formatPhone, formatTimeRange } from '../../../web/format.ts';
import { Link } from '../../../web/router.tsx';
import { useResource } from '../../../web/state/resource.ts';

export function ImpactRows({ bookings }: { bookings: readonly StaffBookingView[] }) {
  return (
    <ul className="ui-list" data-testid="impact-list">
      {[...bookings].sort((a, b) => a.start.localeCompare(b.start) || a.roomId.localeCompare(b.roomId)).map((b) => (
        <li key={b.bookingId} className="ui-list-row">
          <div className="ui-list-row__main">
            <Link to={`/staff/bookings/${b.bookingId}`} className="u-strong u-wrap-any">{b.customerName}</Link>
            <span className="u-small u-muted">{formatTimeRange(b.start, b.end)} · {b.roomName}</span>
          </div>
          <a className="ui-btn ui-btn--secondary" href={`tel:${b.phone}`} aria-label={`โทรหา ${b.customerName} ${formatPhone(b.phone)}`}>
            <Icon name="phone" />
            <span className="u-nowrap u-num">{formatPhone(b.phone)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Loads the impact for one date. `mode` changes the wording (preview before closing vs an already closed day). */
export function ImpactList({ date, mode, onCount }: { date: string; mode: 'preview' | 'closed'; onCount?: (n: number) => void }) {
  const res = useResource(`impact:${date}`, () => staffApi.closedDateImpact(date));
  const showSkeleton = useDelayedSkeleton(res.loading);
  const count = res.data?.affectedBookings.length;
  useEffect(() => {
    if (count !== undefined) onCount?.(count);
  }, [count, onCount]);
  if (res.loading) {
    return <div aria-busy="true">{showSkeleton ? <Skeleton count={2} minHeight="56px" /> : null}<p className="u-sr" role="status">กำลังโหลดการจองในวันนี้…</p></div>;
  }
  if (res.error || !res.data) {
    return <LoadErrorPanel title="โหลดรายการจองในวันนี้ไม่สำเร็จ" onRetry={() => void res.reload()} retrying={res.refreshing} testId="impact-error" />;
  }
  const list = res.data.affectedBookings;
  if (list.length === 0) {
    return <Alert tone="success" role="status" testId="impact-none">{mode === 'preview' ? 'ไม่มีการจองในวันนี้ ปิดได้ทันที' : 'ไม่มีการจองในวันนี้'}</Alert>;
  }
  return (
    <div className="ui-stack ui-stack--sm">
      <Alert tone="warning" role="status" testId="impact-some">
        {mode === 'preview'
          ? `มี ${list.length} การจองในวันนี้ ระบบจะไม่ยกเลิกให้ กรุณาโทรแจ้งลูกค้า`
          : `มี ${list.length} การจองในวันนี้ที่ต้องโทรแจ้งลูกค้า`}
      </Alert>
      <ImpactRows bookings={list} />
    </div>
  );
}
