// StaffBoard grid (>= 1024px, or "ดูแบบตาราง" in its own scroll box below that).
// Rooms are lanes, time runs along x in 30-minute columns 08:00–20:30 (the 20:00 column shows cleaning, H1).
// BookingBlock is a <button> spanning its duration; cleaning stripes are not focusable; a mouse click on a
// free cell opens "เพิ่มการจอง" prefilled (keyboard users use the "+ เพิ่มการจอง" button instead).
import type { CSSProperties } from 'react';
import { BOOKING_RULES, formatMinuteOfDay, fromIso, localTimeOf, minuteOfDayOf, todayOf, type ScheduleCell } from '../../../domain/index.ts';
import type { StaffBookingView, StaffScheduleResponse } from '../../../contracts/api-types.ts';
import { Icon, STATUS_PRESENTATION, primaryStatusOf, type StatusKey } from '../../../ui/index.ts';
import { SOURCE_LABEL } from '../../../web/copy/messages.th.ts';
import { ariaTimeRange } from '../../../web/format.ts';
import { navigate } from '../../../web/router.tsx';
import { detailHref } from '../booking/model.ts';
import '../../../ui/staff-board.css';

/** The headline status used on the board, including the "closed day" and "no-show eligible" overlays. */
export function boardStatusOf(b: StaffBookingView, serverNow: string, closed: boolean): StatusKey {
  const base = primaryStatusOf(b.status);
  if (closed && b.status.lifecycle === 'ACTIVE') return 'CLOSED_DAY';
  if (base === 'UNCONFIRMED' || base === 'CONFIRMED') {
    const late = fromIso(serverNow) >= fromIso(b.startsAt) + BOOKING_RULES.noShowReleaseAfterMinutes * 60_000;
    if (late && b.status.arrival === 'NOT_ARRIVED') return 'NO_SHOW_ELIGIBLE';
  }
  return base;
}

/**
 * What a block says only to screen readers, after its visible lines (time, full name, people · source). The
 * accessible name therefore contains the visible text (WCAG 2.5.3 Label in Name) and still has the room, the
 * spoken time and the status, which the block shows only by position and colour.
 */
export function blockSrTail(b: StaffBookingView, status: StatusKey): string {
  return ` · ${b.roomName} ${ariaTimeRange(b.start, b.end)} · ${STATUS_PRESENTATION[status].label}`;
}

interface Run {
  from: number;
  len: number;
  cell: ScheduleCell;
}

/** Group contiguous cells with the same state and booking id. */
function runsOf(cells: readonly ScheduleCell[]): Run[] {
  const out: Run[] = [];
  cells.forEach((c, i) => {
    const prev = out[out.length - 1];
    if (prev && c.state !== 'FREE' && prev.cell.state === c.state && prev.cell.bookingId === c.bookingId) prev.len += 1;
    else out.push({ from: i, len: 1, cell: c });
  });
  return out;
}

export function BoardGrid({ data, highlightId }: { data: StaffScheduleResponse; highlightId: number | null }) {
  const { schedule, bookings, serverNow } = data;
  const byId = new Map(bookings.map((b) => [b.bookingId, b] as const));
  const firstCells = schedule.rooms[0]?.cells ?? [];
  const cols = firstCells.length;
  const openMin = minuteOfDayOf(BOOKING_RULES.openTime);
  const now = fromIso(serverNow);
  const isToday = todayOf(now) === schedule.date;
  const nowMin = minuteOfDayOf(localTimeOf(now));
  const nowCol = (nowMin - openMin) / BOOKING_RULES.slotMinutes;
  const closed = schedule.closedBy !== null;
  const past = (startIdx: number) => {
    if (schedule.date < todayOf(now)) return true;
    if (!isToday) return false;
    return openMin + startIdx * BOOKING_RULES.slotMinutes < nowMin;
  };

  const style = { '--sb-cols': cols } as CSSProperties;
  return (
    <div className="sb-grid" style={style} data-closed={closed ? 'true' : undefined} data-testid="board-grid" role="group" aria-label="ตารางห้องตามเวลา">
      <div className="sb-grid__corner" style={{ gridRow: 1, gridColumn: 1 }}>ห้อง</div>
      {firstCells.map((c, i) => (i % 2 === 0 ? (
        <div key={c.start} className="sb-grid__hour" style={{ gridRow: 1, gridColumn: `${i + 2} / span ${Math.min(2, cols - i)}` }} aria-hidden="true">{c.start}</div>
      ) : null))}
      {schedule.rooms.map((room, r) => {
        const row = r + 2;
        return [
          <div key={`${room.roomId}-label`} className="sb-grid__room" style={{ gridRow: row }}>
            {room.displayName}
            {room.capacity != null ? <small>จุ {room.capacity} คน</small> : null}
          </div>,
          ...room.cells.map((c, i) => {
            const clickable = c.state === 'FREE' && !closed && !past(i) && i < cols - 1;
            return (
              <div
                key={`${room.roomId}-${c.start}`}
                className="sb-grid__cell"
                style={{ gridRow: row, gridColumn: i + 2 }}
                data-hour={i % 2 === 0 ? 'true' : undefined}
                data-past={past(i) ? 'true' : undefined}
                data-clickable={clickable ? 'true' : undefined}
                aria-hidden="true"
                onClick={clickable ? () => navigate(`/staff/bookings/new?room=${room.roomId}&date=${schedule.date}&start=${c.start}`) : undefined}
              />
            );
          }),
          ...runsOf(room.cells).filter((run) => run.cell.state !== 'FREE').map((run) => {
            const gc = `${run.from + 2} / span ${run.len}`;
            if (run.cell.state === 'CLEANING') {
              return <div key={`${room.roomId}-cl-${run.from}`} className="sb-grid__cleaning" style={{ gridRow: row, gridColumn: gc }} aria-hidden="true" title="ทำความสะอาด" />;
            }
            const b = run.cell.bookingId !== undefined ? byId.get(run.cell.bookingId) : undefined;
            if (!b) return null;
            const status = boardStatusOf(b, serverNow, closed);
            const p = STATUS_PRESENTATION[status];
            return (
              <button
                key={`${room.roomId}-b-${b.bookingId}`}
                type="button"
                className={`sb-block${highlightId === b.bookingId ? ' ui-flash' : ''}`}
                style={{ gridRow: row, gridColumn: gc }}
                data-tone={p.tone}
                data-testid={`board-block-${b.bookingId}`}
                onClick={() => navigate(detailHref(b), { keepFocus: true })}
              >
                <span className="sb-block__line"><Icon name={p.icon} size={14} />{b.start}–{b.end}</span>
                <span className="sb-block__line sb-block__name">{b.customerName}</span>
                <span className="sb-block__line">{b.partySize} คน · {SOURCE_LABEL[b.source] ?? b.source}</span>
                <span className="u-sr">{blockSrTail(b, status)}</span>
              </button>
            );
          }),
        ];
      })}
      {isToday && nowCol >= 0 && nowCol <= cols ? (
        <div className="sb-now" style={{ '--sb-now-col': nowCol } as CSSProperties} aria-hidden="true">
          <span className="sb-now__label">ตอนนี้ {formatMinuteOfDay(nowMin)}</span>
        </div>
      ) : null}
    </div>
  );
}
