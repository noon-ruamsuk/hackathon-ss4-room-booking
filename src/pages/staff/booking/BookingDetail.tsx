// Booking detail (docs/ux-flows.md §2.4 "รายละเอียดการจอง"): contact, 4 separate status rows, action buttons
// driven by allowedActions (disabled ones stay visible with their reason), history. Used as a right drawer
// over the board (>= 840px) or as a full page.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { BookingDetailResponse, BookingMutationResponse, StaffBookingView } from '../../../contracts/api-types.ts';
import {
  Alert, Badge, Button, Dialog, Icon, LoadErrorPanel, LoadingStatus, PageTitle, Skeleton, StaleDataBanner, StatusBadge,
  useDelayedSkeleton, useToast,
} from '../../../ui/index.ts';
import { staffApi, type ApiResult } from '../../../web/api-client/index.ts';
import { COPY, SOURCE_LABEL } from '../../../web/copy/messages.th.ts';
import { formatDate, formatPhone, formatTimeRange, timeOfIso } from '../../../web/format.ts';
import { Link, navigate } from '../../../web/router.tsx';
import { POLL_MS, useOnline, useResource } from '../../../web/state/resource.ts';
import { BookingActionDialog, type DialogKind, type DialogOutcome } from './ActionDialogs.tsx';
import { boardStatusOf } from '../board/BoardGrid.tsx';
import { BOOKING_RULES } from '../../../domain/index.ts';
import { HistoryTimeline } from './HistoryTimeline.tsx';
import {
  APPROVAL_TEXT, ARRIVAL_TEXT, CONFIRMATION_TEXT, LIFECYCLE_TEXT, TOAST, actionReasonText, closedText, mutationErrorText, roomLabel, type ActionKey,
} from './model.ts';
import { useStaffMutation } from './useStaffMutation.ts';
import './booking.css';

export interface BookingDetailProps {
  bookingId: number;
  variant: 'drawer' | 'page';
  /** Close the drawer / leave the page. */
  onClose: () => void;
  /** Called after any successful change so lists can refresh and highlight. */
  onChanged?: ((b: StaffBookingView) => void) | undefined;
}

function Notes({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 240 || text.split('\n').length > 6;
  const id = useId();
  return (
    <div className="ui-stack ui-stack--sm">
      <p id={id} className={`u-pre-line u-wrap-any${open ? '' : ' u-clamp-6'}`}>{text}</p>
      {long ? (
        <Button variant="tertiary" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)} data-testid="notes-toggle">
          {open ? 'ย่อหมายเหตุ' : 'แสดงทั้งหมด'}
        </Button>
      ) : null}
    </div>
  );
}

function StatusRows({ b }: { b: StaffBookingView }) {
  return (
    <dl className="ui-dl" data-testid="status-rows">
      <dt>สถานะรายการ</dt><dd data-testid="status-lifecycle">{LIFECYCLE_TEXT[b.status.lifecycle] ?? b.status.lifecycle}</dd>
      <dt>การอนุมัติของร้าน</dt><dd data-testid="status-approval">{APPROVAL_TEXT[b.status.approval] ?? b.status.approval}</dd>
      <dt>การยืนยันของลูกค้า</dt><dd data-testid="status-confirmation">{CONFIRMATION_TEXT[b.status.confirmation] ?? b.status.confirmation}</dd>
      <dt>การมาถึง</dt><dd data-testid="status-arrival">{ARRIVAL_TEXT[b.status.arrival] ?? b.status.arrival}</dd>
    </dl>
  );
}

const ACTION_LABEL: Record<ActionKey | 'reject', string> = {
  confirm: 'ลูกค้ายืนยันแล้ว',
  checkIn: 'เช็กอิน (มาถึงแล้ว)',
  reschedule: 'เลื่อน / เปลี่ยนห้อง',
  cancel: 'ยกเลิกการจอง',
  release: 'ปล่อยห้อง (ไม่มาตามนัด)',
  approve: 'เจ้าของอนุมัติแล้ว',
  reject: 'เจ้าของไม่อนุมัติ',
};

/** The single primary ("next task") action, in order of urgency. */
function nextAction(d: BookingDetailResponse): ActionKey | null {
  const a = d.allowedActions;
  if (d.booking.status.approval === 'PENDING' && a.approve.allowed) return 'approve';
  if (a.release.allowed) return 'release'; // overdue: releasing the room is the next task (check-in stays available)
  if (a.confirm.allowed) return 'confirm';
  if (a.checkIn.allowed) return 'checkIn';
  return null;
}

