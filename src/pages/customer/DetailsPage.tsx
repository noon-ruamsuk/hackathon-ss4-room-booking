// /book/details?room&date&start&end: the booking form (docs/ux-flows.md §2.2 step 5, §2.3).
// Re-checks the selection on open, validates on blur after touch and on submit, sends one Idempotency-Key
// per attempt and resends the same key after OUTCOME_UNKNOWN ("ตรวจผลอีกครั้ง").
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { CreatePublicBookingRequest } from '../../contracts/api-types.ts';
import { BOOKING_RULES, getEndOptions, getStartOptions, isReasonCode, isValidLocalDate, isValidLocalTime, type ReasonCode } from '../../domain/index.ts';
import { Alert, Button, Card, ErrorSummary, LoadErrorPanel, PageTitle, TextAreaField, TextField, type SummaryItem } from '../../ui/index.ts';
import { publicApi, type ApiFail } from '../../web/api-client/index.ts';
import { checkAll, checkField, clearDraft, FIELD_ORDER, keyForSubmit, loadDraft, saveDraft, saveResult, type DraftFields, type FieldErrors, type FieldName } from '../../web/booking/draft.ts';
import { alternativeSlots, messageFor, type AltSlot } from '../../web/booking/slot-model.ts';
import { fieldErrorText, reasonText } from '../../web/copy/messages.th.ts';
import { formatTimeRange } from '../../web/format.ts';
import { navigate, useLocation } from '../../web/router.tsx';
import { useMeta } from '../../web/state/meta.tsx';
import { useResource } from '../../web/state/resource.ts';
import { KeyConditionsNotice, SelectionLine } from './parts.tsx';
import './customer.css';

const LABEL: Record<FieldName, string> = {
  customerName: 'ชื่อผู้จอง', phone: 'เบอร์โทร', partySize: 'จำนวนผู้ใช้ห้อง', lineContact: 'LINE ID', notes: 'หมายเหตุ',
};
const FIELD_ID = (f: FieldName) => `f-${f}`;

type Banner =
  | { kind: 'unknown'; stillUnknown: boolean }
  | { kind: 'notSaved' }
  | { kind: 'conflict' }
  | { kind: 'error'; text: string };

