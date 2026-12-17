// /book: date → room → start → duration, then "ถัดไป: กรอกข้อมูล" (docs/ux-flows.md §2.2 steps 1–4).
// The selection lives in the URL (?date&room&start&dur) so back/forward and reload keep it.
import { useEffect, useRef, useState } from 'react';
import { addDays, fromIso, isValidLocalDate, isValidLocalTime, todayOf, type LocalDate } from '../../domain/index.ts';
import { Alert, Button, Card, LiveRegion, LoadErrorPanel, PageTitle, StaleDataBanner, StickyBar } from '../../ui/index.ts';
import { publicApi } from '../../web/api-client/index.ts';
import { messageFor, isOpenWeekday, lastBookableDate } from '../../web/booking/slot-model.ts';
import { reasonText } from '../../web/copy/messages.th.ts';
import { formatDate } from '../../web/format.ts';
import { navigate, useQueryState } from '../../web/router.tsx';
import { useMeta } from '../../web/state/meta.tsx';
import { BP, useMinWidth } from '../../web/state/media.ts';
import { DateStrip } from '../shared/picker/DateStrip.tsx';
import { DurationPicker, RoomPicker, SlotLegend, StartTimePicker } from '../shared/picker/SlotPickers.tsx';
import { usePicker, type PickerValue } from '../shared/picker/usePicker.ts';
import { SelectionLine } from './parts.tsx';
import './customer.css';

function nextOpenDay(d: LocalDate): LocalDate {
  let x = addDays(d, 1);
  for (let i = 0; i < 7 && !isOpenWeekday(x); i += 1) x = addDays(x, 1);
  return x;
}

export default function BookPage() {
  const meta = useMeta();
  const [q, setQ] = useQueryState();
  const today = meta.data?.today ?? (meta.data ? todayOf(fromIso(meta.data.serverNow)) : null);

  if (meta.error && !meta.data) {
    return (
      <>
        <PageTitle>จองห้องประชุม</PageTitle>
        <LoadErrorPanel title="โหลดข้อมูลร้านไม่สำเร็จ" onRetry={() => void meta.reload()} retrying={meta.refreshing}>
          {/* A load failure: never the "booking not saved" copy of a failed submit. */}
          {meta.error.network ? 'ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่' : 'ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง'}
        </LoadErrorPanel>
      </>
    );
  }
  if (!today) {
    return (
      <>
        <PageTitle>จองห้องประชุม</PageTitle>
        <div aria-busy="true" className="u-muted" role="status">กำลังโหลด…</div>
      </>
    );
  }
  return <BookPicker today={today} q={q} setQ={setQ} />;
}