export function BookingDetail({ bookingId, variant, onClose, onChanged }: BookingDetailProps) {
  const res = useResource<BookingDetailResponse>(`booking:${bookingId}`, () => staffApi.booking(bookingId), { pollMs: POLL_MS, refetchOnFocus: true });
  const showSkeleton = useDelayedSkeleton(res.loading);
  const toast = useToast();
  const online = useOnline();
  const m = useStaffMutation();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<{ text: string; unknown: boolean } | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const historyId = useId();

  const d = res.data;
  const b = d?.booking ?? null;
  // Only while the cancel dialog is open: is the booking's date a closed date? ("ร้านปิดวันนั้น" is offered only then.)
  const day = useResource(dialog === 'cancel' && b ? `closed-check:${b.date}` : null, () => staffApi.schedule(b!.date));
  const closedDay = day.data ? day.data.closed !== null : null;
  const title = b ? b.customerName : 'รายละเอียดการจอง';

  useEffect(() => {
    if (banner) bannerRef.current?.focus();
  }, [banner]);

  function afterSuccess(updated: StaffBookingView, text: string) {
    toast({ text });
    setInlineError(null);
    setBanner(null);
    onChanged?.(updated);
    void res.reload();
    requestAnimationFrame(() => titleRef.current?.focus());
  }

  async function quick(kind: 'confirm' | 'checkIn') {
    if (!b) return;
    setInlineError(null);
    const call = (key: string) => (kind === 'confirm'
      ? staffApi.confirm(b.bookingId, { expectedVersion: b.version }, key)
      : staffApi.checkIn(b.bookingId, { expectedVersion: b.version }, key));
    handleQuick(kind, await m.run<BookingMutationResponse>(kind, call));
  }

  function handleQuick(kind: string, r: ApiResult<BookingMutationResponse> | null) {
    if (!r || !b) return;
    if (r.ok) {
      afterSuccess(r.data.booking, kind === 'confirm' ? TOAST.confirm(r.data.booking) : TOAST.checkIn(r.data.booking));
      return;
    }
    if (r.error.code === 'STALE_VERSION') {
      setBanner(mutationErrorText(r, b));
      void res.reload();
      return;
    }
    if (r.error.code === 'FORBIDDEN' || r.error.code === 'INVALID_STATE') void res.reload();
    setInlineError({ text: mutationErrorText(r, b), unknown: r.error.code === 'OUTCOME_UNKNOWN' });
  }

  function onDialogOutcome(o: DialogOutcome) {
    setDialog(null);
    if (o.kind === 'done') {
      const nb = o.res.booking;
      const text = o.action === 'cancel' ? TOAST.cancel(nb, o.res.noticeClass)
        : o.action === 'release' ? TOAST.release(nb)
          : o.action === 'approve' ? TOAST.approve() : TOAST.reject(nb);
      afterSuccess(nb, text);
      return;
    }
    if (o.kind === 'stale') setBanner(o.message);
    else setInlineError({ text: o.message, unknown: false });
    void res.reload();
  }

  let content: ReactNode;
  if (res.loading || (!d && !res.error)) {
    content = showSkeleton ? (
      <div aria-busy="true" className="ui-stack">
        <LoadingStatus text="กำลังโหลดรายละเอียดการจอง…" />
        <Skeleton count={4} minHeight="44px" />
      </div>
    ) : <div aria-busy="true" />;
  } else if (!d || !b) {
    const notFound = res.error?.error.code === 'NOT_FOUND';
    content = notFound ? (
      <div className="ui-stack" data-testid="booking-not-found">
        <Alert tone="warning" role="alert" title="ไม่พบการจองนี้">การจองอาจถูกลบหรือรหัสไม่ถูกต้อง</Alert>
        <Link to="/staff" className="ui-link-btn">กลับไปตารางห้อง</Link>
      </div>
    ) : (
      <LoadErrorPanel title="โหลดรายละเอียดไม่สำเร็จ" onRetry={() => void res.reload()} retrying={res.refreshing} />
    );
  } else {
    const a = d.allowedActions;
    const primary = nextAction(d);
    const busy = m.busy !== null;
    const active = b.status.lifecycle === 'ACTIVE';
    const reasonFor = (k: ActionKey): string | null => {
      if (!online) return COPY.offline;
      if (busy && m.busy !== k) return COPY.busyOther;
      return actionReasonText(k, a[k], b, d.serverNow);
    };
    const btn = (k: ActionKey, onPress: () => void, variantOverride?: 'danger' | 'tertiary-danger') => (
      <Button
        key={k}
        variant={primary === k ? (k === 'release' ? 'danger-solid' : 'primary') : variantOverride ?? 'secondary'}
        loading={m.busy === k}
        loadingLabel={COPY.saving}
        disabledReason={reasonFor(k)}
        onClick={onPress}
        data-testid={`action-${k}`}
      >
        {ACTION_LABEL[k]}
      </Button>
    );
    const status = boardStatusOf(b, d.serverNow, false);
    const overdue = status === 'NO_SHOW_ELIGIBLE';
    content = (
      <div className="ui-stack ui-stack--lg sb-detail" data-testid="booking-detail" data-booking-id={b.bookingId}>
        {banner ? <Alert ref={bannerRef} tone="warning" role="alert" title={banner} titleId={`${historyId}-banner`} focusableTitle testId="stale-version-banner" /> : null}
        {res.stale && res.updatedAt ? <StaleDataBanner updatedAt={timeOfIso(res.updatedAt)} onRetry={() => void res.reload()} /> : null}
        <section className="ui-stack ui-stack--sm" aria-label="ข้อมูลการจอง">
          <p className="u-strong" data-testid="detail-when">{roomLabel(b)} · {formatDate(b.date)} · {formatTimeRange(b.start, b.end)}</p>
          <p className="ui-row">
            <StatusBadge status={status} testId="detail-status" />
            {b.capacityWarning ? <Badge tone="warning" icon="warning">เกินความจุห้อง</Badge> : null}
          </p>
          <p className="u-small u-muted">รหัสการจอง <span className="u-code">{b.publicRef}</span></p>
        </section>
        <section className="ui-stack ui-stack--sm" aria-label="ติดต่อลูกค้า">
          <a className="ui-btn ui-btn--secondary sb-tel" href={`tel:${b.phone}`} data-testid="detail-tel">
            <Icon name="phone" /> โทร <span className="u-nowrap">{formatPhone(b.phone)}</span>
          </a>
          <dl className="ui-dl">
            {b.lineContact ? <><dt>LINE</dt><dd>{b.lineContact}</dd></> : null}
            <dt>จำนวนคน</dt>
            <dd>{b.partySize} คน{b.capacityWarning ? ' · เกินความจุห้อง ตรวจกับลูกค้าก่อนวันใช้ห้อง' : ''}</dd>
            <dt>ช่องทาง</dt><dd>{SOURCE_LABEL[b.source] ?? b.source}{b.createdBy ? ` · บันทึกโดย ${b.createdBy.displayName}` : ''}</dd>
          </dl>
          {b.notes ? <div><p className="u-small u-muted">หมายเหตุ</p><Notes text={b.notes} /></div> : null}
        </section>
        <section className="ui-stack ui-stack--sm" aria-label="สถานะ">
          <h2 className="sb-detail__h">สถานะ</h2>
          <StatusRows b={b} />
        </section>
        <section className="ui-stack ui-stack--sm" aria-label="จัดการการจอง">
          <h2 className="sb-detail__h">จัดการ</h2>
          {m.checking ? <Alert tone="info" role="status">ยังไม่ทราบผลการบันทึก (การเชื่อมต่อขาด) กำลังตรวจสอบ…</Alert> : null}
          {inlineError ? (
            <Alert
              tone="error"
              role="alert"
              testId="detail-error"
              actions={inlineError.unknown ? <Button variant="secondary" icon="refresh" onClick={async () => handleQuick(m.busy ?? 'confirm', await m.retryLast<BookingMutationResponse>())}>ตรวจผลอีกครั้ง</Button> : null}
            >
              {inlineError.text}
            </Alert>
          ) : null}
          {overdue ? (
            <Alert tone="warning" role="status" testId="overdue-hint">
              เลยเวลาเริ่ม {BOOKING_RULES.noShowReleaseAfterMinutes} นาทีแล้วและลูกค้ายังไม่มา จึงยืนยันไม่ได้แล้ว: ปล่อยห้อง หรือเช็กอินถ้าลูกค้ามาถึง
            </Alert>
          ) : null}
          {active ? (
            <div className="sb-actions" data-testid="detail-actions">
              {b.status.approval === 'PENDING' ? (
                <>
                  {btn('approve', () => setDialog('approve'))}
                  <Button
                    variant="danger"
                    disabledReason={reasonFor('approve')}
                    onClick={() => setDialog('reject')}
                    data-testid="action-reject"
                  >
                    {ACTION_LABEL.reject}
                  </Button>
                </>
              ) : null}
              {overdue ? null : btn('confirm', () => void quick('confirm'))}
              {btn('checkIn', () => void quick('checkIn'))}
              {btn('reschedule', () => navigate(`/staff/bookings/${b.bookingId}/reschedule?date=${b.date}`))}
              {btn('release', () => setDialog('release'))}
              {btn('cancel', () => setDialog('cancel'), 'tertiary-danger')}
            </div>
          ) : (
            <p data-testid="detail-closed">{closedText(status)} ทำรายการเพิ่มไม่ได้ · ประวัติยังเก็บไว้</p>
          )}
        </section>
        <section className="ui-stack ui-stack--sm">
          <h2 id={historyId} className="sb-detail__h">ประวัติ</h2>
          <HistoryTimeline events={d.events} headingId={historyId} />
        </section>
        <BookingActionDialog kind={dialog} booking={b} serverNow={d.serverNow} closedDay={closedDay} online={online} onClose={() => setDialog(null)} onOutcome={onDialogOutcome} />
      </div>
    );
  }

  if (variant === 'drawer') {
    return (
      <Dialog open onClose={onClose} title={title} variant="drawer" titleRef={titleRef} testId="booking-drawer" closeLabel="ปิดรายละเอียด">
        {content}
      </Dialog>
    );
  }
  return (
    <div className="ui-stack sb-detail-page">
      <Link to={b ? `/staff?date=${b.date}` : '/staff'} className="ui-link-btn" data-testid="detail-back"><Icon name="arrowLeft" /> กลับไปตารางห้อง</Link>
      <PageTitle ref={titleRef}>{title}</PageTitle>
      {content}
    </div>
  );
}
