// /staff/activity: every booking action across bookings (who did what, when), filterable, with counts for a
// report. Any staff can read it; only the owner sees "ส่งออก CSV" (the file has phone numbers; the server
// enforces it too). Filters live in the URL, so a filtered view can be shared and the back button works.
// Layout + wiring only: labels come from ./model.ts and web/copy, the look from the kit.
import { useEffect, useId, useState, type FormEvent } from 'react';
import type { ActivityItemView, ActivityResponse } from '../../../contracts/api-types.ts';
import { EVENT_ACTIONS, fromIso, todayOf, type EventAction } from '../../../domain/index.ts';
import {
  Alert, Badge, Button, DateField, EmptyState, Icon, LoadErrorPanel, LoadingStatus, PageTitle, SelectField, Skeleton,
  StaleDataBanner, StatusBadge, TextField, primaryStatusOf, useDelayedSkeleton,
} from '../../../ui/index.ts';
import type { ApiFail } from '../../api-client/index.ts';
import { formatDate, formatInstant, formatTimeRange, timeOfIso } from '../../format.ts';
import { Link, useQueryState } from '../../router.tsx';
import { useResource } from '../../state/resource.ts';
import { useSession } from '../../state/session.tsx';
import { activityApi } from './api.ts';
import { ACTOR_WEB, EVENT_LOOK, actorText, detailText, eventLabel, lastDays, queryFromUrl, toSearch } from './model.ts';
import './activity.css';

function filterErrorText(e: ApiFail | null): string | null {
  if (!e || e.error.code !== 'INVALID_FIELD') return null;
  const d = e.error.details ?? {};
  if (d['field'] === 'from' && typeof d['maxDays'] === 'number') return `ช่วงวันที่ยาวได้ไม่เกิน ${d['maxDays']} วัน กรุณาเลือกช่วงให้สั้นลง`;
  if (d['field'] === 'from' || d['field'] === 'to') return 'ช่วงวันที่ไม่ถูกต้อง: วันเริ่มต้องไม่อยู่หลังวันสิ้นสุด';
  if (d['field'] === 'q') return 'คำค้นยาวเกินไป';
  return 'ตัวกรองไม่ถูกต้อง กรุณาล้างตัวกรองแล้วลองใหม่';
}

function Row({ e }: { e: ActivityItemView }) {
  const look = EVENT_LOOK[e.action];
  const b = e.booking;
  const detail = detailText(e);
  return (
    <tr data-testid={`activity-row-${e.eventId}`} data-action={e.action}>
      <td><span className="act-label">เวลา</span><span className="u-num u-nowrap">{formatInstant(e.recordedAt)}</span></td>
      <td><span className="act-label">การกระทำ</span><Badge tone={look.tone} icon={look.icon}>{eventLabel(e.action)}</Badge></td>
      <td>
        <span className="act-label">การจอง</span>
        <span className="act-booking">
          <span className="u-strong u-wrap-any">{b.customerName}</span>
          <span className="u-small u-muted u-num">{b.roomName} · {formatDate(b.date)} {formatTimeRange(b.start, b.end)} · <span className="u-code">{b.publicRef}</span></span>
        </span>
      </td>
      <td><span className="act-label">รายละเอียด</span><span className="u-small u-wrap-any">{detail || '–'}</span></td>
      <td><span className="act-label">ผู้ทำ</span>{actorText(e)}</td>
      <td><span className="act-label">สถานะปัจจุบัน</span><StatusBadge status={primaryStatusOf(b.status)} /></td>
      <td>
        <Link to={`/staff/bookings/${b.bookingId}?date=${b.date}`} className="ui-link-btn u-nowrap" aria-label={`เปิดรายละเอียด ${b.customerName} ${b.publicRef}`}>
          เปิดรายละเอียด
        </Link>
      </td>
    </tr>
  );
}

