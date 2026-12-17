// /staff/bookings/new?room&date&start — "เพิ่มการจอง" (FR03, FR10): staff-mode picker + channel + customer
// fields. Beyond 30 days the booking is saved as PENDING approval and needs the "ลูกค้าองค์กร" checkbox.
// One Idempotency-Key per attempt, reused while the outcome is unknown.
import { useCallback, useEffect, useState } from 'react';
import {
  BOOKING_RULES, STAFF_SOURCES, daysBetween, fromIso, isReasonCode, isValidLocalDate, isValidLocalTime, normalizePartySize,
  normalizePhone, todayOf, type LocalDate, type StaffBookingSource,
} from '../../domain/index.ts';
import type { CreateStaffBookingResponse, StaffScheduleResponse } from '../../contracts/api-types.ts';
import {
  Alert, Button, Card, Checkbox, ComboField, ErrorSummary, Icon, PageTitle, RadioChips, TextAreaField, TextField, useToast, type SummaryItem,
} from '../../ui/index.ts';
import { staffApi } from '../../web/api-client/index.ts';
import { COPY, SOURCE_LABEL, fieldErrorText } from '../../web/copy/messages.th.ts';
import { formatDate, formatPhone, formatTimeRange } from '../../web/format.ts';
import { Link, navigate, useQueryState } from '../../web/router.tsx';
import { useOnline } from '../../web/state/resource.ts';
import { usePicker, type PickerValue } from '../shared/picker/usePicker.ts';
import { StaffSlotPicker } from './booking/StaffSlotPicker.tsx';
import { TOAST, mutationErrorText } from './booking/model.ts';
import { useCustomerSuggest } from './booking/useCustomerSuggest.ts';
import { useStaffMutation } from './booking/useStaffMutation.ts';
import './booking/booking.css';

type Field = 'source' | 'customerName' | 'phone' | 'partySize' | 'lineContact' | 'notes' | 'corporate';
const FIELD_ORDER: readonly Field[] = ['source', 'customerName', 'phone', 'partySize', 'lineContact', 'notes', 'corporate'];
const fid = (f: Field) => `nb-${f}`;

interface Form {
  source: StaffBookingSource | null;
  customerName: string;
  phone: string;
  partySize: string;
  lineContact: string;
  notes: string;
  corporate: boolean;
}

function validate(f: Form, needsCorporate: boolean): Partial<Record<Field, string>> {
  const e: Partial<Record<Field, string>> = {};
  if (!f.source) e.source = fieldErrorText('source', 'REQUIRED_FIELD');
  if (!f.customerName.trim()) e.customerName = fieldErrorText('customerName', 'REQUIRED_FIELD');
  else if (f.customerName.trim().length > BOOKING_RULES.nameMaxLength) e.customerName = fieldErrorText('customerName', 'INVALID_FIELD');
  if (!f.phone.trim()) e.phone = fieldErrorText('phone', 'REQUIRED_FIELD');
  else if (!normalizePhone(f.phone)) e.phone = fieldErrorText('phone', 'INVALID_PHONE');
  if (!f.partySize.trim()) e.partySize = fieldErrorText('partySize', 'REQUIRED_FIELD');
  else if (normalizePartySize(f.partySize) === null) e.partySize = fieldErrorText('partySize', 'INVALID_PARTY_SIZE');
  if (f.lineContact.trim().length > BOOKING_RULES.lineMaxLength) e.lineContact = fieldErrorText('lineContact', 'INVALID_FIELD');
  if (f.notes.trim().length > BOOKING_RULES.notesMaxLength) e.notes = fieldErrorText('notes', 'INVALID_FIELD');
  if (needsCorporate && !f.corporate) e.corporate = 'กรุณายืนยันว่าคำขอนี้มาจากลูกค้าองค์กร';
  return e;
}

