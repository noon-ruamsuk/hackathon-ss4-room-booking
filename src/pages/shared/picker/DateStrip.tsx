// DateStrip: 31 days (today + 30) paged 7 at a time, Sundays shown but not selectable, plus a manual
// date input with min/max and a Buddhist-era echo (docs/ux-flows.md §2.2 step 1).
import { useEffect, useId, useState } from 'react';
import { addDays, daysBetween, isValidLocalDate, type Channel, type LocalDate } from '../../../domain/index.ts';
import { Button, OptionTiles, ThaiDateInput, type TileOption } from '../../../ui/index.ts';
import { reasonText } from '../../../web/copy/messages.th.ts';
import { dayOfMonth, formatDate, formatDateLong, formatDayMonth, formatDayMonthYear, formatWeekdayShort } from '../../../web/format.ts';
import { isOpenWeekday, lastBookableDate } from '../../../web/booking/slot-model.ts';
import './picker.css';

const STRIP_DAYS = 31;
const PAGE = 7;

export function DateStrip({
  today, value, onChange, channel, headingId, closedDates,
}: {
  today: LocalDate;
  value: LocalDate;
  onChange: (d: LocalDate) => void;
  channel: Channel;
  headingId: string;
  /** Special closed dates known to the page (staff); the public API only reveals them per selected day. */
  closedDates?: ReadonlySet<string> | undefined;
}) {
  const id = useId();
  const days = Array.from({ length: STRIP_DAYS }, (_, i) => addDays(today, i));
  const pages = Math.ceil(STRIP_DAYS / PAGE);
  const pageOf = (d: LocalDate) => Math.min(Math.max(Math.floor(daysBetween(today, d) / PAGE), 0), pages - 1);
  const [page, setPage] = useState(() => pageOf(value));
  const [manual, setManual] = useState(value);
  const [manualError, setManualError] = useState<string | null>(null);
  const last = lastBookableDate(today, channel);

  useEffect(() => {
    setPage(pageOf(value));
    setManual(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follow the selected date only
  }, [value]);

  const visible = days.slice(page * PAGE, page * PAGE + PAGE);
  const first = visible[0] ?? today;
  const lastVisible = visible[visible.length - 1] ?? today;

  const tiles: TileOption<string>[] = visible.map((d) => {
    const closed = !isOpenWeekday(d) || !!closedDates?.has(d);
    return {
      value: d,
      main: <span className="u-num">{formatWeekdayShort(d)} {dayOfMonth(d)}</span>,
      sub: closed ? 'ปิด' : d === today ? 'วันนี้' : formatDayMonth(d).replace(/^\d+\s*/, ''),
      tone: closed ? 'closed' : 'free',
      disabled: closed,
      ariaLabel: `${formatDateLong(d)}${closed ? ' ร้านปิด' : ''}${d === today ? ' วันนี้' : ''}`,
      testId: `date-option-${d}`,
    };
  });

  function onManual(v: string) {
    setManual(v);
    if (!isValidLocalDate(v)) return;
    if (v < today) {
      setManualError(`วันที่นี้ผ่านไปแล้ว กรุณาเลือกตั้งแต่วันนี้ (${formatDayMonthYear(today)}) เป็นต้นไป`);
      return;
    }
    if (v > last) {
      setManualError(reasonText('BEYOND_BOOKING_WINDOW', { lastDate: formatDayMonthYear(last) }, channel === 'STAFF' ? 'staff' : 'customer'));
      return;
    }
    setManualError(null);
    onChange(v);
  }

  return (
    <div className="picker-date">
      <div className="picker-date__nav">
        <Button variant="secondary" iconOnly icon="chevronLeft" aria-label="สัปดาห์ก่อนหน้า" inactive={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} data-testid="week-prev" />
        <span className="picker-date__range u-small u-strong u-nowrap" aria-live="polite">{formatDayMonth(first)} – {formatDayMonth(lastVisible)}</span>
        <Button variant="secondary" iconOnly icon="chevronRight" aria-label="สัปดาห์ถัดไป" inactive={page === pages - 1} onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} data-testid="week-next" />
      </div>
      <fieldset className="picker-date__strip" aria-labelledby={headingId}>
        <legend className="u-sr">เลือกวัน</legend>
        <OptionTiles name={`${id}-date`} options={tiles} value={value} onChange={onChange} className="picker-date__tiles" />
      </fieldset>
      {channel === 'WEB' ? (
        <p className="u-small u-muted">จองผ่านเว็บได้ล่วงหน้าถึง {formatDayMonthYear(last)} · องค์กรที่ต้องการจองไกลกว่านี้ โปรดโทรหาร้าน</p>
      ) : null}
      <div className="picker-date__manual">
        <label htmlFor={`${id}-manual`} className="u-small">หรือกรอกวันที่เอง</label>
        <ThaiDateInput
          id={`${id}-manual`}
          className="picker-date__input"
          min={today}
          max={last}
          today={today}
          value={manual}
          invalid={!!manualError}
          describedBy={`${id}-manual-hint${manualError ? ` ${id}-manual-err` : ''}`}
          testId="date-input"
          onChange={onManual}
        />
        <span id={`${id}-manual-hint`} className="u-small u-muted">
          {channel === 'WEB' ? `จองผ่านเว็บได้ถึง ${formatDayMonthYear(last)} (ล่วงหน้า 30 วัน)` : `แถบด้านบนแสดง 31 วันข้างหน้า · พิมพ์วันที่ไกลกว่านั้นได้ถึง ${formatDayMonthYear(last)}`}
          {' · '}เลือก: {formatDate(value)}
        </span>
      </div>
      {manualError ? <p id={`${id}-manual-err`} role="alert" className="ui-field__error" data-testid="date-input-error">{manualError}</p> : null}
    </div>
  );
}
