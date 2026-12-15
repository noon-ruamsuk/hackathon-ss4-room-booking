// Booking history: who did what and when, notice class, and before/after values (docs/ux-flows.md §2.4).
import type { BookingChange, BookingEventView } from '../../../contracts/api-types.ts';
import { Badge, STATUS_PRESENTATION } from '../../../ui/index.ts';
import { CANCEL_REASON_LABEL, EVENT_LABEL, NOTICE_LABEL, RELEASE_REASON_LABEL } from '../../../web/copy/messages.th.ts';
import { formatDate, formatInstant, formatTimeRange } from '../../../web/format.ts';

function changeText(c: BookingChange): string {
  return `ห้อง ${c.roomId} · ${formatDate(c.date)} ${formatTimeRange(c.start, c.end)}`;
}

function actorText(e: BookingEventView): string {
  if (e.actor.staff) return e.actor.staff.displayName;
  if (e.actor.type === 'CUSTOMER_WEB') return 'ลูกค้า (เว็บ)';
  return 'ระบบ';
}

export function HistoryTimeline({ events, headingId }: { events: readonly BookingEventView[]; headingId: string }) {
  const sorted = [...events].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt) || b.eventId - a.eventId);
  if (sorted.length === 0) return <p className="u-muted">ยังไม่มีประวัติ</p>;
  return (
    <ol className="ui-list sb-history" aria-labelledby={headingId} data-testid="history">
      {sorted.map((e) => {
        const reason = e.reasonCode ? (e.action === 'RELEASED_NO_SHOW' ? RELEASE_REASON_LABEL[e.reasonCode] : CANCEL_REASON_LABEL[e.reasonCode]) ?? e.reasonCode : null;
        return (
          <li key={e.eventId} className="ui-list-row" data-testid={`history-${e.eventId}`}>
            <div className="ui-list-row__main">
              <p className="ui-row">
                <span className="u-strong">{EVENT_LABEL[e.action] ?? e.action}</span>
                {e.noticeClass === 'SHORT_NOTICE' ? <Badge tone={STATUS_PRESENTATION.SHORT_NOTICE.tone} icon={STATUS_PRESENTATION.SHORT_NOTICE.icon}>{NOTICE_LABEL['SHORT_NOTICE']}</Badge> : null}
                {e.noticeClass === 'NORMAL' ? <Badge tone="neutral">{NOTICE_LABEL['NORMAL']}</Badge> : null}
              </p>
              {reason ? <p className="u-small">เหตุผล: {reason}</p> : null}
              {e.changes ? (
                <p className="u-small u-wrap-any">
                  เดิม: {changeText(e.changes.before)}
                  <br />
                  ใหม่: {changeText(e.changes.after)}
                  {e.changes.after.approval === 'PENDING' && e.changes.before.approval !== 'PENDING' ? ' · ต้องขออนุมัติใหม่' : ''}
                </p>
              ) : null}
              <p className="u-small u-muted">{actorText(e)} · {formatInstant(e.recordedAt)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
