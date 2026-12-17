// Confirm dialogs for cancel, release (no-show) and owner approve/reject (docs/ux-flows.md §2.4 "ข้อความใน dialog").
// alertdialog for destructive actions, focus starts on the safe button, reason radios are required,
// errors stay inline in the dialog, STALE_VERSION / FORBIDDEN close the dialog and let the parent reload.
import { useId, useRef, useState } from 'react';
import { RELEASE_REASONS, STAFF_CANCEL_REASONS, fromIso } from '../../../domain/index.ts';
import type { BookingMutationResponse, StaffBookingView } from '../../../contracts/api-types.ts';
import { Alert, Button, ButtonGroup, Dialog, RadioChips } from '../../../ui/index.ts';
import { staffApi, type ApiResult } from '../../../web/api-client/index.ts';
import { CANCEL_REASON_LABEL, COPY, RELEASE_REASON_LABEL } from '../../../web/copy/messages.th.ts';
import { blockEnd, mutationErrorText, noticePreview, roomLabel, summaryLine } from './model.ts';
import { useStaffMutation } from './useStaffMutation.ts';

export type DialogKind = 'cancel' | 'release' | 'approve' | 'reject';

export type DialogOutcome =
  | { kind: 'done'; action: DialogKind; res: BookingMutationResponse }
  | { kind: 'stale' | 'forbidden' | 'gone'; action: DialogKind; message: string };

interface Props {
  kind: DialogKind | null;
  booking: StaffBookingView;
  serverNow: string;
  /** Whether the booking's date is a closed date; false hides "ร้านปิดวันนั้น", null (unknown) keeps it. */
  closedDay?: boolean | null;
  onClose: () => void;
  onOutcome: (o: DialogOutcome) => void;
  online: boolean;
}

const COPY_BY_KIND: Record<DialogKind, { title: string; back: string; submit: string; alert: boolean }> = {
  cancel: { title: 'ยกเลิกการจองนี้?', back: 'ไม่ยกเลิก', submit: 'ยืนยันยกเลิก', alert: true },
  release: { title: 'ปล่อยห้อง (ลูกค้าไม่มาตามนัด)?', back: 'ยังไม่ปล่อย', submit: 'ยืนยันปล่อยห้อง', alert: true },
  approve: { title: 'บันทึกว่าเจ้าของอนุมัติแล้ว?', back: 'กลับ', submit: 'บันทึกอนุมัติ', alert: false },
  reject: { title: 'บันทึกว่าเจ้าของไม่อนุมัติ?', back: 'กลับ', submit: 'บันทึกไม่อนุมัติและยกเลิก', alert: true },
};

