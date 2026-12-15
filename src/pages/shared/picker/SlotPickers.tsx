// RoomPicker, StartTimePicker, DurationPicker and Legend (docs/ux-flows.md §2.2 steps 2–4).
// Native radios inside fieldsets; disabled options stay visible with their reason; a mouse press on a
// disabled chip shows the full reason in an InlineHint under the group (no hover tooltips).
import { useId, useState } from 'react';
import type { LocalTime, ScheduleRoom } from '../../../domain/index.ts';
import { Alert, Icon, OptionTiles, Skeleton, LoadingStatus, type TileOption } from '../../../ui/index.ts';
import { ariaDuration, formatDuration } from '../../../web/format.ts';
import type { DurationChip, StartChip } from '../../../web/booking/slot-model.ts';
import './picker.css';

export function RoomPicker({
  rooms, value, onChange, counts, headingId,
}: {
  rooms: readonly Pick<ScheduleRoom, 'roomId' | 'displayName' | 'capacity'>[];
  value: string | null;
  onChange: (roomId: string) => void;
  /** Startable slots per room; null while loading (shows "–"). */
  counts: Record<string, number> | null;
  headingId: string;
}) {
  const id = useId();
  const tiles: TileOption<string>[] = rooms.map((r) => {
    const n = counts?.[r.roomId];
    const cap = r.capacity != null ? `จุ ${r.capacity} คน` : '';
    const full = n === 0;
    const availability = n === undefined ? 'ว่าง – ช่วง' : full ? 'เต็มทั้งวัน' : `ว่างให้เริ่มจอง ${n} ช่วง`;
    return {
      value: r.roomId,
      main: r.displayName,
      sub: <>{cap}<br />{full ? <span className="u-nowrap"><Icon name="close" size={14} /> {availability}</span> : availability}</>,
      tone: 'free',
      ariaLabel: `${r.displayName} ${cap} ${availability}`,
      testId: `room-option-${r.roomId}`,
    };
  });
  return (
    <fieldset aria-labelledby={headingId}>
      <legend className="u-sr">เลือกห้อง</legend>
      <OptionTiles name={`${id}-room`} options={tiles} value={value} onChange={onChange} align="start" className="picker-rooms" />
    </fieldset>
  );
}

export function StartTimePicker({
  chips, value, onChange, headingId, loading, showSkeleton,
}: {
  chips: readonly StartChip[] | null;
  value: LocalTime | null;
  onChange: (start: LocalTime) => void;
  headingId: string;
  loading: boolean;
  showSkeleton: boolean;
}) {
  const id = useId();
  const [hint, setHint] = useState<string | null>(null);
  if (loading || !chips) {
    return (
      <div aria-busy="true">
        {showSkeleton ? (
          <>
            <LoadingStatus text="กำลังโหลดตารางห้อง…" />
            <div className="ui-tiles picker-starts" data-testid="start-skeleton"><Skeleton count={24} minHeight="56px" /></div>
          </>
        ) : null}
      </div>
    );
  }
  const tiles: TileOption<string>[] = chips.map((c) => ({
    value: c.start,
    main: c.start,
    sub: c.short,
    icon: c.icon,
    tone: c.tone,
    disabled: !c.available,
    ariaLabel: `${c.start} น. ${c.short}`,
    testId: `start-option-${c.start.replace(':', '')}`,
    onDisabledPress: () => setHint(c.message ? `${c.start} น.: ${c.message}` : null),
  }));
  return (
    <fieldset aria-labelledby={headingId} className="ui-stack ui-stack--sm">
      <legend className="u-sr">เลือกเวลาเริ่ม</legend>
      <OptionTiles name={`${id}-start`} options={tiles} value={value} onChange={(v) => { setHint(null); onChange(v); }} className="picker-starts" />
      {hint ? <Alert tone="neutral" role="status" testId="start-hint">{hint}</Alert> : null}
    </fieldset>
  );
}

export function DurationPicker({
  chips, value, onChange, headingId,
}: {
  chips: readonly DurationChip[];
  value: number | null;
  onChange: (minutes: number) => void;
  headingId: string;
}) {
  const id = useId();
  const [hint, setHint] = useState<string | null>(null);
  const tiles: TileOption<string>[] = chips.map((c) => ({
    value: String(c.minutes),
    main: formatDuration(c.minutes),
    sub: c.short,
    icon: c.available ? undefined : 'lock',
    tone: c.available ? 'free' : 'not-startable',
    disabled: !c.available,
    ariaLabel: `${ariaDuration(c.minutes)} ${c.available ? `ถึง ${c.end} น.` : c.short}`,
    testId: `duration-option-${c.minutes}`,
    onDisabledPress: () => setHint(c.message),
  }));
  return (
    <fieldset aria-labelledby={headingId} className="ui-stack ui-stack--sm">
      <legend className="u-sr">เลือกระยะเวลา</legend>
      <OptionTiles name={`${id}-dur`} options={tiles} value={value === null ? null : String(value)} onChange={(v) => { setHint(null); onChange(Number(v)); }} className="picker-durations" />
      {hint ? <Alert tone="neutral" role="status" testId="duration-hint">{hint}</Alert> : null}
    </fieldset>
  );
}

export function SlotLegend({ channel }: { channel: 'WEB' | 'STAFF' }) {
  return (
    <ul className="picker-legend u-small" aria-label="คำอธิบายสัญลักษณ์">
      <li><strong>ว่าง</strong> = เลือกเป็นเวลาเริ่มได้</li>
      <li><Icon name="lock" size={16} /><span><strong>ไม่ว่าง</strong> = มีการจองแล้ว</span></li>
      <li><Icon name="sparkle" size={16} /><span><strong>ทำความสะอาด</strong> = 30 นาทีหลังการจอง</span></li>
      <li><span><strong>ว่างไม่พอ</strong> = เหลือเวลาว่างน้อยกว่า 1 ชม. เมื่อรวมเวลาทำความสะอาด 30 นาที</span></li>
      {channel === 'WEB' ? <li><span><strong>ปิดรับ</strong> = ต้องจองก่อนเวลาเริ่มอย่างน้อย 1 ชม.</span></li> : null}
    </ul>
  );
}