export default function DetailsPage() {
  const { query } = useLocation();
  const sel = {
    roomId: query.get('room') ?? '',
    date: query.get('date') ?? '',
    start: query.get('start') ?? '',
    end: query.get('end') ?? '',
  };
  const selectionKey = `${sel.roomId}|${sel.date}|${sel.start}|${sel.end}`;
  const wellFormed = !!sel.roomId && isValidLocalDate(sel.date) && isValidLocalTime(sel.start) && isValidLocalTime(sel.end);
  const backQuery = new URLSearchParams(wellFormed ? { date: sel.date, room: sel.roomId } : {}).toString();
  const backHref = backQuery ? `/book?${backQuery}` : '/book';
  const nothingPicked = !sel.roomId && !sel.date && !sel.start && !sel.end;

  const meta = useMeta();
  const schedule = useResource(wellFormed ? `schedule:${sel.date}` : null, () => publicApi.schedule(sel.date));

  // Re-check the selection with the same domain rules at serverNow.
  const selectionError = useMemo((): string | null => {
    if (nothingPicked) return 'ยังไม่ได้เลือกวัน ห้อง และเวลา กรุณาเลือกก่อนกรอกข้อมูล';
    if (!wellFormed) return 'ข้อมูลวัน ห้อง หรือเวลาในลิงก์ไม่ครบ กรุณาเลือกใหม่';
    const s = schedule.data;
    if (!s) return null;
    if (!s.schedule.rooms.some((r) => r.roomId === sel.roomId)) return 'ไม่พบห้องที่เลือก กรุณาเลือกห้องใหม่';
    const start = getStartOptions(s.schedule, sel.roomId, sel.date, s.serverNow, 'WEB').find((o) => o.start === sel.start);
    const ctx = { schedule: s.schedule, roomId: sel.roomId, date: sel.date, start: sel.start, serverNow: s.serverNow, channel: 'WEB' as const, closedLabel: s.closedLabel ?? undefined };
    if (!start) return reasonText('INVALID_SLOT_MINUTE');
    if (start.reason) return messageFor(start.reason, ctx);
    const end = getEndOptions(s.schedule, sel.roomId, sel.date, sel.start, s.serverNow, 'WEB').find((o) => o.end === sel.end);
    if (!end) return reasonText('OUTSIDE_HOURS');
    return end.reason ? messageFor(end.reason, ctx) : null;
  }, [nothingPicked, wellFormed, schedule.data, sel.roomId, sel.date, sel.start, sel.end]);

  const room = meta.data?.rooms.find((r) => r.roomId === sel.roomId) ?? schedule.data?.schedule.rooms.find((r) => r.roomId === sel.roomId) ?? null;

  const [draft, setDraft] = useState(loadDraft);
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [summary, setSummary] = useState<{ items: SummaryItem[]; key: number }>({ items: [], key: 0 });
  const [sending, setSending] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(() => (draft.idempotencyKey && draft.keyFor === selectionKey ? { kind: 'unknown', stillUnknown: false } : null));
  const bannerTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => saveDraft(draft), [draft]);
  useEffect(() => {
    if (banner) bannerTitle.current?.focus();
  }, [banner]);

  const fields = draft.fields;
  const setField = (f: FieldName, v: string) => {
    setDraft((d) => ({ ...d, fields: { ...d.fields, [f]: v } }));
    if (touched[f] && errors[f]) setErrors((e) => ({ ...e, [f]: checkField(f, v) ?? undefined }));
  };
  const blur = (f: FieldName) => {
    setTouched((t) => ({ ...t, [f]: true }));
    setErrors((e) => ({ ...e, [f]: checkField(f, fields[f]) ?? undefined }));
  };

  const party = Number(fields.partySize.trim());
  const overCapacity = !!room && Number.isInteger(party) && party > 0 && room.capacity != null && party > room.capacity;
  const bigger = overCapacity && meta.data ? meta.data.rooms.filter((r) => r.capacity != null && r.capacity >= party).sort((a, b) => (a.capacity ?? 0) - (b.capacity ?? 0))[0] : undefined;

  function showErrors(e: FieldErrors) {
    setErrors(e);
    setTouched(Object.fromEntries(FIELD_ORDER.map((f) => [f, true])));
    const items = FIELD_ORDER.filter((f) => e[f]).map((f) => ({ fieldId: FIELD_ID(f), message: e[f] as string }));
    setSummary((s) => ({ items, key: s.key + 1 }));
  }

  async function applyServerError(fail: ApiFail) {
    const code = fail.error.code;
    if (code === 'OUTCOME_UNKNOWN') {
      setBanner({ kind: 'unknown', stillUnknown: banner?.kind === 'unknown' });
      return;
    }
    // A definite answer: this key is finished.
    setDraft((d) => ({ ...d, idempotencyKey: null, keyFor: null }));
    if (fail.error.fieldErrors && Object.keys(fail.error.fieldErrors).length) {
      const e: FieldErrors = {};
      for (const [f, c] of Object.entries(fail.error.fieldErrors)) {
        if ((FIELD_ORDER as readonly string[]).includes(f) && isReasonCode(c)) e[f as FieldName] = fieldErrorText(f, c);
      }
      if (Object.keys(e).length) {
        showErrors(e);
        setBanner(null);
        return;
      }
    }
    if (code === 'SLOT_CONFLICT') {
      setBanner({ kind: 'conflict' });
      void schedule.reload();
      return;
    }
    const wasUnknown = banner?.kind === 'unknown';
    if (wasUnknown && fail.status >= 400 && fail.status < 500) {
      setBanner({ kind: 'notSaved' });
      return;
    }
    // Rule errors (closed date, lead time, past time…) get the same wording as the picker, with the date and
    // the earliest start, and the day is reloaded so "เลือกเวลาใหม่" shows the new state.
    const fresh = fail.status === 422 ? await publicApi.schedule(sel.date) : null;
    const s = fresh?.ok ? fresh.data : schedule.data;
    const text = s && fail.serverNow
      ? messageFor(code as ReasonCode, { schedule: s.schedule, roomId: sel.roomId, date: sel.date, start: sel.start, serverNow: fail.serverNow, channel: 'WEB', closedLabel: s.closedLabel ?? undefined })
      : reasonText(code as ReasonCode, {}, 'customer');
    if (fail.status === 422) void schedule.reload();
    setBanner({ kind: 'error', text });
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (sending) return;
    const errs = checkAll(fields);
    if (Object.keys(errs).length) {
      showErrors(errs);
      return;
    }
    setSummary({ items: [], key: summary.key });
    const d = keyForSubmit(draft, selectionKey);
    setDraft(d);
    saveDraft(d);
    const body: CreatePublicBookingRequest = {
      roomId: sel.roomId, date: sel.date, start: sel.start, end: sel.end,
      customerName: fields.customerName.trim(), phone: fields.phone.trim(), partySize: fields.partySize.trim(),
      ...(fields.lineContact.trim() ? { lineContact: fields.lineContact.trim() } : {}),
      ...(fields.notes.trim() ? { notes: fields.notes.trim() } : {}),
    };
    setSending(true);
    const r = await publicApi.createBooking(body, d.idempotencyKey as string);
    if (r.ok) {
      setSending(false);
      saveResult({ booking: r.data.booking, capacityWarning: r.data.capacityWarning, savedAt: r.data.serverNow });
      clearDraft();
      navigate(`/book/done/${encodeURIComponent(r.data.booking.publicRef)}`, { replace: true });
      return;
    }
    await applyServerError(r);
    setSending(false);
  }

  if (!wellFormed || (selectionError && !banner)) {
    return (
      <>
        <PageTitle>กรอกข้อมูลผู้จอง</PageTitle>
        <LoadErrorPanel title={nothingPicked ? 'ยังไม่ได้เลือกเวลา' : 'ช่วงเวลาที่เลือกใช้ไม่ได้แล้ว'} retryLabel="กลับไปเลือกเวลา" onRetry={() => navigate(backHref)} testId="selection-invalid">
          {selectionError ?? reasonText('INVALID_SLOT_MINUTE')}
        </LoadErrorPanel>
      </>
    );
  }

  const time = formatTimeRange(sel.start, sel.end);
  const primaryLabel = banner?.kind === 'unknown' ? 'ตรวจผลอีกครั้ง' : 'ส่งการจอง';

  return (
    <div className="ui-stack ui-stack--lg form-narrow">
      <div className="ui-stack ui-stack--sm">
        <PageTitle>กรอกข้อมูลผู้จอง</PageTitle>
        <Card className="ui-row ui-row--between">
          {room ? <SelectionLine roomName={room.displayName} date={sel.date} start={sel.start} end={sel.end} /> : <span>{time}</span>}
          <Button variant="tertiary" icon="arrowLeft" onClick={() => navigate(backHref)} data-testid="change-time">เปลี่ยนเวลา</Button>
        </Card>
      </div>

      <ErrorSummary items={summary.items} focusKey={summary.key} />

      <form className="ui-stack" noValidate aria-busy={sending || undefined} onSubmit={(e) => void submit(e)} data-testid="booking-form">
        <TextField id={FIELD_ID('customerName')} label={LABEL.customerName} required autoComplete="name" value={fields.customerName}
          readOnly={sending} error={touched.customerName ? errors.customerName : null} maxLength={100}
          onChange={(e) => setField('customerName', e.currentTarget.value)} onBlur={() => blur('customerName')} data-testid="field-customerName" />
        <TextField id={FIELD_ID('phone')} label={LABEL.phone} required type="tel" inputMode="tel" autoComplete="tel" value={fields.phone}
          hint="เช่น 0812345678 ร้านใช้เบอร์นี้โทรยืนยัน" readOnly={sending} error={touched.phone ? errors.phone : null}
          onChange={(e) => setField('phone', e.currentTarget.value)} onBlur={() => blur('phone')} data-testid="field-phone" />
        <TextField id={FIELD_ID('partySize')} label={LABEL.partySize} required type="number" min={1} max={BOOKING_RULES.maxPartySize} step={1} inputMode="numeric" value={fields.partySize}
          readOnly={sending} error={touched.partySize ? errors.partySize : null}
          hint={room?.capacity != null ? `${room.displayName} จุได้ ${room.capacity} คน` : undefined}
          after={overCapacity && room ? (
            <p role="status" className="ui-field__hint" data-testid="capacity-warning">
              {room.displayName} จุได้ {room.capacity} คน คุณระบุ {party} คน อาจนั่งไม่สะดวก
              {bigger ? ` แนะนำ${bigger.displayName} (${bigger.capacity} คน)` : ''} · ยังส่งการจองได้
            </p>
          ) : null}
          onChange={(e) => setField('partySize', e.currentTarget.value)} onBlur={() => blur('partySize')} data-testid="field-partySize" />
        <TextField id={FIELD_ID('lineContact')} label={LABEL.lineContact} value={fields.lineContact} readOnly={sending}
          error={touched.lineContact ? errors.lineContact : null} maxLength={100}
          onChange={(e) => setField('lineContact', e.currentTarget.value)} onBlur={() => blur('lineContact')} data-testid="field-lineContact" />
        <TextAreaField id={FIELD_ID('notes')} label={LABEL.notes} value={fields.notes} readOnly={sending} rows={3}
          error={touched.notes ? errors.notes : null} maxLength={500}
          onChange={(e) => setField('notes', e.currentTarget.value)} onBlur={() => blur('notes')} data-testid="field-notes" />

        <KeyConditionsNotice />

        {banner ? (
          <SubmitBanner banner={banner} titleRef={bannerTitle} room={room?.displayName ?? sel.roomId} time={time} backHref={backHref}
            alternatives={banner.kind === 'conflict' && schedule.data ? alternativeSlots(schedule.data.schedule, schedule.data.serverNow, sel, 'WEB') : []}
            onPick={(a) => { setBanner(null); navigate(`/book/details?${new URLSearchParams({ room: a.roomId, date: sel.date, start: a.start, end: a.end }).toString()}`, { replace: true }); }} />
        ) : null}

        {sending ? <p className="u-sr" role="status">กำลังส่งการจอง…</p> : null}
        <Button type="submit" variant="primary" fullWidth loading={sending} loadingLabel="กำลังส่งการจอง…" data-testid="submit-booking">
          {primaryLabel}
        </Button>
      </form>
    </div>
  );
}

