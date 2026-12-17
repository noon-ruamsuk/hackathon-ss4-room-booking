// /staff/closed-dates (ux-flows §2.4 "วันปิดร้าน", UC09, H8). Everyone sees the list and impacts;
// adding and reopening are OWNER-only (buttons stay visible to STAFF with aria-disabled + reason).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fromIso, isValidLocalDate, todayOf } from '../../domain/index.ts';
import type { ClosedDateView } from '../../contracts/api-types.ts';
import {
  Alert, Button, ButtonGroup, Card, DateField, Dialog, EmptyState, LoadErrorPanel, PageTitle, Skeleton, StaleDataBanner, TextField,
  useDelayedSkeleton, useToast,
} from '../../ui/index.ts';
import { staffApi, type ApiFail } from '../../web/api-client/index.ts';
import { isOpenWeekday } from '../../web/booking/slot-model.ts';
import { COPY, reasonText } from '../../web/copy/messages.th.ts';
import { formatDate, formatInstant, timeOfIso } from '../../web/format.ts';
import { focusPageTitle, useQueryState } from '../../web/router.tsx';
import { useResource } from '../../web/state/resource.ts';
import { useSession } from '../../web/state/session.tsx';
import { ImpactList } from './admin/ImpactList.tsx';
import './admin/admin.css';

const REASON_MAX = 100;

function errorText(e: ApiFail): string {
  switch (e.error.code) {
    case 'CLOSED_SUNDAY': return 'วันอาทิตย์ปิดอยู่แล้ว';
    case 'PAST_TIME': return 'เลือกวันที่ผ่านมาแล้วไม่ได้';
    case 'INVALID_STATE': return 'วันนี้ถูกตั้งเป็นวันปิดแล้ว';
    case 'FORBIDDEN': return 'ทำรายการนี้ได้เฉพาะเจ้าของร้าน';
    default: return reasonText(e.error.code, {}, 'staff');
  }
}

export default function ClosedDatesPage() {
  const { user } = useSession();
  const isOwner = user?.role === 'OWNER';
  const ownerReason = isOwner ? null : COPY.ownerOnlyHint;
  const [query, setQuery] = useQueryState();
  const focusDate = query.get('date');
  const list = useResource('closed-dates', () => staffApi.closedDates());
  const showSkeleton = useDelayedSkeleton(list.loading);
  const today = list.data ? todayOf(fromIso(list.data.serverNow)) : null;
  const upcoming = (list.data?.closedDates ?? []).filter((c) => !today || c.date >= today).sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="ui-stack ui-stack--lg" data-testid="closed-dates-page">
      <div className="ui-stack ui-stack--sm">
        <PageTitle>วันปิดร้าน</PageTitle>
        <p className="u-muted">วันอาทิตย์ปิดทุกสัปดาห์อยู่แล้ว หน้านี้ใช้ปิดวันพิเศษ เช่น วันหยุดยาว การจองเดิมในวันนั้นจะไม่ถูกยกเลิกให้ ต้องโทรแจ้งลูกค้าเอง</p>
        {!isOwner ? <Alert tone="neutral" role="none" testId="closed-dates-readonly">พนักงานดูได้อย่างเดียว · เพิ่มหรือเปิดวันปิดได้เฉพาะเจ้าของร้าน</Alert> : null}
      </div>
      <div className="admin-split">
        <section className="ui-stack" aria-labelledby="closed-list-title">
          <h2 id="closed-list-title">วันปิดพิเศษที่กำลังจะถึง</h2>
          {list.stale && list.updatedAt ? <StaleDataBanner updatedAt={timeOfIso(list.updatedAt)} onRetry={() => void list.reload()} /> : null}
          {list.loading ? (
            <div aria-busy="true">{showSkeleton ? <Skeleton count={3} minHeight="72px" /> : null}<p className="u-sr" role="status">กำลังโหลดวันปิดร้าน…</p></div>
          ) : list.error && !list.data ? (
            <LoadErrorPanel title="โหลดวันปิดร้านไม่สำเร็จ" onRetry={() => void list.reload()} retrying={list.refreshing} />
          ) : upcoming.length === 0 ? (
            <EmptyState title="ยังไม่มีวันปิดพิเศษ" icon="calendar">ร้านเปิดตามปกติ จันทร์–เสาร์ 08:00–20:00 น.</EmptyState>
          ) : (
            <ul className="ui-stack ui-stack--sm" data-testid="closed-date-list">
              {upcoming.map((c) => (
                <ClosedDateRow
                  key={c.date}
                  item={c}
                  today={today}
                  expanded={focusDate === c.date}
                  onToggle={() => setQuery({ date: focusDate === c.date ? null : c.date })}
                  ownerReason={ownerReason}
                  onReopened={() => void list.reload().then(focusPageTitle) /* the row and its button are gone: keep focus on the page */}
                />
              ))}
            </ul>
          )}
        </section>
        <AddClosedDate
          today={today}
          existing={new Set((list.data?.closedDates ?? []).map((c) => c.date))}
          ownerReason={ownerReason}
          onCreated={(date) => {
            void list.reload();
            setQuery({ date });
          }}
        />
      </div>
    </div>
  );
}

