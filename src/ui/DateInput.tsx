// Date field in the Thai Buddhist calendar: the text reads "วว/ดด/ปปปป" with the year in พ.ศ. (16/12/2569), and a
// calendar button opens a month grid with พ.ศ. headings. Native <input type="date"> shows the browser's own
// calendar (ค.ศ. on most systems), which is why this exists. Value in and out is ISO "YYYY-MM-DD" (ค.ศ.).
// Typing accepts d/m/yyyy in พ.ศ. (or ค.ศ. when the year is below 2400), d/m/yy as พ.ศ. 25yy, and ISO.
// onChange gets the ISO date when the text is a real date, or '' while it is not. Text that is not a real date
// (31/02/2570, abc) shows its own error once the field loses focus.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from './Icon.tsx';
import { Popover } from './Popover.tsx';
import { formatThaiDate, isoOf, pad, parseThaiDate } from './thai-date.ts';

export { formatThaiDate, parseThaiDate };

const LOCALE = 'th-TH-u-ca-buddhist-nu-latn';
const WEEKDAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'] as const;
const WEEKDAYS_LONG = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'] as const;

function monthTitle(y: number, m: number): string {
  return new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 1)));
}
function longLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return `วัน${WEEKDAYS_LONG[t.getUTCDay()]}ที่ ${d} ${new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(t)}`;
}
function shiftIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return isoOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export interface ThaiDateInputProps {
  id: string;
  value: string;
  onChange: (iso: string) => void;
  min?: string | undefined;
  max?: string | undefined;
  /** Extra ids for aria-describedby (hint, error). */
  describedBy?: string | undefined;
  invalid?: boolean | undefined;
  required?: boolean | undefined;
  className?: string | undefined;
  testId?: string | undefined;
  /** The shop's today (ISO), for the calendar's "วันนี้". Defaults to the device date. */
  today?: string | undefined;
}

