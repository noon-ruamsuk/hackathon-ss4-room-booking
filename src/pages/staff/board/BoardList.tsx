// StaffBoard list (< 1024px): bookings sorted by start, grouped "กำลังใช้ห้อง / ถัดไป / ผ่านแล้ว".
// Each row: time, room, name, status badge, a tel link and the next-task button.
import { fromIso } from '../../../domain/index.ts';
import type { StaffBookingView, StaffScheduleResponse } from '../../../contracts/api-types.ts';
import { Badge, Icon, StatusBadge } from '../../../ui/index.ts';
import { SOURCE_LABEL } from '../../../web/copy/messages.th.ts';
import { formatPhone, formatTimeRange } from '../../../web/format.ts';
import { Link } from '../../../web/router.tsx';
import { detailHref, roomLabel } from '../booking/model.ts';
import { boardStatusOf } from './BoardGrid.tsx';
import { QuickConfirmButton, QuickReleaseButton } from './QueuePanel.tsx';

type Group = 'now' | 'next' | 'past';
const GROUP_TITLE: Record<Group, string> = { now: 'กำลังใช้ห้อง', next: 'ถัดไป', past: 'ผ่านแล้ว' };

function groupOf(b: StaffBookingView, now: number): Group {
  if (fromIso(b.endsAt) <= now) return 'past';
  if (fromIso(b.startsAt) <= now) return 'now';
  return 'next';
}

export function BookingRow({ b, serverNow, closed, highlight, onChanged }: {
  b: StaffBookingView;
  serverNow: string;
  closed: boolean;
  highlight: boolean;
  onChanged: (b: StaffBookingView) => void;
}) {
  const status = boardStatusOf(b, serverNow, closed);
  const overdue = status === 'NO_SHOW_ELIGIBLE';
  const canQuickConfirm = !overdue && b.status.lifecycle === 'ACTIVE' && b.status.confirmation === 'UNCONFIRMED' && b.status.approval !== 'PENDING' && b.status.arrival === 'NOT_ARRIVED' && fromIso(b.endsAt) > fromIso(serverNow);
  return (
    <li className={`ui-list-row${highlight ? ' ui-flash' : ''}`} data-testid={`board-row-${b.bookingId}`}>
      <div className="ui-list-row__main">
        <p className="u-strong u-num">{formatTimeRange(b.start, b.end)} · {roomLabel(b)}</p>
        <p className="u-clamp-2 u-wrap-any">{b.customerName}</p>
        <p className="ui-row">
          <StatusBadge status={status} />
          {b.capacityWarning ? <Badge tone="warning" icon="warning">เกินความจุ</Badge> : null}
          <span className="u-small u-muted">{b.partySize} คน · {SOURCE_LABEL[b.source] ?? b.source}</span>
        </p>
      </div>
      <div className="sb-row-actions">
        <a className="ui-link-btn u-nowrap" href={`tel:${b.phone}`} aria-label={`โทรหา ${b.customerName} ${formatPhone(b.phone)}`}>
          <Icon name="phone" /> {formatPhone(b.phone)}
        </a>
        {overdue ? <QuickReleaseButton b={b} serverNow={serverNow} onChanged={onChanged} />
          : canQuickConfirm ? <QuickConfirmButton b={b} onChanged={onChanged} /> : null}
        <Link to={detailHref(b)} className="ui-btn ui-btn--secondary" data-testid={`open-booking-${b.bookingId}`} aria-label={`เปิดรายละเอียด ${b.customerName} ${formatTimeRange(b.start, b.end)}`}>
          เปิดรายละเอียด
        </Link>
      </div>
    </li>
  );
}

export function BoardList({ data, highlightId, onChanged }: {
  data: StaffScheduleResponse;
  highlightId: number | null;
  onChanged: (b: StaffBookingView) => void;
}) {
  const now = fromIso(data.serverNow);
  const closed = data.schedule.closedBy !== null;
  const sorted = [...data.bookings].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.roomId.localeCompare(b.roomId));
  const groups: Group[] = ['now', 'next', 'past'];
  return (
    <div className="ui-stack" data-testid="board-list">
      {groups.map((g) => {
        const items = sorted.filter((b) => groupOf(b, now) === g);
        if (items.length === 0) return null;
        return (
          <section key={g} className="ui-stack ui-stack--sm" aria-labelledby={`board-group-${g}`}>
            <h2 id={`board-group-${g}`} className="sb-group-title">{GROUP_TITLE[g]} ({items.length})</h2>
            <ul className="ui-list">
              {items.map((b) => (
                <BookingRow
                  key={b.bookingId}
                  b={b}
                  serverNow={data.serverNow}
                  closed={closed}
                  highlight={highlightId === b.bookingId}
                  onChanged={onChanged}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
