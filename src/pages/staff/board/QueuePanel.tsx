// Work queues (docs/ux-flows.md §2.4 "คิวงาน"): call queue (today, unconfirmed, <= 1 h before start, stays
// after start) and approval queue (PENDING, every day, oldest first, "รอเกิน 2 ชม." badge).
// Used on the board (right column >= 1200px, under the grid 1024–1199px, tabs below 1024px) and /staff/queues.
import { useState, type ReactNode } from 'react';
import { fromIso } from '../../../domain/index.ts';
import type { ApprovalQueueEntry, BookingMutationResponse, CallQueueEntry, StaffBookingView, WorkQueuesResponse } from '../../../contracts/api-types.ts';
import { Alert, Badge, Button, EmptyState, Icon, LoadErrorPanel, Skeleton, StatusBadge, useToast } from '../../../ui/index.ts';
import { staffApi } from '../../../web/api-client/index.ts';
import { COPY } from '../../../web/copy/messages.th.ts';
import { formatDate, formatPhone, formatTimeRange } from '../../../web/format.ts';
import { Link } from '../../../web/router.tsx';
import type { Resource } from '../../../web/state/resource.ts';
import { useOnline } from '../../../web/state/resource.ts';
import { BookingActionDialog, type DialogOutcome } from '../booking/ActionDialogs.tsx';
import { TOAST, actionReasonText, detailHref, mutationErrorText, roomLabel } from '../booking/model.ts';
import { useStaffMutation } from '../booking/useStaffMutation.ts';

/** One-press "ลูกค้ายืนยันแล้ว" (NFR02: no dialog). Errors show inline under the button. */
export function QuickConfirmButton({ b, onChanged }: { b: StaffBookingView; onChanged: (b: StaffBookingView) => void }) {
  const m = useStaffMutation();
  const toast = useToast();
  const online = useOnline();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="ui-stack ui-stack--sm">
      <Button
        variant="primary"
        loading={m.busy !== null}
        loadingLabel={m.checking ? 'กำลังตรวจผล…' : COPY.saving}
        disabledReason={online ? null : COPY.offline}
        data-testid={`quick-confirm-${b.bookingId}`}
        aria-label={`ลูกค้ายืนยันแล้ว: ${b.customerName} ${formatTimeRange(b.start, b.end)}`}
        onClick={async () => {
          setError(null);
          const r = await m.run<BookingMutationResponse>('confirm', (key) => staffApi.confirm(b.bookingId, { expectedVersion: b.version }, key));
          if (r.ok) {
            toast({ text: TOAST.confirm(r.data.booking) });
            onChanged(r.data.booking);
          } else {
            setError(mutationErrorText(r, b));
            if (r.error.code === 'STALE_VERSION' || r.error.code === 'INVALID_STATE') onChanged(b);
          }
        }}
      >
        ลูกค้ายืนยันแล้ว
      </Button>
      {error ? <p className="ui-field__error" role="alert">{error}</p> : null}
    </div>
  );
}

/**
 * "ปล่อยห้อง" for an overdue booking (start + 30 min, nobody checked in). Opens the same release dialog as the
 * detail page, because a release needs a reason. Errors show inline under the button.
 */
export function QuickReleaseButton({ b, serverNow, onChanged }: { b: StaffBookingView; serverNow: string; onChanged: (b: StaffBookingView) => void }) {
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="ui-stack ui-stack--sm">
      <Button
        variant="danger-solid"
        disabledReason={online ? null : COPY.offline}
        data-testid={`quick-release-${b.bookingId}`}
        aria-label={`ปล่อยห้อง: ${b.customerName} ${formatTimeRange(b.start, b.end)}`}
        onClick={() => { setError(null); setOpen(true); }}
      >
        ปล่อยห้อง
      </Button>
      {error ? <p className="ui-field__error" role="alert">{error}</p> : null}
      <BookingActionDialog
        kind={open ? 'release' : null}
        booking={b}
        serverNow={serverNow}
        online={online}
        onClose={() => setOpen(false)}
        onOutcome={(o) => {
          setOpen(false);
          if (o.kind === 'done') {
            toast({ text: TOAST.release(o.res.booking) });
            onChanged(o.res.booking);
          } else {
            setError(o.message);
            onChanged(b);
          }
        }}
      />
    </div>
  );
}

function minutesLate(b: CallQueueEntry, serverNow: string): number {
  return Math.floor((fromIso(serverNow) - fromIso(b.startsAt)) / 60_000);
}