export function ThaiDateInput({ id, value, onChange, min, max, describedBy, invalid, required, className, testId, today: shopToday }: ThaiDateInputProps) {
  const [text, setText] = useState(() => formatThaiDate(value));
  const [open, setOpen] = useState(false);
  const device = useRef(new Date()).current;
  const todayIso = shopToday ?? isoOf(device.getFullYear(), device.getMonth() + 1, device.getDate());
  const [view, setView] = useState<{ y: number; m: number }>(() => viewOf(value || todayIso));
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const headId = `${useId().replace(/[^a-zA-Z0-9_-]/g, '')}-cal`;
  const formatHint = `${id}-format`;
  const badId = `${id}-bad`;
  const [bad, setBad] = useState(false);

  // Follow the value from outside (arrows, tiles), but never overwrite what is being typed for the same date.
  useEffect(() => {
    if (value && parseThaiDate(text) !== value) { setText(formatThaiDate(value)); setBad(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follow value only
  }, [value]);

  useEffect(() => {
    if (!open || !focusDay) return;
    grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDay}"]`)?.focus();
  }, [open, focusDay, view]);

  const outOfRange = (iso: string) => (min ? iso < min : false) || (max ? iso > max : false);

  function openCalendar() {
    const start = parseThaiDate(text) ?? value ?? todayIso;
    const at = start && !outOfRange(start) ? start : (min && todayIso < min ? min : todayIso);
    setView(viewOf(at));
    setFocusDay(at);
    setOpen(true);
  }
  function choose(iso: string) {
    setText(formatThaiDate(iso));
    setBad(false);
    onChange(iso);
    setOpen(false);
    btn.current?.focus();
  }
  function moveFocus(iso: string) {
    setView(viewOf(iso));
    setFocusDay(iso);
  }
  function onGridKey(e: KeyboardEvent<HTMLButtonElement>, iso: string) {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in step) {
      e.preventDefault();
      moveFocus(shiftIso(iso, step[e.key]!));
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
      const t = new Date(Date.UTC(y, m - 1 + (e.key === 'PageUp' ? -1 : 1), 1));
      const lastDay = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
      moveFocus(isoOf(t.getUTCFullYear(), t.getUTCMonth() + 1, Math.min(d, lastDay)));
    }
  }

  const first = new Date(Date.UTC(view.y, view.m - 1, 1));
  const lead = first.getUTCDay();
  const daysIn = new Date(Date.UTC(view.y, view.m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: daysIn }, (_, i) => isoOf(view.y, view.m, i + 1))];
  while (cells.length % 7) cells.push(null);
  const selected = parseThaiDate(text);
  const tabDay = focusDay && focusDay.startsWith(`${view.y}-${pad(view.m)}`) ? focusDay : (selected && selected.startsWith(`${view.y}-${pad(view.m)}`) ? selected : isoOf(view.y, view.m, 1));
  const prevMonth = () => setView((v) => (v.m === 1 ? { y: v.y - 1, m: 12 } : { y: v.y, m: v.m - 1 }));
  const nextMonth = () => setView((v) => (v.m === 12 ? { y: v.y + 1, m: 1 } : { y: v.y, m: v.m + 1 }));

  return (
    <div className={`ui-date${className ? ` ${className}` : ''}`}>
      <div className="ui-input-row">
        <input
          id={id}
          className="ui-input ui-date__input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="วว/ดด/ปปปป"
          value={text}
          required={required}
          aria-invalid={invalid || bad ? true : undefined}
          aria-describedby={[bad ? badId : null, formatHint, describedBy].filter(Boolean).join(' ')}
          data-testid={testId}
          onChange={(e) => {
            const t = e.currentTarget.value;
            setText(t);
            const iso = parseThaiDate(t);
            if (iso || !t.trim()) setBad(false);
            onChange(iso ?? '');
          }}
          onBlur={() => {
            const iso = parseThaiDate(text);
            if (iso) setText(formatThaiDate(iso));
            setBad(!iso && text.trim() !== '');
          }}
        />
        <button
          ref={btn}
          type="button"
          className="ui-btn ui-btn--secondary ui-btn--icon"
          aria-label="เปิดปฏิทิน"
          aria-expanded={open}
          aria-controls={`${id}-calendar`}
          data-testid={testId ? `${testId}-calendar` : undefined}
          onClick={() => (open ? setOpen(false) : openCalendar())}
        >
          <Icon name="calendar" />
        </button>
      </div>
      {bad ? <p id={badId} className="ui-field__error" data-testid={testId ? `${testId}-bad` : undefined}>วันที่ไม่ถูกต้อง ใช้รูปแบบ วัน/เดือน/ปี พ.ศ. เช่น 16/12/2569</p> : null}
      <span id={formatHint} className="u-sr">รูปแบบ วัน/เดือน/ปี พ.ศ. เช่น 16/12/2569</span>
      <Popover open={open} onClose={() => setOpen(false)} triggerRef={btn} id={`${id}-calendar`} labelledBy={headId} {...(testId ? { testId: `${testId}-panel` } : {})}>
        <div className="ui-cal">
          <div className="ui-cal__head">
            <button type="button" className="ui-btn ui-btn--tertiary ui-btn--icon" aria-label="เดือนก่อนหน้า" onClick={prevMonth}><Icon name="chevronLeft" /></button>
            <h2 id={headId} className="ui-cal__title" aria-live="polite">{monthTitle(view.y, view.m)}</h2>
            <button type="button" className="ui-btn ui-btn--tertiary ui-btn--icon" aria-label="เดือนถัดไป" onClick={nextMonth}><Icon name="chevronRight" /></button>
            <button type="button" className="ui-btn ui-btn--tertiary ui-btn--icon ui-cal__close" aria-label="ปิดปฏิทิน" onClick={() => { setOpen(false); btn.current?.focus(); }}><Icon name="close" /></button>
          </div>
          <div ref={grid} className="ui-cal__grid" role="grid" aria-labelledby={headId}>
            <div role="row" className="ui-cal__row">
              {WEEKDAYS.map((w, i) => <span key={w} role="columnheader" className="ui-cal__dow" aria-label={WEEKDAYS_LONG[i]}>{w}</span>)}
            </div>
            {Array.from({ length: cells.length / 7 }, (_, r) => (
              <div role="row" className="ui-cal__row" key={r}>
                {cells.slice(r * 7, r * 7 + 7).map((iso, c) => (
                  <span role="gridcell" key={iso ?? `e${r}-${c}`} aria-selected={iso && iso === selected ? true : undefined}>
                    {iso ? (
                      <button
                        type="button"
                        className="ui-cal__day"
                        data-date={iso}
                        data-today={iso === todayIso || undefined}
                        aria-pressed={iso === selected}
                        aria-label={`${longLabel(iso)}${iso === todayIso ? ' (วันนี้)' : ''}`}
                        aria-disabled={outOfRange(iso) || undefined}
                        tabIndex={iso === tabDay ? 0 : -1}
                        onKeyDown={(e) => onGridKey(e, iso)}
                        onClick={() => { if (!outOfRange(iso)) choose(iso); }}
                      >
                        {Number(iso.slice(8))}
                      </button>
                    ) : null}
                  </span>
                ))}
              </div>
            ))}
          </div>
          <div className="ui-cal__foot">
            <button type="button" className="ui-btn ui-btn--tertiary" disabled={outOfRange(todayIso)} onClick={() => choose(todayIso)}>วันนี้</button>
          </div>
        </div>
      </Popover>
    </div>
  );
}

function viewOf(iso: string): { y: number; m: number } {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  return { y, m };
}