function ClosedDateRow({ item, today, expanded, onToggle, ownerReason, onReopened }: {
  item: ClosedDateView;
  today: string | null;
  expanded: boolean;
  onToggle: () => void;
  ownerReason: string | null;
  onReopened: () => void;
}) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const label = formatDate(item.date);
  const panelId = `impact-${item.date}`;

  // Opened from a notification (?date=): bring the row into view.
  useEffect(() => {
    if (expanded) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);

  async function reopen() {
    setBusy(true);
    setError(null);
    const r = await staffApi.reopenClosedDate(item.date);
    setBusy(false);
    if (!r.ok) {
      setError(r.error.code === 'NOT_FOUND' ? 'วันนี้ถูกเปิดรับจองแล้ว' : errorText(r));
      if (r.error.code === 'NOT_FOUND') {
        setConfirm(false);
        onReopened();
      }
      return;
    }
    setConfirm(false);
    toast({ text: `เปิดรับจอง ${label} อีกครั้งแล้ว` });
    onReopened();
  }

  return (
    <li ref={rowRef}>
      <Card>
        <div className="ui-stack ui-stack--sm" data-testid={`closed-date-${item.date}`}>
          <div className="ui-row ui-row--between">
            <div>
              <p className="u-strong">{label}{item.date === today ? ' (วันนี้)' : ''}</p>
              <p className="u-wrap-any">{item.reason}</p>
              <p className="u-small u-muted">ตั้งโดย {item.createdBy.displayName} · {formatInstant(item.createdAt)}</p>
            </div>
          </div>
          <div className="admin-actions">
            <Button variant="secondary" aria-expanded={expanded} aria-controls={panelId} onClick={onToggle} data-testid={`closed-impact-toggle-${item.date}`}>
              {expanded ? 'ซ่อนการจองที่ได้รับผลกระทบ' : 'ดูการจองที่ได้รับผลกระทบ'}
            </Button>
            <Button variant="tertiary" disabledReason={ownerReason} onClick={() => setConfirm(true)} data-testid={`closed-reopen-${item.date}`}>
              เปิดรับจองอีกครั้ง
            </Button>
          </div>
          {expanded ? <div id={panelId}><ImpactList date={item.date} mode="closed" /></div> : null}
        </div>
      </Card>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        alert
        busy={busy}
        title={`เปิดรับจอง ${label} อีกครั้ง?`}
        description="ลูกค้าและพนักงานจะจองวันนี้ได้ตามปกติ"
        testId="reopen-dialog"
        footer={
          <ButtonGroup>
            <Button variant="secondary" inactive={busy} onClick={() => setConfirm(false)} data-autofocus>ไม่เปิด</Button>
            <Button variant="primary" loading={busy} loadingLabel="กำลังบันทึก…" onClick={() => void reopen()} data-testid="reopen-confirm">เปิดรับจอง</Button>
          </ButtonGroup>
        }
      >
        {error ? <Alert tone="error" role="alert">{error}</Alert> : null}
      </Dialog>
    </li>
  );
}