export default function ActivityPage() {
  const [params, setParams] = useQueryState();
  const query = queryFromUrl(params);
  const search = toSearch(query, null);
  const { user } = useSession();
  const isOwner = user?.role === 'OWNER';
  const res = useResource<ActivityResponse>(`activity${search}`, () => activityApi.list(query, null), { refetchOnFocus: true });
  const showSkeleton = useDelayedSkeleton(res.loading);
  const [text, setText] = useState(query.q);
  const [more, setMore] = useState<{ key: string; items: ActivityItemView[]; cursor: string | null; loading: boolean; error: boolean }>({ key: '', items: [], cursor: null, loading: false, error: false });
  const titleId = useId();
  const d = res.data;

  useEffect(() => setText(query.q), [query.q]);
  // A new filter (or a refresh) starts paging again from the first page.
  useEffect(() => {
    setMore({ key: search, items: [], cursor: d?.nextCursor ?? null, loading: false, error: false });
  }, [search, d]);

  const set = (patch: Record<string, string | null>) => setParams(patch, { push: true });
  const today = d ? todayOf(fromIso(d.serverNow)) : null;
  const from = query.from || d?.range.from || '';
  const to = query.to || d?.range.to || '';

  function setRange(nextFrom: string, nextTo: string) {
    // Keep the range valid while typing: moving one end past the other moves both.
    if (nextFrom && nextTo && nextFrom > nextTo) {
      if (nextFrom !== from) nextTo = nextFrom;
      else nextFrom = nextTo;
    }
    set({ from: nextFrom || null, to: nextTo || null });
  }

  async function loadMore() {
    if (!more.cursor || more.loading) return;
    setMore((m) => ({ ...m, loading: true, error: false }));
    const r = await activityApi.list(query, more.cursor);
    setMore((m) => (m.key !== search ? m : r.ok
      ? { ...m, items: [...m.items, ...r.data.items], cursor: r.data.nextCursor, loading: false }
      : { ...m, loading: false, error: true }));
  }

  function onSearch(ev: FormEvent) {
    ev.preventDefault();
    set({ q: text.trim() || null });
  }

  const filtersOn = !!(query.action || query.room || query.actor || query.q);
  const items = d ? [...d.items, ...(more.key === search ? more.items : [])] : [];
  const filterError = filterErrorText(res.error);

  let body;
  if (res.loading || (!d && !res.error)) {
    body = showSkeleton ? <div aria-busy="true" className="ui-stack"><LoadingStatus text="กำลังโหลดประวัติรายการ…" /><Skeleton count={5} minHeight="44px" /></div> : <div aria-busy="true" />;
  } else if (filterError) {
    body = <Alert tone="error" role="alert" testId="activity-filter-error">{filterError}</Alert>;
  } else if (!d) {
    body = <LoadErrorPanel title="โหลดประวัติรายการไม่สำเร็จ" onRetry={() => void res.reload()} retrying={res.refreshing} />;
  } else if (items.length === 0) {
    body = (
      <EmptyState title="ไม่มีรายการในช่วงนี้" icon="clock">
        {filtersOn ? 'ลองล้างตัวกรอง หรือเลือกช่วงวันที่ให้กว้างขึ้น' : 'ลองเลือกช่วงวันที่ให้กว้างขึ้น'}
      </EmptyState>
    );
  } else {
    body = (
      <div className="ui-stack act-list">
        <table className="ui-table act-table" aria-labelledby={titleId} data-testid="activity-table">
          <thead>
            <tr>
              <th scope="col">เวลา</th>
              <th scope="col">การกระทำ</th>
              <th scope="col">การจอง</th>
              <th scope="col">รายละเอียด</th>
              <th scope="col">ผู้ทำ</th>
              <th scope="col">สถานะปัจจุบัน</th>
              <th scope="col"><span className="u-sr">ลิงก์</span></th>
            </tr>
          </thead>
          <tbody>{items.map((e) => <Row key={e.eventId} e={e} />)}</tbody>
        </table>
        <p className="u-small u-muted" role="status" data-testid="activity-shown">แสดง {items.length} จาก {d.summary.total} รายการ</p>
        {more.cursor ? (
          <Button variant="secondary" loading={more.loading} loadingLabel="กำลังโหลด…" onClick={() => void loadMore()} data-testid="activity-more">โหลดเพิ่ม</Button>
        ) : null}
        {more.error ? <Alert tone="error" role="alert">โหลดเพิ่มไม่สำเร็จ ลองกด "โหลดเพิ่ม" อีกครั้ง</Alert> : null}
      </div>
    );
  }

  const counts = d?.summary.byAction ?? {};
  return (
    <div className="ui-stack ui-stack--lg" data-testid="activity-page">
      <div className="act-head">
        <PageTitle>ประวัติรายการ</PageTitle>
        {isOwner ? (
          <a className="ui-btn ui-btn--secondary" href={activityApi.exportHref({ ...query, from, to })} download data-testid="activity-export">
            <Icon name="download" /> ส่งออก CSV
          </a>
        ) : null}
      </div>
      <p className="u-muted">ทุกการกระทำกับการจอง ทั้งวันนี้และย้อนหลัง กรองตามวันที่บันทึกรายการ{isOwner ? ' ไฟล์ CSV มีเบอร์โทรลูกค้า เก็บให้ปลอดภัย' : ''}</p>

      <section className="ui-stack" aria-label="ตัวกรอง">
        <div className="act-filters">
          <DateField label="ตั้งแต่ (พ.ศ.)" value={from} onChange={(v) => setRange(v, to)} testId="activity-from" />
          <DateField label="ถึง (พ.ศ.)" value={to} onChange={(v) => setRange(from, v)} testId="activity-to" />
          <SelectField
            label="การกระทำ"
            value={query.action}
            onChange={(ev) => set({ action: ev.target.value || null })}
            options={[{ value: '', label: 'ทั้งหมด' }, ...EVENT_ACTIONS.map((a) => ({ value: a, label: eventLabel(a) }))]}
            data-testid="activity-action"
          />
          <SelectField
            label="ห้อง"
            value={query.room}
            onChange={(ev) => set({ room: ev.target.value || null })}
            options={[{ value: '', label: 'ทุกห้อง' }, ...(d?.rooms ?? []).map((r) => ({ value: r.roomId, label: r.roomName }))]}
            data-testid="activity-room"
          />
          <SelectField
            label="ผู้ทำ"
            value={query.actor}
            onChange={(ev) => set({ actor: ev.target.value || null })}
            options={[{ value: '', label: 'ทุกคน' }, { value: ACTOR_WEB, label: 'ลูกค้า (เว็บ)' }, ...(d?.staff ?? []).map((s) => ({ value: s.staffId, label: s.displayName }))]}
            data-testid="activity-actor"
          />
        </div>
        <div className="act-toolbar">
          {today ? (
            <div className="act-quick" role="group" aria-label="ช่วงวันที่ด่วน">
              {([['วันนี้', 1], ['7 วัน', 7], ['30 วัน', 30]] as const).map(([label, n]) => {
                const r = lastDays(today, n);
                const on = from === r.from && to === r.to;
                return <Button key={n} variant={on ? 'primary' : 'secondary'} aria-pressed={on} onClick={() => set({ from: r.from, to: r.to })} data-testid={`activity-range-${n}`}>{label}</Button>;
              })}
            </div>
          ) : null}
          <form className="act-search" role="search" onSubmit={onSearch}>
            <TextField label="ค้นหา" hint="ชื่อลูกค้า รหัสการจอง หรือเบอร์โทร" value={text} onChange={(ev) => setText(ev.target.value)} maxLength={60} data-testid="activity-q" />
            <Button type="submit" variant="secondary" icon="search" data-testid="activity-search">ค้นหา</Button>
          </form>
          {filtersOn ? <Button variant="tertiary" onClick={() => set({ action: null, room: null, actor: null, q: null })} data-testid="activity-clear">ล้างตัวกรอง</Button> : null}
        </div>
      </section>

      {d && !filterError ? (
        <section className="ui-stack ui-stack--sm" aria-label="สรุปตามประเภท" data-testid="activity-summary">
          <div className="act-summary">
            <Button variant={query.action ? 'secondary' : 'primary'} aria-pressed={!query.action} onClick={() => set({ action: null })} data-testid="activity-sum-all">
              ทั้งหมด <span className="u-num">{d.summary.total}</span>
            </Button>
            {EVENT_ACTIONS.filter((a) => (counts[a] ?? 0) > 0 || query.action === a).map((a: EventAction) => (
              <Button key={a} variant={query.action === a ? 'primary' : 'secondary'} aria-pressed={query.action === a} onClick={() => set({ action: query.action === a ? null : a })} data-testid={`activity-sum-${a}`}>
                {eventLabel(a)} <span className="u-num">{counts[a] ?? 0}</span>
              </Button>
            ))}
          </div>
          {d.summary.shortNoticeCancels > 0 ? <p className="u-small u-muted">ในจำนวนนี้ยกเลิกกระชั้นชิด {d.summary.shortNoticeCancels} รายการ</p> : null}
        </section>
      ) : null}

      <section className="ui-stack ui-stack--sm" aria-busy={res.refreshing || undefined}>
        <div className="act-head">
          <h2 id={titleId} className="act-h2">รายการ{d ? ` ${formatDate(d.range.from)} – ${formatDate(d.range.to)}` : ''}</h2>
          <span className="ui-row">
            <span className="u-small u-muted">{res.updatedAt ? `อัปเดตล่าสุด ${timeOfIso(res.updatedAt)} น.` : ''}</span>
            <Button variant="tertiary" icon="refresh" loading={res.refreshing} loadingLabel="กำลังรีเฟรช…" onClick={() => void res.reload()} data-testid="activity-refresh">รีเฟรช</Button>
          </span>
        </div>
        {res.stale && res.updatedAt ? <StaleDataBanner updatedAt={timeOfIso(res.updatedAt)} onRetry={() => void res.reload()} /> : null}
        {body}
      </section>
    </div>
  );
}