export default function NewBookingPage() {
  const [q] = useQueryState();
  const toast = useToast();
  const online = useOnline();
  const m = useStaffMutation();
  const clientToday = todayOf(Date.now());
  const [pick, setPick] = useState<PickerValue>(() => {
    const d = q.get('date');
    const s = q.get('start');
    return {
      date: d && isValidLocalDate(d) && d >= clientToday ? d : clientToday,
      roomId: q.get('room') || null,
      start: s && isValidLocalTime(s) ? s : null,
      duration: null,
    };
  });
  const [form, setForm] = useState<Form>({ source: null, customerName: '', phone: '', partySize: '', lineContact: '', notes: '', corporate: false });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [summaryKey, setSummaryKey] = useState(0);
  const [submitError, setSubmitError] = useState<{ text: string; unknown: boolean; conflict: boolean } | null>(null);
  const [closedLabel, setClosedLabel] = useState<string | undefined>(undefined);

  const onPick = useCallback((patch: Partial<PickerValue>) => {
    setPick((p) => ({ ...p, ...patch }));
    setSubmitError(null);
  }, []);
  const model = usePicker<StaffScheduleResponse>(pick, onPick, staffApi.schedule, { channel: 'STAFF', closedLabel });
  useEffect(() => {
    setClosedLabel(model.resource.data?.closed?.reason ?? undefined);
  }, [model.resource.data]);

  const today = model.serverNow ? todayOf(fromIso(model.serverNow)) : clientToday;
  const needsApproval = daysBetween(today, pick.date) > BOOKING_RULES.approvalRequiredBeyondDays;
  const busy = m.busy !== null;

  const suggestions = useCustomerSuggest(form.customerName, online);
  function pickCustomer(key: string) {
    const c = suggestions.find((x) => `${x.customerName}|${x.phone}` === key);
    if (!c) return;
    setForm((f) => ({ ...f, customerName: c.customerName, phone: c.phone, lineContact: c.lineContact ?? f.lineContact }));
    setErrors((e) => {
      const { customerName: _n, phone: _p, lineContact: _l, ...rest } = e;
      return rest;
    });
  }

  function set<K extends keyof Form>(k: K, v: Form[K]) {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k as Field]) setErrors((e) => ({ ...e, [k]: undefined }));
  }

  const pickReason = model.resource.loading ? 'กำลังโหลดเวลาว่าง…'
    : !pick.roomId ? 'เลือกห้องก่อน'
      : !pick.start || !model.starts?.some((c) => c.start === pick.start && c.available) ? 'เลือกเวลาเริ่มก่อน'
        : !model.complete ? 'เลือกระยะเวลาก่อน' : null;

  function handleResult(r: Awaited<ReturnType<typeof staffApi.createBooking>> | null) {
    if (!r) return;
    if (r.ok) {
      const b = r.data.booking;
      toast({ text: b.status.approval === 'PENDING' ? TOAST.createdPending() : TOAST.created(b) });
      if (r.data.capacityWarning) toast({ text: `จำนวนคนเกินความจุห้อง · ตรวจกับลูกค้าอีกครั้ง` });
      navigate(`/staff?date=${b.date}&hl=${b.bookingId}`);
      return;
    }
    const code = r.error.code;
    const fe = r.error.fieldErrors;
    if (fe && Object.keys(fe).length > 0) {
      const next: Partial<Record<Field, string>> = {};
      for (const [f, c] of Object.entries(fe)) {
        if ((FIELD_ORDER as readonly string[]).includes(f) && typeof c === 'string' && isReasonCode(c)) next[f as Field] = fieldErrorText(f, c);
      }
      if (Object.keys(next).length > 0) {
        setErrors(next);
        setSummaryKey((k) => k + 1);
        return;
      }
    }
    if (code === 'SLOT_CONFLICT' || code === 'CLOSED_DATE' || code === 'PAST_TIME') void model.resource.reload();
    setSubmitError({ text: mutationErrorText(r), unknown: code === 'OUTCOME_UNKNOWN', conflict: code === 'SLOT_CONFLICT' });
  }

  async function submit() {
    if (busy || pickReason || !online) return;
    const e = validate(form, needsApproval);
    setErrors(e);
    if (Object.keys(e).length > 0) {
      setSummaryKey((k) => k + 1);
      return;
    }
    setSubmitError(null);
    const body = {
      roomId: pick.roomId as string,
      date: pick.date,
      start: pick.start as string,
      end: model.end as string,
      customerName: form.customerName.trim(),
      phone: normalizePhone(form.phone) ?? form.phone,
      partySize: normalizePartySize(form.partySize) ?? form.partySize,
      source: form.source as StaffBookingSource,
      ...(form.lineContact.trim() ? { lineContact: form.lineContact.trim() } : {}),
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
    };
    handleResult(await m.run<CreateStaffBookingResponse>('create', (key) => staffApi.createBooking(body, key)));
  }

  const summary: SummaryItem[] = FIELD_ORDER.filter((f) => errors[f]).map((f) => ({ fieldId: fid(f), message: errors[f] as string }));
  const selection = pick.roomId && pick.start && model.end
    ? `${model.schedule?.rooms.find((r) => r.roomId === pick.roomId)?.displayName ?? pick.roomId} · ${formatDate(pick.date)} · ${formatTimeRange(pick.start, model.end)}`
    : null;

  return (
    <div className="ui-stack ui-stack--lg sb-form-page">
      <Link to={`/staff?date=${pick.date}`} className="ui-link-btn" data-testid="new-back"><Icon name="arrowLeft" /> กลับไปตารางห้อง</Link>
      <PageTitle>เพิ่มการจอง</PageTitle>
      <ErrorSummary items={summary} focusKey={summaryKey} />
      <StaffSlotPicker value={pick} onChange={onPick} model={model} today={today} />
      {needsApproval ? (
        <Alert tone="warning" role="status" testId="needs-approval">
          วันที่เกิน 30 วัน: ระบบจะบันทึกเป็น &apos;รอร้านอนุมัติ&apos; และกันห้องไว้ทันที แจ้งเจ้าของทาง LINE หรือโทรหลังบันทึก
        </Alert>
      ) : null}
      <Card as="form" className="ui-stack" noValidate aria-labelledby="nb-form-title" aria-busy={busy || undefined} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <h2 id="nb-form-title" className="sb-detail__h">ข้อมูลผู้จอง</h2>
        <div id={fid('source')} tabIndex={-1}>
          <RadioChips
            legend="ช่องทาง"
            required
            name="nb-source"
            value={form.source}
            onChange={(v) => set('source', v)}
            error={errors.source ?? null}
            testId="nb-source"
            options={STAFF_SOURCES.map((s) => ({ value: s, label: SOURCE_LABEL[s] ?? s, testId: `nb-source-${s}` }))}
          />
        </div>
        <ComboField
          id={fid('customerName')} label="ชื่อผู้จอง" required value={form.customerName} maxLength={BOOKING_RULES.nameMaxLength + 20}
          hint="พิมพ์ชื่อหรือเบอร์อย่างน้อย 2 ตัว เพื่อเลือกลูกค้าที่เคยจอง (เติมเบอร์และ LINE ให้)"
          error={errors.customerName} onChange={(e) => set('customerName', e.currentTarget.value)} data-testid="nb-name"
          listLabel="ลูกค้าที่เคยจอง" testId="nb-name-suggest" onPick={pickCustomer}
          options={suggestions.map((c) => ({
            key: `${c.customerName}|${c.phone}`,
            label: c.customerName,
            detail: `${formatPhone(c.phone)}${c.lineContact ? ` · LINE ${c.lineContact}` : ''} · จอง ${c.bookings} ครั้ง`,
          }))}
        />
        <TextField id={fid('phone')} label="เบอร์โทร" required type="tel" inputMode="tel" autoComplete="off" hint="ตัวเลข 9–10 หลัก เช่น 0812345678" value={form.phone} error={errors.phone} onChange={(e) => set('phone', e.currentTarget.value)} data-testid="nb-phone" />
        <TextField id={fid('partySize')} label="จำนวนผู้ใช้ห้อง (คน)" required type="number" min={1} max={BOOKING_RULES.maxPartySize} step={1} inputMode="numeric" value={form.partySize} error={errors.partySize} onChange={(e) => set('partySize', e.currentTarget.value)} data-testid="nb-party" />
        <TextField id={fid('lineContact')} label="LINE ID" required={false} value={form.lineContact} error={errors.lineContact} onChange={(e) => set('lineContact', e.currentTarget.value)} data-testid="nb-line" />
        <TextAreaField id={fid('notes')} label="หมายเหตุ" required={false} rows={3} value={form.notes} error={errors.notes} hint={`ไม่เกิน ${BOOKING_RULES.notesMaxLength} ตัวอักษร`} onChange={(e) => set('notes', e.currentTarget.value)} data-testid="nb-notes" />
        {needsApproval ? (
          <div id={fid('corporate')} tabIndex={-1} className="ui-stack ui-stack--sm">
            <Checkbox label="คำขอนี้มาจากลูกค้าองค์กร (จำเป็น)" checked={form.corporate} onChange={(v) => set('corporate', v)} testId="nb-corporate" />
            {errors.corporate ? <p className="ui-field__error">{errors.corporate}</p> : null}
          </div>
        ) : null}
        {selection ? <p className="u-strong" data-testid="nb-selection">{selection}</p> : null}
        {m.checking ? <Alert tone="info" role="status">ยังไม่ทราบผลการบันทึก (การเชื่อมต่อขาด) กำลังตรวจสอบ…</Alert> : null}
        {submitError ? (
          <Alert
            tone="error"
            role="alert"
            testId="nb-error"
            actions={submitError.unknown ? <Button variant="secondary" icon="refresh" onClick={async () => handleResult(await m.retryLast<CreateStaffBookingResponse>())}>ตรวจผลอีกครั้ง</Button> : null}
          >
            {submitError.text}
          </Alert>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          fullWidth
          loading={busy}
          loadingLabel={m.checking ? 'กำลังตรวจผล…' : COPY.saving}
          disabledReason={!online ? COPY.offline : pickReason}
          data-testid="nb-submit"
        >
          บันทึกการจอง
        </Button>
      </Card>
    </div>
  );
}