export function BookingActionDialog({ kind, booking: b, serverNow, closedDay = null, onClose, onOutcome, online }: Props) {
  const id = useId();
  const safeRef = useRef<HTMLButtonElement>(null);
  const m = useStaffMutation();
  const [reason, setReason] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; unknown: boolean } | null>(null);
  const [lastKind, setLastKind] = useState<DialogKind | null>(kind);
  if (kind !== lastKind) {
    // reset per opening
    setLastKind(kind);
    setReason(null);
    setReasonError(null);
    setError(null);
  }
  const k = kind ?? lastKind ?? 'cancel';
  const c = COPY_BY_KIND[k];
  const busy = m.busy !== null;
  const needsReason = k === 'cancel' || k === 'release';

  function handle(r: ApiResult<BookingMutationResponse> | null) {
    if (!r) return;
    if (r.ok) {
      onOutcome({ kind: 'done', action: k, res: r.data });
      return;
    }
    const code = r.error.code;
    if (code === 'STALE_VERSION') onOutcome({ kind: 'stale', action: k, message: mutationErrorText(r, b) });
    else if (code === 'FORBIDDEN') onOutcome({ kind: 'forbidden', action: k, message: mutationErrorText(r, b) });
    else if (code === 'NOT_FOUND') onOutcome({ kind: 'gone', action: k, message: mutationErrorText(r, b) });
    else if (code === 'REQUIRED_FIELD' || (code === 'INVALID_FIELD' && r.error.fieldErrors?.['reasonCode'])) setReasonError('กรุณาเลือกเหตุผล');
    else setError({ text: mutationErrorText(r, b), unknown: code === 'OUTCOME_UNKNOWN' });
  }

  async function submit() {
    if (busy) return;
    if (needsReason && !reason) {
      setReasonError('กรุณาเลือกเหตุผล');
      document.getElementById(`${id}-reasons`)?.querySelector<HTMLInputElement>('input')?.focus();
      return;
    }
    setError(null);
    const expectedVersion = b.version;
    const r = await m.run<BookingMutationResponse>(k, (key) => {
      switch (k) {
        case 'cancel': return staffApi.cancel(b.bookingId, { expectedVersion, reasonCode: reason as never }, key);
        case 'release': return staffApi.release(b.bookingId, { expectedVersion, reasonCode: reason as never }, key);
        case 'approve': return staffApi.approval(b.bookingId, { expectedVersion, decision: 'APPROVED' }, key);
        default: return staffApi.approval(b.bookingId, { expectedVersion, decision: 'REJECTED' }, key);
      }
    });
    handle(r);
  }

  let body = null;
  if (k === 'cancel') {
    const notice = noticePreview(b, serverNow, 'cancel');
    body = (
      <>
        <RadioChips
          legend="เหตุผลการยกเลิก"
          required
          name={`${id}-cancel-reason`}
          value={reason}
          onChange={(v) => { setReason(v); setReasonError(null); }}
          error={reasonError}
          testId="cancel-reasons"
          options={STAFF_CANCEL_REASONS.filter((r) => r !== 'SHOP_CLOSED' || closedDay !== false).map((r) => ({ value: r, label: CANCEL_REASON_LABEL[r] ?? r, testId: `cancel-reason-${r}` }))}
        />
        <Alert tone={notice.cls === 'SHORT_NOTICE' ? 'warning' : 'info'} role="none" testId="notice-preview">{notice.text}</Alert>
        <p>ผลที่จะเกิด: คืนเวลา {b.start}–{blockEnd(b)} น. (รวมทำความสะอาด) ให้จองได้ทันที · ประวัติยังเก็บไว้</p>
      </>
    );
  } else if (k === 'release') {
    const late = Math.max(0, Math.floor((fromIso(serverNow) - fromIso(b.startsAt)) / 60_000));
    body = (
      <>
        <p>เลยเวลาเริ่มมา {late} นาที และยังไม่มีการเช็กอิน กรุณาตรวจที่หน้าร้านว่าไม่มีลูกค้ารออยู่ก่อนปล่อยห้อง</p>
        {b.status.confirmation === 'CONFIRMED' ? <Alert tone="warning" role="none" testId="release-confirmed-warning">ลูกค้ารายนี้ยืนยันไว้แล้ว</Alert> : null}
        <RadioChips
          legend="เหตุผลการปล่อยห้อง"
          required
          name={`${id}-release-reason`}
          value={reason}
          onChange={(v) => { setReason(v); setReasonError(null); }}
          error={reasonError}
          testId="release-reasons"
          options={RELEASE_REASONS.map((r) => ({ value: r, label: RELEASE_REASON_LABEL[r] ?? r, testId: `release-reason-${r}` }))}
        />
        <p>ผลที่จะเกิด: {roomLabel(b)} จะว่างจนถึง {blockEnd(b)} น. รวมช่วงทำความสะอาด</p>
      </>
    );
  } else if (k === 'approve') {
    body = <p>ห้องยังกันไว้ตามเดิม การยืนยันก่อนมาใช้ห้องของลูกค้าเป็นอีกขั้นหนึ่ง</p>;
  } else {
    body = <p>ระบบจะยกเลิกการจองนี้ด้วยเหตุผล &quot;ร้านไม่อนุมัติ&quot; และคืนเวลา {b.start}–{blockEnd(b)} น. ทันที โปรดแจ้งลูกค้า</p>;
  }

  const danger = k !== 'approve';
  return (
    <Dialog
      open={kind !== null}
      onClose={onClose}
      title={c.title}
      alert={c.alert}
      busy={busy}
      initialFocusRef={safeRef}
      testId={`dialog-${k}`}
      footer={(
        <ButtonGroup>
          <Button ref={safeRef} variant="secondary" inactive={busy} onClick={onClose} data-testid={`dialog-${k}-back`}>{c.back}</Button>
          <Button
            variant={danger ? 'danger-solid' : 'primary'}
            loading={busy}
            loadingLabel={COPY.saving}
            disabledReason={!online ? COPY.offline : null}
            onClick={submit}
            data-testid={`dialog-${k}-submit`}
          >
            {c.submit}
          </Button>
        </ButtonGroup>
      )}
    >
      <div className="ui-stack" id={`${id}-reasons`}>
        <p className="u-strong u-wrap-any" data-testid="dialog-summary">{summaryLine(b)}</p>
        {body}
        {m.checking ? <Alert tone="info" role="status">{mutationErrorText({ ok: false, status: 0, network: true, serverNow: null, error: { code: 'OUTCOME_UNKNOWN' } })}</Alert> : null}
        {error ? (
          <Alert
            tone="error"
            role="alert"
            testId="dialog-error"
            actions={error.unknown ? <Button variant="secondary" icon="refresh" onClick={async () => handle(await m.retryLast<BookingMutationResponse>())}>ตรวจผลอีกครั้ง</Button> : null}
          >
            {error.text}
          </Alert>
        ) : null}
      </div>
    </Dialog>
  );
}
