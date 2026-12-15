// The customer picker in staff mode (channel STAFF: no 1-hour lead time, dates beyond 30 days allowed),
// shared by "เพิ่มการจอง" and "เลื่อน / เปลี่ยนห้อง" (docs/ux-flows.md §2.4).
import { useId } from 'react';
import type { LocalDate, ScheduleSnapshot } from '../../../domain/index.ts';
import { LiveRegion, LoadErrorPanel, Skeleton, StaleDataBanner } from '../../../ui/index.ts';
import { timeOfIso } from '../../../web/format.ts';
import { DateStrip } from '../../shared/picker/DateStrip.tsx';
import { DurationPicker, RoomPicker, SlotLegend, StartTimePicker } from '../../shared/picker/SlotPickers.tsx';
import type { PickerModel, PickerValue } from '../../shared/picker/usePicker.ts';

export function StaffSlotPicker<T extends { serverNow: string; schedule: ScheduleSnapshot }>({
  value, onChange, model, today,
}: {
  value: PickerValue;
  onChange: (patch: Partial<PickerValue>) => void;
  model: PickerModel<T>;
  today: LocalDate;
}) {
  const id = useId();
  const h = { date: `${id}-date`, room: `${id}-room`, start: `${id}-start`, dur: `${id}-dur` };
  const res = model.resource;
  return (
    <div className="ui-stack ui-stack--lg" data-testid="staff-picker">
      <LiveRegion text={model.announcement} />
      <section className="ui-stack ui-stack--sm">
        <h2 id={h.date} className="sb-detail__h">วันที่</h2>
        <DateStrip today={today} value={value.date} channel="STAFF" headingId={h.date} onChange={(d) => onChange({ date: d, start: null })} />
      </section>
      {res.error && !res.data ? (
        <LoadErrorPanel title="โหลดเวลาว่างไม่สำเร็จ" onRetry={() => void res.reload()} retrying={res.refreshing} testId="picker-error" />
      ) : (
        <>
          {res.stale && res.updatedAt ? <StaleDataBanner updatedAt={timeOfIso(res.updatedAt)} onRetry={() => void res.reload()} /> : null}
          <section className="ui-stack ui-stack--sm">
            <h2 id={h.room} className="sb-detail__h">ห้อง</h2>
            {model.schedule ? (
              <RoomPicker rooms={model.schedule.rooms} value={value.roomId} counts={model.counts} headingId={h.room} onChange={(r) => onChange({ roomId: r, start: null })} />
            ) : <div aria-busy="true">{model.showSkeleton ? <Skeleton count={1} minHeight="72px" /> : null}</div>}
          </section>
          <section className="ui-stack ui-stack--sm">
            <h2 id={h.start} className="sb-detail__h">เวลาเริ่ม</h2>
            {value.roomId ? (
              <StartTimePicker chips={model.starts} value={value.start} loading={res.loading} showSkeleton={model.showSkeleton} headingId={h.start} onChange={(s) => onChange({ start: s })} />
            ) : <p className="u-muted">เลือกห้องก่อน</p>}
            <SlotLegend channel="STAFF" />
          </section>
          <section className="ui-stack ui-stack--sm">
            <h2 id={h.dur} className="sb-detail__h">ระยะเวลา</h2>
            {model.durations ? (
              <DurationPicker chips={model.durations} value={value.duration} headingId={h.dur} onChange={(m) => onChange({ duration: m })} />
            ) : <p className="u-muted">เลือกเวลาเริ่มก่อน</p>}
          </section>
        </>
      )}
    </div>
  );
}
