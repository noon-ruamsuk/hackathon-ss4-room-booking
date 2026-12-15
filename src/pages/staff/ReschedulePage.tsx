// /staff/bookings/:id/reschedule — "เลื่อนหรือเปลี่ยนห้อง" (FR13, SA 4.1, H11, H12).
// Staff-mode picker that ignores this booking as a conflict, notice preview counted from the ORIGINAL start,
// a re-approval note for approved bookings moved beyond 30 days, and "ช่วงใหม่เหมือนเดิม" when nothing changed.
// SLOT_CONFLICT keeps the dialog/page open, reloads the picker and keeps the selection.
import { useCallback, useEffect, useState } from 'react';
import { BOOKING_RULES, daysBetween, fromIso, todayOf } from '../../domain/index.ts';
import type { BookingDetailResponse, BookingMutationResponse, StaffScheduleResponse } from '../../contracts/api-types.ts';
import {
  Alert, Button, ButtonGroup, Card, Icon, LoadErrorPanel, LoadingStatus, PageTitle, Skeleton, useDelayedSkeleton, useToast,
} from '../../ui/index.ts';
import { staffApi } from '../../web/api-client/index.ts';
import { COPY } from '../../web/copy/messages.th.ts';
import { formatDate, formatTimeRange, minutesBetween } from '../../web/format.ts';
import { Link, navigate, useParams } from '../../web/router.tsx';
import { useOnline, useResource } from '../../web/state/resource.ts';
import { usePicker, type PickerValue } from '../shared/picker/usePicker.ts';
import { StaffSlotPicker } from './booking/StaffSlotPicker.tsx';
import { TOAST, actionReasonText, detailHref, mutationErrorText, noticePreview, roomLabel } from './booking/model.ts';
import { useStaffMutation } from './booking/useStaffMutation.ts';
import './booking/booking.css';