function BookPicker({ today, q, setQ }: { today: LocalDate; q: URLSearchParams; setQ: ReturnType<typeof useQueryState>[1] }) {
  const last = lastBookableDate(today, 'WEB');
  const qDate = q.get('date');
  const dateFromUrl = qDate && isValidLocalDate(qDate) && qDate >= today && qDate <= last ? qDate : null;
  const qStart = q.get('start');
  const qDur = Number(q.get('dur'));
  const value: PickerValue = {
    date: dateFromUrl ?? (isOpenWeekday(today) ? today : nextOpenDay(today)),
    roomId: q.get('room'),
    start: qStart && isValidLocalTime(qStart) ? qStart : null,
    duration: Number.isFinite(qDur) && qDur > 0 ? qDur : null,
  };

  const onChange = (patch: Partial<PickerValue>) => {
    const out: Record<string, string | null> = {};
    if (patch.date !== undefined) out['date'] = patch.date;
    if (patch.roomId !== undefined) out['room'] = patch.roomId;
    if (patch.start !== undefined) out['start'] = patch.start;
    if (patch.duration !== undefined) out['dur'] = patch.duration === null ? null : String(patch.duration);
    setQ(out);
  };

  const [closedLabel, setClosedLabel] = useState<string | undefined>(undefined);
  const model = usePicker(value, onChange, publicApi.schedule, { channel: 'WEB', closedLabel });
  const { schedule, serverNow, resource } = model;
  const labelFromApi = resource.data?.closedLabel ?? undefined;
  useEffect(() => setClosedLabel(labelFromApi), [labelFromApi]);
  const [dayNote, setDayNote] = useState('');
  const wide = useMinWidth(BP.md);

  // Default room: the first room (rooms are few; the customer changes it in one tap). An unknown room in the URL
  // (hand-edited link) is replaced the same way.
  useEffect(() => {
    if (schedule && schedule.rooms[0] && !schedule.rooms.some((r) => r.roomId === value.roomId)) onChange(value.roomId ? { roomId: schedule.rooms[0].roomId, start: null } : { roomId: schedule.rooms[0].roomId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule, value.roomId]);

  // Today with nothing left to book → move to the next open day once, and say so.
  const movedOnce = useRef(false);
  useEffect(() => {
    if (movedOnce.current || dateFromUrl || !model.counts || !schedule || schedule.date !== today) return;
    movedOnce.current = true;
    if (Object.values(model.counts).every((n) => n === 0)) {
      const next = nextOpenDay(today);
      setDayNote(`วันนี้ไม่มีช่วงที่จองผ่านเว็บได้แล้ว แสดงวัน ${formatDate(next)}`);
      onChange({ date: next, start: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.counts, schedule]);

  const room = schedule?.rooms.find((r) => r.roomId === value.roomId) ?? null;
  const closedReason = schedule?.closedBy === 'SUNDAY' ? 'CLOSED_SUNDAY' : schedule?.closedBy === 'SPECIAL' ? 'CLOSED_DATE' : null;
  const missing = !value.roomId ? 'เลือกห้องก่อน' : !model.starts?.some((c) => c.start === value.start && c.available) ? 'เลือกเวลาเริ่มก่อน' : !model.complete ? 'เลือกระยะเวลาก่อน' : null;

  function goNext() {
    if (!model.complete || !value.roomId || !value.start || !model.end) return;
    const qs = new URLSearchParams({ room: value.roomId, date: value.date, start: value.start, end: model.end });
    navigate(`/book/details?${qs.toString()}`);
  }

  const summary = room && value.start && model.end ? (
    <SelectionLine roomName={room.displayName} date={value.date} start={value.start} end={model.end} />
  ) : (
    <span className="u-muted">{room ? `${room.displayName} · ${formatDate(value.date)}` : formatDate(value.date)}</span>
  );
  const nextButton = (
    <Button variant="primary" fullWidth disabledReason={missing} onClick={goNext} data-testid="go-details">ถัดไป: กรอกข้อมูล</Button>
  );

  return (
    <>
      <div className="ui-stack ui-stack--sm">
        <PageTitle>จองห้องประชุม</PageTitle>
        <p className="u-muted">เลือกวัน ห้อง และเวลา · จองได้ครั้งละ 1–4 ชั่วโมง ทุกช่วง 30 นาที · ร้านเว้นเวลาทำความสะอาด 30 นาทีหลังการจอง</p>
      </div>
      <LiveRegion text={dayNote || model.announcement} testId="picker-live" />
      <div className="book-layout">
        <div className="ui-stack ui-stack--lg">
          <section className="book-section" aria-labelledby="h-date">
            <h2 id="h-date">1. เลือกวัน</h2>
            <DateStrip today={today} value={value.date} channel="WEB" headingId="h-date" onChange={(d) => { setDayNote(''); onChange({ date: d, start: null }); }} />
          </section>

          {resource.stale && resource.updatedAt ? <StaleDataBanner updatedAt={resource.updatedAt} onRetry={() => void resource.reload()} /> : null}
          {resource.error && !resource.data ? (
            <LoadErrorPanel title="โหลดตารางห้องไม่สำเร็จ" onRetry={() => void resource.reload()} retrying={resource.refreshing}>
              {resource.error.network ? 'ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่' : reasonText(resource.error.error.code, {}, 'customer')}
            </LoadErrorPanel>
          ) : closedReason && schedule && serverNow ? (
            <Alert tone="warning" title="ร้านปิดวันนี้" role="status" testId="closed-day">
              {closedReason === 'CLOSED_DATE'
                ? messageFor('CLOSED_DATE', { schedule, roomId: '', date: value.date, serverNow, channel: 'WEB', closedLabel })
                : reasonText('CLOSED_SUNDAY')}
            </Alert>
          ) : (
            <>
              <section className="book-section" aria-labelledby="h-room">
                <h2 id="h-room">2. เลือกห้อง</h2>
                {schedule ? (
                  <RoomPicker rooms={schedule.rooms} value={value.roomId} counts={model.counts} headingId="h-room" onChange={(r) => onChange({ roomId: r, start: null })} />
                ) : (
                  <div aria-busy="true" />
                )}
              </section>
              <section className="book-section" aria-labelledby="h-start">
                <h2 id="h-start">3. เลือกเวลาเริ่ม</h2>
                <StartTimePicker chips={model.starts} value={value.start} loading={resource.loading} showSkeleton={model.showSkeleton} headingId="h-start" onChange={(s) => onChange({ start: s })} />
                <SlotLegend channel="WEB" />
              </section>
              <section className="book-section" aria-labelledby="h-dur">
                <h2 id="h-dur">4. เลือกระยะเวลา</h2>
                {model.durations ? (
                  <DurationPicker chips={model.durations} value={value.duration} headingId="h-dur" onChange={(m) => onChange({ duration: m })} />
                ) : (
                  <p className="u-muted u-small" data-testid="duration-placeholder">เลือกเวลาเริ่มก่อน แล้วระบบจะแสดงระยะเวลาที่จองได้</p>
                )}
              </section>
            </>
          )}
        </div>
        {wide ? (
          <aside className="book-aside" aria-label="สรุปการเลือก">
            <Card className="ui-stack">
              <h2 className="u-small u-muted">สรุปการเลือก</h2>
              <p>{summary}</p>
              {nextButton}
            </Card>
          </aside>
        ) : null}
      </div>
      {wide ? null : (
        <StickyBar label="สรุปการเลือก">
          <p className="u-small">{summary}</p>
          {nextButton}
        </StickyBar>
      )}
    </>
  );
}
