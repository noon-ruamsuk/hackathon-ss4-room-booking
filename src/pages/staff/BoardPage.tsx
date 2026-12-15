// /staff?date= (StaffBoard) and /staff/bookings/:id (detail as a drawer over the board >= 840px, full page below).
// Layout + wiring only: data from staffApi via useResource (30 s poll + focus refetch), look from the kit.
import { useCallback, useEffect, useRef, useState } from 'react';
import { BOOKING_RULES, addDays, fromIso, isValidLocalDate, localTimeOf, minuteOfDayOf, todayOf, type LocalDate } from '../../domain/index.ts';
import type { StaffBookingView, StaffScheduleResponse, WorkQueuesResponse } from '../../contracts/api-types.ts';
import {
  Alert, Button, EmptyState, Icon, LoadErrorPanel, LoadingStatus, PageTitle, SegmentedToggle, Skeleton, StaleDataBanner,
  TabPanel, Tabs, useDelayedSkeleton,
} from '../../ui/index.ts';
import { staffApi } from '../../web/api-client/index.ts';
import { capCount, formatDate, timeOfIso } from '../../web/format.ts';
import { Link, navigate, useParams, useQueryState } from '../../web/router.tsx';
import { POLL_MS, useResource } from '../../web/state/resource.ts';
import { BoardGrid } from './board/BoardGrid.tsx';
import { BoardList } from './board/BoardList.tsx';
import { ApprovalQueueList, CallQueueList, QueuePanel, QueueSection } from './board/QueuePanel.tsx';
import { useMedia } from './board/useMedia.ts';
import { BookingDetail } from './booking/BookingDetail.tsx';
import './board/board.css';

/** Last schedule per date, so remounting the board (opening/closing the drawer) does not flash a skeleton. */
const scheduleCache = new Map<string, StaffScheduleResponse>();
const HIGHLIGHT_MS = 2200;

function clientToday(): LocalDate {
  return todayOf(Date.now());
}

function freeRoomsNow(d: StaffScheduleResponse): string[] | null {
  const now = fromIso(d.serverNow);
  if (todayOf(now) !== d.schedule.date || d.schedule.closedBy) return null;
  const idx = Math.floor((minuteOfDayOf(localTimeOf(now)) - minuteOfDayOf(BOOKING_RULES.openTime)) / BOOKING_RULES.slotMinutes);
  const cellsLen = d.schedule.rooms[0]?.cells.length ?? 0;
  if (idx < 0 || idx >= cellsLen - 1) return null;
  return d.schedule.rooms.filter((r) => r.cells[idx]?.state === 'FREE').map((r) => r.roomId);
}

function DateBar({ date, today, onChange }: { date: LocalDate; today: LocalDate; onChange: (d: LocalDate) => void }) {
  return (
    <div className="sb-datebar" role="group" aria-label="เลือกวันที่ของตาราง">
      <Button variant="secondary" iconOnly icon="chevronLeft" aria-label="วันก่อนหน้า" onClick={() => onChange(addDays(date, -1))} data-testid="board-prev-day" />
      <span className="u-strong sb-datebar__label" aria-live="polite" data-testid="board-date">
        {formatDate(date)}{date === today ? ' (วันนี้)' : ''}
      </span>
      <Button variant="secondary" iconOnly icon="chevronRight" aria-label="วันถัดไป" onClick={() => onChange(addDays(date, 1))} data-testid="board-next-day" />
      <Button variant="tertiary" inactive={date === today} onClick={() => onChange(today)} data-testid="board-today">วันนี้</Button>
      <label className="u-sr" htmlFor="board-date-input">ไปที่วันที่</label>
      <input
        id="board-date-input"
        className="ui-input sb-datebar__input"
        type="date"
        value={date}
        data-testid="board-date-input"
        onChange={(e) => {
          const v = e.currentTarget.value;
          if (isValidLocalDate(v)) onChange(v);
        }}
      />
    </div>
  );
}

function SummaryChips({ data, queues }: { data: StaffScheduleResponse | null; queues: WorkQueuesResponse | null }) {
  const call = data ? capCount(data.counts.callQueue) : '–';
  const approval = data ? capCount(data.counts.approvalQueue) : '–';
  const overdue = queues ? queues.approvalQueue.filter((q) => q.overdue).length : 0;
  const free = data ? freeRoomsNow(data) : null;
  return (
    <ul className="sb-chips" aria-label="สรุปงาน" data-testid="board-summary">
      <li className="sb-summary-chip" data-tone={data && data.counts.callQueue > 0 ? 'warning' : undefined}><Icon name="phone" size={16} />โทรตาม {call}</li>
      <li className="sb-summary-chip" data-tone={overdue > 0 ? 'warning' : undefined}>
        <Icon name="hourglass" size={16} />รออนุมัติ {approval}{overdue > 0 ? ` (เกินกำหนด ${overdue})` : ''}
      </li>
      {free ? <li className="sb-summary-chip"><Icon name="door" size={16} />ห้องว่างตอนนี้: {free.length ? free.join(', ') : 'ไม่มี'}</li> : null}
    </ul>
  );
}