function RescheduleForm({ detail, reload }: { detail: BookingDetailResponse; reload: () => Promise<void> }) {
  const b = detail.booking;
  const toast = useToast();
  const online = useOnline();
  const m = useStaffMutation();
  const [pick, setPick] = useState<PickerValue>({ date: b.date, roomId: b.roomId, start: b.start, duration: minutesBetween(b.start, b.end) });
  const [error, setError] = useState<{ text: string; unknown: boolean; tone: 'error' | 'warning' } | null>(null);
  const [closedLabel, setClosedLabel] = useState<string | undefined>(undefined);
  const onPick = useCallback((patch: Partial<PickerValue>) => {
    setPick((p) => ({ ...p, ...patch }));
  }, []);
  const model = usePicker<StaffScheduleResponse>(pick, onPick, staffApi.schedule, { channel: 'STAFF', ignoreBookingId: b.bookingId, closedLabel });
  useEffect(() => {
    setClosedLabel(model.resource.data?.closed?.reason ?? undefined);
  }, [model.resource.data]);

  const serverNow = model.serverNow ?? detail.serverNow;
  const today = todayOf(fromIso(serverNow));
  const same = pick.roomId === b.roomId && pick.date === b.date && pick.start === b.start && model.end === b.end;
  const notice = noticePreview(b, serverNow, 'reschedule');
  const reapproval = b.status.approval === 'APPROVED' && daysBetween(today, pick.date) > BOOKING_RULES.approvalRequiredBeyondDays;
  const busy = m.busy !== null;
  const blocked = actionReasonText('reschedule', detail.allowedActions.reschedule, b);

  const reason = !online ? COPY.offline
    : blocked ?? (model.resource.loading ? 'กำลังโหลดเวลาว่าง…'
      : !pick.roomId ? 'เลือกห้องก่อน'
        : !model.complete ? (pick.start && model.starts?.some((c) => c.start === pick.start && c.available) ? 'เลือกระยะเวลาก่อน' : 'เลือกเวลาเริ่มก่อน')
          : same ? 'ช่วงใหม่เหมือนเดิม' : null);

  function handle(r: Awaited<ReturnType<typeof staffApi.reschedule>> | null) {
    if (!r) return;
    if (r.ok) {
      toast({ text: TOAST.reschedule(r.data.booking, r.data.noticeClass) });
      navigate(`/staff?date=${r.data.booking.date}&hl=${r.data.booking.bookingId}`);
      return;
    }
    const code = r.error.code;
    if (code === 'SLOT_CONFLICT') {
      void model.resource.reload();
      setError({ text: mutationErrorText(r, b), unknown: false, tone: 'error' });
      return;
    }
    if (code === 'STALE_VERSION' || code === 'FORBIDDEN' || code === 'INVALID_STATE' || code === 'ALREADY_STARTED') void reload();
    setError({ text: mutationErrorText(r, b), unknown: code === 'OUTCOME_UNKNOWN', tone: code === 'STALE_VERSION' ? 'warning' : 'error' });
  }

  async function submit() {
    if (busy || reason) return;
    setError(null);
    const body = { expectedVersion: b.version, roomId: pick.roomId as string, date: pick.date, start: pick.start as string, end: model.end as string };
    handle(await m.run<BookingMutationResponse>('reschedule', (key) => staffApi.reschedule(b.bookingId, body, key)));
  }

  const newRoom = model.schedule?.rooms.find((r) => r.roomId === pick.roomId)?.displayName ?? pick.roomId ?? '';
  return (
    <div className="ui-stack ui-stack--lg">
      <Card className="ui-stack ui-stack--sm" aria-label="การจองเดิม">
        <p className="u-strong u-wrap-any" data-testid="rs-customer">{b.customerName}</p>
        <p data-testid="rs-original">เดิม: {roomLabel(b)} · {formatDate(b.date)} · {formatTimeRange(b.start, b.end)}</p>
      </Card>
      {blocked ? <Alert tone="warning" role="status" testId="rs-blocked">{blocked}</Alert> : (
        <StaffSlotPicker value={pick} onChange={(p) => { onPick(p); setError(null); }} model={model} today={today} />
      )}
      <Card className="ui-stack" aria-label="สรุปการเปลี่ยน">
        {model.complete && pick.start && model.end ? (
          <p className="u-strong" data-testid="rs-new">ใหม่: {newRoom} · {formatDate(pick.date)} · {formatTimeRange(pick.start, model.end)}</p>
        ) : null}
        <Alert tone={notice.cls === 'SHORT_NOTICE' ? 'warning' : 'info'} role="none" testId="rs-notice">{notice.text}</Alert>
        {reapproval ? <Alert tone="warning" role="status" testId="rs-reapproval">วันใหม่เกิน 30 วัน ต้องขออนุมัติจากเจ้าของใหม่</Alert> : null}
        <p className="u-small">ผลที่จะเกิด: ระบบจะคืนเวลาเดิมหลังบันทึกสำเร็จเท่านั้น</p>
        {m.checking ? <Alert tone="info" role="status">ยังไม่ทราบผลการบันทึก (การเชื่อมต่อขาด) กำลังตรวจสอบ…</Alert> : null}
        {error ? (
          <Alert
            tone={error.tone}
            role="alert"
            testId="rs-error"
            actions={error.unknown ? <Button variant="secondary" icon="refresh" onClick={async () => handle(await m.retryLast<BookingMutationResponse>())}>ตรวจผลอีกครั้ง</Button> : null}
          >
            {error.text}
          </Alert>
        ) : null}
        <ButtonGroup>
          <Button variant="secondary" inactive={busy} onClick={() => navigate(detailHref(b))} data-testid="rs-cancel">ไม่เปลี่ยน</Button>
          <Button variant="primary" loading={busy} loadingLabel={COPY.saving} disabledReason={reason} onClick={() => void submit()} data-testid="rs-submit">บันทึกการเปลี่ยน</Button>
        </ButtonGroup>
      </Card>
    </div>
  );
}

export default function ReschedulePage() {
  const params = useParams();
  const raw = params['id'] ?? '';
  const id = /^\d+$/.test(raw) ? Number(raw) : null;
  const res = useResource<BookingDetailResponse>(id === null ? null : `booking:${id}`, () => staffApi.booking(id ?? 0));
  const showSkeleton = useDelayedSkeleton(res.loading);
  const d = res.data;

  let body;
  if (id === null || res.error?.error.code === 'NOT_FOUND') {
    body = <Alert tone="warning" role="alert" title="ไม่พบการจองนี้" testId="rs-not-found" />;
  } else if (!d) {
    body = res.error ? <LoadErrorPanel title="โหลดข้อมูลการจองไม่สำเร็จ" onRetry={() => void res.reload()} retrying={res.refreshing} />
      : <div aria-busy="true">{showSkeleton ? <><LoadingStatus text="กำลังโหลดข้อมูลการจอง…" /><Skeleton count={3} minHeight="56px" /></> : null}</div>;
  } else {
    body = <RescheduleForm key={d.booking.bookingId} detail={d} reload={res.reload} />;
  }

  return (
    <div className="ui-stack ui-stack--lg sb-form-page">
      <Link to={d ? detailHref(d.booking) : '/staff'} className="ui-link-btn" data-testid="rs-back"><Icon name="arrowLeft" /> กลับไปรายละเอียด</Link>
      <PageTitle>เลื่อนหรือเปลี่ยนห้อง</PageTitle>
      {body}
    </div>
  );
}