export function CallQueueList({ items, serverNow, onChanged }: { items: readonly CallQueueEntry[]; serverNow: string; onChanged: (b: StaffBookingView) => void }) {
  if (items.length === 0) {
    return (
      <EmptyState title="ไม่มีรายการที่ต้องโทรตามตอนนี้" icon="checkCircle">
        รายการวันนี้ที่ยังไม่ยืนยันจะขึ้นที่นี่เมื่อเหลือไม่เกิน 1 ชม. ก่อนเริ่ม
      </EmptyState>
    );
  }
  return (
    <ul className="ui-list" data-testid="call-queue">
      {items.map((b) => {
        const late = minutesLate(b, serverNow);
        return (
          <li key={b.bookingId} className="ui-list-row" data-testid={`call-row-${b.bookingId}`}>
            <div className="ui-list-row__main">
              <p className="u-strong u-num">{formatTimeRange(b.start, b.end)} · {roomLabel(b)}</p>
              <p className="u-clamp-2 u-wrap-any">{b.customerName} · {b.partySize} คน</p>
              <a className="sb-tel-big" href={`tel:${b.phone}`} aria-label={`โทรหา ${b.customerName} ${formatPhone(b.phone)}`} data-testid={`call-tel-${b.bookingId}`}>
                <Icon name="phone" /> <span className="u-nowrap">{formatPhone(b.phone)}</span>
              </a>
              <p className="ui-row">
                {b.releasable ? <StatusBadge status="NO_SHOW_ELIGIBLE" />
                  : late > 0 ? <Badge tone="warning" icon="alarm">เลยเวลาเริ่ม {late} นาที</Badge>
                    : <StatusBadge status="UNCONFIRMED" />}
              </p>
            </div>
            <div className="sb-row-actions">
              {b.releasable ? <QuickReleaseButton b={b} serverNow={serverNow} onChanged={onChanged} /> : <QuickConfirmButton b={b} onChanged={onChanged} />}
              <Link to={detailHref(b)} className="ui-btn ui-btn--secondary" data-testid={`call-open-${b.bookingId}`}>เปิดรายละเอียด</Link>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function waitingText(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `รอมาแล้ว ${h > 0 ? `${h} ชม. ` : ''}${m} นาทีทำการ`;
}

export function ApprovalQueueList({ items, serverNow, onChanged }: { items: readonly ApprovalQueueEntry[]; serverNow: string; onChanged: (b: StaffBookingView) => void }) {
  const online = useOnline();
  const toast = useToast();
  const [open, setOpen] = useState<{ kind: 'approve' | 'reject'; b: ApprovalQueueEntry } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (items.length === 0) return <EmptyState title="ไม่มีรายการรอร้านอนุมัติ" icon="checkCircle" />;

  function onOutcome(o: DialogOutcome) {
    const b = open?.b;
    setOpen(null);
    if (!b) return;
    if (o.kind === 'done') {
      toast({ text: o.action === 'approve' ? TOAST.approve() : TOAST.reject(o.res.booking) });
      setError(null);
      onChanged(o.res.booking);
    } else {
      setError(o.message);
      onChanged(b);
    }
  }

  return (
    <div className="ui-stack ui-stack--sm">
      {error ? <Alert tone="error" role="alert" testId="approval-error">{error}</Alert> : null}
      <ul className="ui-list" data-testid="approval-queue">
        {items.map((b) => {
          // Server decides (gap e): FORBIDDEN for STAFF, ALREADY_STARTED once the start has passed, …
          const allowed = b.allowedActions.approve;
          const reason = !allowed.allowed ? actionReasonText('approve', allowed, b) : !online ? COPY.offline : null;
          return (
            <li key={b.bookingId} className="ui-list-row" data-testid={`approval-row-${b.bookingId}`}>
              <div className="ui-list-row__main">
                <p className="u-strong">{formatDate(b.date)} · {formatTimeRange(b.start, b.end)} · {roomLabel(b)}</p>
                <p className="u-clamp-2 u-wrap-any">{b.customerName} · {b.partySize} คน</p>
                <p className="ui-row">
                  <StatusBadge status="PENDING_APPROVAL" />
                  {b.overdue ? <Badge tone="warning" icon="alarm">รอเกิน 2 ชม.</Badge> : null}
                  <span className="u-small u-muted">{waitingText(b.businessMinutesWaiting)}</span>
                </p>
              </div>
              <div className="sb-row-actions">
                <Button variant="primary" disabledReason={reason} onClick={() => setOpen({ kind: 'approve', b })} data-testid={`approve-${b.bookingId}`}>อนุมัติ</Button>
                <Button variant="danger" inactive={!!reason} onClick={() => setOpen({ kind: 'reject', b })} data-testid={`reject-${b.bookingId}`} aria-label={`ไม่อนุมัติ ${b.customerName}`}>ไม่อนุมัติ</Button>
                <Link to={detailHref(b)} className="ui-link-btn" data-testid={`approval-open-${b.bookingId}`}>เปิดรายละเอียด</Link>
              </div>
            </li>
          );
        })}
      </ul>
      {open ? (
        <BookingActionDialog kind={open.kind} booking={open.b} serverNow={serverNow} online={online} onClose={() => setOpen(null)} onOutcome={onOutcome} />
      ) : null}
    </div>
  );
}

/** Skeleton / error / data wrapper for one queue section. */
export function QueueSection({ title, id, count, queues, children }: {
  title: string;
  id: string;
  count: number | null;
  queues: Resource<WorkQueuesResponse>;
  children: (d: WorkQueuesResponse) => ReactNode;
}) {
  return (
    <section className="ui-stack ui-stack--sm" aria-labelledby={id}>
      <h2 id={id} className="sb-group-title">{title} ({count === null ? '–' : count})</h2>
      {queues.data ? children(queues.data)
        : queues.error ? <LoadErrorPanel title="โหลดคิวไม่สำเร็จ รายการอาจไม่ครบ" onRetry={() => void queues.reload()} retrying={queues.refreshing} testId={`${id}-error`} />
          : <div aria-busy="true"><Skeleton count={3} minHeight="72px" /></div>}
    </section>
  );
}

export function QueuePanel({ queues, onChanged }: { queues: Resource<WorkQueuesResponse>; onChanged: (b: StaffBookingView) => void }) {
  const d = queues.data;
  return (
    <aside className="ui-stack ui-stack--lg sb-queue-panel" aria-label="งานรอติดตาม" data-testid="queue-panel">
      <QueueSection title="โทรตาม" id="q-call" count={d ? d.callQueue.length : null} queues={queues}>
        {(x) => <CallQueueList items={x.callQueue} serverNow={x.serverNow} onChanged={onChanged} />}
      </QueueSection>
      <QueueSection title="รออนุมัติ" id="q-approval" count={d ? d.approvalQueue.length : null} queues={queues}>
        {(x) => <ApprovalQueueList items={x.approvalQueue} serverNow={x.serverNow} onChanged={onChanged} />}
      </QueueSection>
    </aside>
  );
}
