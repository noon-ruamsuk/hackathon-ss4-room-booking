// Bell: list, unread count, read marks (§2.9.3, §2.9.5).
import type { NotificationView, UnreadCount } from '../../contracts/api-types.ts';
import { NOTIFICATION_RULES } from '../../domain/config.ts';
import { DomainException } from '../../domain/errors.ts';
import type { NotificationPayload, NotificationType } from '../../domain/notifications.ts';
import type { InstantMs } from '../../domain/types.ts';
import {
  countUnread, latestVisibleId, listVisible, markIdsRead, setReadCursor, type NotificationListRow, type Viewer,
} from '../../data/repos/notifications.ts';

export function unreadFor(sql: SqlStorage, viewer: Viewer): UnreadCount {
  const cap = NOTIFICATION_RULES.unreadCountCap;
  const n = countUnread(sql, viewer, cap);
  return n >= cap ? { unreadCount: cap - 1, unreadCapped: true } : { unreadCount: n, unreadCapped: false };
}

function toView(row: NotificationListRow): NotificationView {
  const p = JSON.parse(row.payload_json) as NotificationPayload;
  const data: NotificationView['data'] = {};
  if (p.roomId !== undefined) data.roomId = p.roomId;
  if (p.localDate !== undefined) data.localDate = p.localDate;
  if (p.start !== undefined) data.start = p.start;
  if (p.end !== undefined) data.end = p.end;
  if (p.affectedCount !== undefined) data.affectedCount = p.affectedCount;
  const type = row.type as NotificationType;
  return {
    notificationId: row.notification_id,
    type,
    createdAt: row.created_at_utc,
    read: row.is_read === 1,
    bookingId: row.booking_id,
    data,
    customerName: row.customer_name,
    actorDisplayName: type === 'BOOKING_CHANGED_BY_OTHER' ? row.actor_display_name : null,
  };
}

function positiveInt(raw: unknown, field: string, min: number, max: number): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) throw new DomainException({ code: 'INVALID_FIELD', details: { field } });
  return n;
}

export function listNotifications(
  sql: SqlStorage,
  viewer: Viewer,
  query: { cursor?: unknown; limit?: unknown },
): { items: NotificationView[]; nextCursor: number | null } & UnreadCount {
  const cursor = query.cursor === undefined || query.cursor === '' ? null : positiveInt(query.cursor, 'cursor', 1, Number.MAX_SAFE_INTEGER);
  const limit = query.limit === undefined || query.limit === '' ? 20 : positiveInt(query.limit, 'limit', 1, 50);
  const rows = listVisible(sql, viewer, cursor, limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(toView),
    nextCursor: rows.length > limit && last ? last.notification_id : null,
    ...unreadFor(sql, viewer),
  };
}

/** { ids: number[] } (1–100) or { all: true, upToId }. Invisible or unknown ids are skipped silently. */
export function markRead(sql: SqlStorage, viewer: Viewer, body: unknown, now: InstantMs): UnreadCount {
  const raw = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  if (raw['all'] === true) {
    const upToId = positiveInt(raw['upToId'], 'upToId', 0, Number.MAX_SAFE_INTEGER);
    const latest = latestVisibleId(sql, viewer) ?? 0;
    setReadCursor(sql, viewer.staffId, Math.min(upToId, latest), now); // never ahead of what exists
    return unreadFor(sql, viewer);
  }
  const ids = raw['ids'];
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || !ids.every((i) => Number.isInteger(i) && (i as number) > 0)) {
    throw new DomainException({ code: 'INVALID_FIELD', details: { field: 'ids' } });
  }
  markIdsRead(sql, viewer, ids as number[], now);
  return unreadFor(sql, viewer);
}

export function unreadWithLatest(sql: SqlStorage, viewer: Viewer): UnreadCount & { latestId: number | null } {
  return { ...unreadFor(sql, viewer), latestId: latestVisibleId(sql, viewer) };
}
