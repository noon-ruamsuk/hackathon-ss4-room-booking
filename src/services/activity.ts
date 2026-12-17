// Activity log use cases (feature: activity log): list booking events across bookings with filters and
// counts, and the owner's CSV export. Read-only.
import type { ActivityItemView, ActivityResponse, ActivitySummary } from '../contracts/api-types.ts';
import { ACTIVITY_RULES, activityCursor, parseActivityQuery, type ActivityFilter, type ActivityQueryInput } from '../domain/activity.ts';
import { DomainException } from '../domain/errors.ts';
import type { EventAction, InstantMs } from '../domain/types.ts';
import { countActivity, listActivity, type ActivityRow } from '../data/repos/activity.ts';
import { toBooking } from '../data/repos/bookings.ts';
import { inReadTransaction } from '../data/transaction.ts';
import { activityCsv } from './activity-csv.ts';
import type { ServiceDeps } from './deps.ts';
import { toEventView, toStaffBookingView, type ViewContext, loadViewContext } from './views.ts';

function filterOf(input: ActivityQueryInput, now: InstantMs): ActivityFilter {
  const r = parseActivityQuery(input, now);
  if (!r.ok) throw new DomainException(r.error);
  return r.value;
}

function toItem(row: ActivityRow, ctx: ViewContext): ActivityItemView & { phone: string } {
  const b = toStaffBookingView(toBooking(row), ctx);
  return {
    ...toEventView(row, ctx),
    booking: {
      bookingId: b.bookingId, publicRef: b.publicRef, customerName: b.customerName, roomId: b.roomId, roomName: b.roomName,
      date: b.date, start: b.start, end: b.end, status: b.status,
    },
    phone: b.phone,
  };
}

/** GET /api/staff/activity. Items carry no phone number (staff open the booking to call). */
export function getActivity(deps: ServiceDeps, input: ActivityQueryInput, now: InstantMs): Omit<ActivityResponse, 'serverNow'> {
  const f = filterOf(input, now);
  return inReadTransaction(deps.storage, (sql) => {
    const ctx = loadViewContext(sql);
    const rows = listActivity(sql, f, f.limit + 1); // one extra row tells whether another page exists
    const page = rows.slice(0, f.limit);
    const last = page.at(-1);
    const summary: ActivitySummary = { total: 0, byAction: {}, shortNoticeCancels: 0 };
    for (const c of countActivity(sql, f)) {
      const a = c.action as EventAction;
      summary.byAction[a] = (summary.byAction[a] ?? 0) + c.n;
      summary.total += c.n;
      if (a === 'CANCELLED' && c.notice_class === 'SHORT_NOTICE') summary.shortNoticeCancels += c.n;
    }
    return {
      range: { from: f.from, to: f.to },
      items: page.map((r) => {
        const { phone: _phone, ...item } = toItem(r, ctx);
        return item;
      }),
      summary,
      nextCursor: rows.length > f.limit && last ? activityCursor(last.recorded_at_utc, last.event_id) : null,
      staff: [...ctx.staffNames].map(([staffId, displayName]) => ({ staffId, displayName }))
        .sort((x, y) => x.displayName.localeCompare(y.displayName, 'th')),
      rooms: [...ctx.rooms.values()].map((r) => ({ roomId: r.roomId, roomName: r.displayName })).sort((x, y) => x.roomId.localeCompare(y.roomId)),
    };
  });
}

/** GET /api/staff/activity/export.csv (OWNER): the same filters, every page, up to ACTIVITY_RULES.exportMaxRows. */
export function exportActivity(deps: ServiceDeps, input: ActivityQueryInput, now: InstantMs): { filename: string; body: string } {
  const f = filterOf({ ...input, limit: undefined, cursor: undefined }, now);
  return inReadTransaction(deps.storage, (sql) => {
    const ctx = loadViewContext(sql);
    const rows = listActivity(sql, f, ACTIVITY_RULES.exportMaxRows + 1);
    const truncated = rows.length > ACTIVITY_RULES.exportMaxRows;
    const items = rows.slice(0, ACTIVITY_RULES.exportMaxRows).map((r) => toItem(r, ctx));
    return { filename: `activity_${f.from}_${f.to}.csv`, body: activityCsv(items, truncated) };
  });
}