function AddClosedDate({ today, existing, ownerReason, onCreated }: {
  today: string | null;
  existing: ReadonlySet<string>;
  ownerReason: string | null;
  onCreated: (date: string) => void;
}) {
  const toast = useToast();
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [affected, setAffected] = useState<number | null>(null);

  const valid = isValidLocalDate(date);
  let dateError: string | null = null;
  if (valid) {
    if (today && date < today) dateError = 'เลือกวันที่ผ่านมาแล้วไม่ได้';
    else if (!isOpenWeekday(date)) dateError = 'วันอาทิตย์ปิดอยู่แล้ว';
    else if (existing.has(date)) dateError = 'วันนี้ถูกตั้งเป็นวันปิดแล้ว';
  }
  const reasonError = reason.length > REASON_MAX ? `ชื่อวันปิดยาวได้ไม่เกิน ${REASON_MAX} ตัวอักษร` : null;
  const ready = valid && !dateError && !reasonError;
  const blockReason = ownerReason ?? (!valid ? 'เลือกวันที่ก่อน' : dateError ?? reasonError);

  async function submit() {
    setBusy(true);
    setServerError(null);
    const r = await staffApi.createClosedDate({ date, reason: reason.trim() });
    setBusy(false);
    if (!r.ok) {
      setServerError(errorText(r));
      return;
    }
    setConfirm(false);
    const n = r.data.affectedBookings.length;
    toast({ text: `ปิดรับจอง ${formatDate(date)} แล้ว${n ? ` · มี ${n} การจองที่ต้องติดต่อ` : ''}` });
    setReason('');
    setDate('');
    onCreated(date);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready || ownerReason) return;
    setServerError(null);
    setConfirm(true);
  }

  return (
    <section aria-labelledby="add-closed-title">
      <Card>
        <form className="ui-stack" onSubmit={onSubmit} noValidate data-testid="closed-date-form">
          <h2 id="add-closed-title">ปิดรับจองวันพิเศษ</h2>
          <DateField
            id="closed-date"
            label="วันที่"
            required
            min={today ?? undefined}
            today={today ?? undefined}
            value={date}
            error={dateError}
            onChange={(v) => {
              setDate(v);
              setAffected(null);
            }}
            hint={valid && !dateError ? formatDate(date) : 'เลือกวันจันทร์–เสาร์ ตั้งแต่วันนี้เป็นต้นไป'}
            testId="closed-date-input"
          />
          <TextField
            id="closed-reason"
            label="ชื่อวันปิด"
            required={false}
            hint="เช่น หยุดปีใหม่ · ลูกค้าเห็นข้อความนี้บนหน้าจอง · ไม่เกิน 100 ตัวอักษร"
            maxLength={REASON_MAX + 20}
            value={reason}
            error={reasonError}
            onChange={(e) => setReason(e.currentTarget.value)}
            data-testid="closed-reason-input"
          />
          {ready ? (
            <div className="ui-stack ui-stack--sm" aria-live="polite">
              <h3 className="u-strong">การจองในวันนี้</h3>
              <ImpactList date={date} mode="preview" onCount={setAffected} />
            </div>
          ) : null}
          <Button type="submit" variant="danger-solid" disabledReason={ready ? ownerReason : blockReason} data-testid="closed-date-submit">
            ปิดรับจองวันนี้
          </Button>
        </form>
      </Card>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        alert
        busy={busy}
        title={`ปิดรับจอง ${valid ? formatDate(date) : ''}?`}
        description={`ลูกค้าและพนักงานจะจองวันนี้ไม่ได้${affected ? ` การจองเดิม ${affected} รายการยังอยู่ คุณต้องติดต่อลูกค้าเอง` : ''}`}
        testId="close-date-dialog"
        footer={
          <ButtonGroup>
            <Button variant="secondary" inactive={busy} onClick={() => setConfirm(false)} data-autofocus>ไม่ปิด</Button>
            <Button variant="danger-solid" loading={busy} loadingLabel="กำลังบันทึก…" onClick={() => void submit()} data-testid="close-date-confirm">ปิดรับจอง</Button>
          </ButtonGroup>
        }
      >
        {serverError ? <Alert tone="error" role="alert" testId="close-date-error">{serverError}</Alert> : null}
      </Dialog>
    </section>
  );
}