function SubmitBanner({ banner, titleRef, room, time, backHref, alternatives, onPick }: { banner: Banner; titleRef: RefObject<HTMLHeadingElement | null>; room: string; time: string; backHref: string; alternatives: AltSlot[]; onPick: (a: AltSlot) => void }) {
  switch (banner.kind) {
    case 'unknown':
      return (
        <Alert ref={titleRef} focusableTitle tone="warning" role="alert" title="ยังไม่ทราบผลการจอง" testId="outcome-unknown">
          {reasonText('OUTCOME_UNKNOWN', {}, 'customer')}
          {banner.stillUnknown ? <> ยังติดต่อระบบไม่ได้ หากรีบ โปรดโทรหาร้านและแจ้ง {room} เวลา {time}</> : null}
        </Alert>
      );
    case 'notSaved':
      return (
        <Alert ref={titleRef} focusableTitle tone="info" role="alert" title="ยังไม่ได้บันทึกการจอง" testId="not-saved">
          ยังไม่ได้บันทึกการจอง ยังไม่มีการกันห้อง ข้อมูลที่กรอกยังอยู่ครบ กดส่งการจองได้อีกครั้ง
        </Alert>
      );
    case 'conflict':
      return (
        <Alert ref={titleRef} focusableTitle tone="error" role="alert" title="ช่วงเวลานี้เพิ่งมีคนจองไป" testId="slot-taken"
          actions={<Button variant="secondary" onClick={() => navigate(backHref)} data-testid="pick-new-time">เลือกเวลาใหม่</Button>}>
          <p>ขออภัย {room} เวลา {time} ถูกจองไปก่อนที่คุณจะกดส่ง ข้อมูลที่กรอกไว้ยังอยู่ครบ เลือกเวลาใหม่แล้วส่งได้ทันที</p>
          {alternatives.length ? (
            <div className="ui-stack ui-stack--sm">
              <p className="u-strong">ช่วงที่ยังว่าง</p>
              <ul className="ui-row" aria-label="ช่วงที่ยังว่าง">
                {alternatives.map((a) => (
                  <li key={`${a.roomId}${a.start}`}>
                    <Button variant="secondary" onClick={() => onPick(a)} data-testid={`alt-${a.roomId}-${a.start.replace(':', '')}`}>
                      {a.roomName} · {formatTimeRange(a.start, a.end)}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Alert>
      );
    default:
      return <Alert ref={titleRef} focusableTitle tone="error" role="alert" title="ส่งการจองไม่สำเร็จ" testId="submit-error">{banner.text}</Alert>;
  }
}

export type { DraftFields };