type MobileTab = 'list' | 'call' | 'approval';

function Board({ date, setDate, detailId }: { date: LocalDate; setDate: (d: LocalDate) => void; detailId: number | null }) {
  const [q, setQ] = useQueryState();
  const isWide = useMedia('(min-width: 1024px)');
  const schedule = useResource<StaffScheduleResponse>(`staff-schedule:${date}`, () => staffApi.schedule(date), { pollMs: POLL_MS, refetchOnFocus: true });
  const queues = useResource<WorkQueuesResponse>('staff-queues', staffApi.queues, { pollMs: POLL_MS, refetchOnFocus: true });
  const [tab, setTab] = useState<MobileTab>('list');
  const [mobileView, setMobileView] = useState<'list' | 'grid'>('list');
  const [highlight, setHighlight] = useState<number | null>(() => {
    const h = Number(q.get('hl'));
    return Number.isFinite(h) && h > 0 ? h : null;
  });
  const hlTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (schedule.data) scheduleCache.set(date, schedule.data);
  const data = schedule.data ?? scheduleCache.get(date) ?? null;
  const showSkeleton = useDelayedSkeleton(schedule.loading && !data);
  const today = data ? todayOf(fromIso(data.serverNow)) : clientToday();

  const flash = useCallback((id: number) => {
    if (hlTimer.current) clearTimeout(hlTimer.current);
    setHighlight(id);
    hlTimer.current = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
  }, []);
  useEffect(() => () => {
    if (hlTimer.current) clearTimeout(hlTimer.current);
  }, []);
  useEffect(() => {
    if (highlight !== null) flash(highlight);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start the timer for a highlight from the URL once
  }, []);

  const onChanged = useCallback((b: StaffBookingView) => {
    flash(b.bookingId);
    void schedule.reload();
    void queues.reload();
  }, [flash, schedule, queues]);

  // ?focus=<id> / ?hl=<id>: after creating a booking or closing the drawer, move focus to that booking.
  const focusId = q.get('focus') ?? q.get('hl');
  useEffect(() => {
    if (!focusId || !data || detailId !== null) return;
    const el = document.querySelector<HTMLElement>(`[data-testid="board-block-${focusId}"], [data-testid="open-booking-${focusId}"]`);
    if (el) {
      el.focus();
      el.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    setQ({ focus: null, hl: null });
  }, [focusId, data, detailId, setQ]);

  const counts = data?.counts ?? null;
  const updated = schedule.updatedAt ? timeOfIso(schedule.updatedAt) : data ? timeOfIso(data.serverNow) : null;
  const closedBanner = data && data.schedule.closedBy ? (
    <Alert tone="warning" role="status" title={data.schedule.closedBy === 'SUNDAY' ? 'ร้านปิดทุกวันอาทิตย์' : `ร้านปิดวันนี้${data.closed?.reason ? ` (${data.closed.reason})` : ''}`} testId="board-closed">
      {data.bookings.length > 0 ? `มี ${data.bookings.length} การจองในวันนี้ ระบบไม่ได้ยกเลิกให้ กรุณาติดต่อลูกค้า` : 'ลูกค้าและพนักงานจองวันนี้ไม่ได้'}
    </Alert>
  ) : null;

  let board;
  if (!data) {
    board = schedule.error ? (
      <LoadErrorPanel title="โหลดตารางไม่สำเร็จ ข้อมูลที่เห็นอาจไม่ครบ" onRetry={() => void schedule.reload()} retrying={schedule.refreshing} testId="board-error" />
    ) : (
      <div aria-busy="true" data-testid="board-loading">
        {showSkeleton ? <><LoadingStatus text="กำลังโหลดตารางห้อง…" /><Skeleton count={isWide ? 5 : 4} minHeight={isWide ? '64px' : '96px'} /></> : null}
      </div>
    );
  } else {
    const empty = data.bookings.length === 0 ? (
      <EmptyState title={date === today ? 'วันนี้ยังไม่มีการจอง' : 'วันที่เลือกยังไม่มีการจอง'} icon="calendar">
        {data.schedule.closedBy ? null : 'กด "+ เพิ่มการจอง" เพื่อบันทึกการจองจาก LINE โทรศัพท์ หรือหน้าร้าน'}
      </EmptyState>
    ) : null;
    // The grid scrolls sideways in its own box: focusable so keyboard users can scroll it (WCAG 2.1.1).
    const grid = <div className="sb-grid-scroll" tabIndex={0} role="region" aria-label="ตารางห้อง เลื่อนดูได้"><BoardGrid data={data} highlightId={highlight} /></div>;
    board = (
      <div className="ui-stack" aria-busy={schedule.refreshing || undefined}>
        {schedule.stale && updated ? <StaleDataBanner updatedAt={updated} onRetry={() => void schedule.reload()} /> : null}
        {empty}
        {isWide ? grid : (
          <>
            <SegmentedToggle
              label="รูปแบบการแสดง"
              value={mobileView}
              onChange={setMobileView}
              items={[{ value: 'list', label: 'แบบรายการ', testId: 'view-list' }, { value: 'grid', label: 'แบบตาราง', testId: 'view-grid' }]}
            />
            {mobileView === 'grid' ? grid : <BoardList data={data} highlightId={highlight} onChanged={onChanged} />}
          </>
        )}
      </div>
    );
  }

  const addHref = `/staff/bookings/new?date=${date}`;
  return (
    <div className="sb-page">
      <div className="sb-head">
        <PageTitle>ตารางห้อง</PageTitle>
        {isWide ? <Link to={addHref} className="ui-btn ui-btn--primary" data-testid="add-booking"><Icon name="plus" /> เพิ่มการจอง</Link> : null}
      </div>
      <DateBar date={date} today={today} onChange={setDate} />
      <div className="sb-meta">
        <SummaryChips data={data} queues={queues.data} />
        <span className="u-small u-muted" data-testid="board-updated">
          {updated ? `อัปเดตล่าสุด ${updated} น.` : 'กำลังโหลด…'}
        </span>
        <Button variant="tertiary" icon="refresh" loading={schedule.refreshing} loadingLabel="กำลังรีเฟรช…" onClick={() => { void schedule.reload(); void queues.reload(); }} data-testid="board-refresh">รีเฟรช</Button>
      </div>
      {closedBanner}
      {isWide ? (
        <div className="sb-layout">
          {board}
          <QueuePanel queues={queues} onChanged={onChanged} />
        </div>
      ) : (
        <div className="ui-stack">
          <Tabs
            label="เลือกดู"
            idPrefix="board"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'list', label: 'การจอง', testId: 'tab-list' },
              { value: 'call', label: `โทรตาม (${counts ? capCount(counts.callQueue) : '–'})`, ariaLabel: `โทรตาม ${counts ? counts.callQueue : 'กำลังโหลด'} รายการ`, testId: 'tab-call' },
              { value: 'approval', label: `รออนุมัติ (${counts ? capCount(counts.approvalQueue) : '–'})`, ariaLabel: `รออนุมัติ ${counts ? counts.approvalQueue : 'กำลังโหลด'} รายการ`, testId: 'tab-approval' },
            ]}
          />
          <TabPanel idPrefix="board" value="list" hidden={tab !== 'list'}>{board}</TabPanel>
          <TabPanel idPrefix="board" value="call" hidden={tab !== 'call'}>
            <QueueSection title="โทรตาม" id="m-call" count={queues.data ? queues.data.callQueue.length : null} queues={queues}>
              {(x) => <CallQueueList items={x.callQueue} serverNow={x.serverNow} onChanged={onChanged} />}
            </QueueSection>
          </TabPanel>
          <TabPanel idPrefix="board" value="approval" hidden={tab !== 'approval'}>
            <QueueSection title="รออนุมัติ" id="m-approval" count={queues.data ? queues.data.approvalQueue.length : null} queues={queues}>
              {(x) => <ApprovalQueueList items={x.approvalQueue} serverNow={x.serverNow} onChanged={onChanged} />}
            </QueueSection>
          </TabPanel>
          <Link to={addHref} className="ui-fab" data-testid="add-booking-fab"><Icon name="plus" /> เพิ่มการจอง</Link>
        </div>
      )}
      {detailId !== null ? (
        <BookingDetail
          bookingId={detailId}
          variant="drawer"
          onClose={() => navigate(`/staff?date=${date}&focus=${detailId}`, { keepFocus: true })}
          onChanged={onChanged}
        />
      ) : null}
    </div>
  );
}

export default function BoardPage() {
  const params = useParams();
  const [q, setQ] = useQueryState();
  const drawerOk = useMedia('(min-width: 840px)');
  const rawId = params['id'];
  const detailId = rawId !== undefined && /^\d+$/.test(rawId) ? Number(rawId) : null;
  const qDate = q.get('date');
  const date = qDate && isValidLocalDate(qDate) ? qDate : clientToday();
  const setDate = useCallback((d: LocalDate) => setQ({ date: d }), [setQ]);

  if (rawId !== undefined && detailId === null) {
    return (
      <div className="ui-stack" data-testid="booking-not-found">
        <PageTitle>ไม่พบการจองนี้</PageTitle>
        <Link to="/staff" className="ui-link-btn">กลับไปตารางห้อง</Link>
      </div>
    );
  }
  if (detailId !== null && !drawerOk) {
    return <BookingDetail bookingId={detailId} variant="page" onClose={() => navigate(`/staff?date=${date}`)} />;
  }
  return <Board date={date} setDate={setDate} detailId={detailId} />;
}
