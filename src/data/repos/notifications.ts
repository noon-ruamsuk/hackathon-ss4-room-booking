// notifications, notification_cursors, notification_reads (§2.9.3).
import { toIso } from '../../domain/time.ts';
import type { Audience, NotificationDraft, NotificationPayload, NotificationType, PushStatus } from '../../domain/notifications.ts';
import type { InstantMs, StaffRole } from '../../domain/types.ts';

export type NotificationRow = {
  notification_id: number;
  type: string;
  audience: string;
  recipient_staff_id: string | null;
  actor_staff_id: string | null;
  booking_id: number | null;
  local_date: string | null;
  payload_json: string;
  dedupe_key: string;
  created_at_utc: string;
  push_status: string;
  push_attempts: number;
  starts_at_utc: string | null;
};

export interface Viewer {
  staffId: string;
  role: StaffRole;
}

/** SQL fragment: rows this viewer may see (audience + not their own action). Binds: role, staffId, staffId. */
const VISIBLE = `(n.audience = 'ALL_STAFF' OR (n.audience = 'OWNER_ONLY' AND ? = 'OWNER') OR n.recipient_staff_id = ?)
  AND (n.actor_staff_id IS NULL OR n.actor_staff_id <> ?)`;

/**
 * INSERT … ON CONFLICT(dedupe_key) DO NOTHING, then writes the payload with the real id.
 * Returns the new id, or null when the dedupe key already existed.
 */
export function insertNotification(
  sql: SqlStorage,
  draft: NotificationDraft,
  buildPayload: (id: number) => NotificationPayload,
  pushStatus: PushStatus,
  now: InstantMs,
): number | null {
  const inserted = sql.exec<{ notification_id: number }>(
    `INSERT INTO notifications (type, audience, recipient_staff_id, actor_staff_id, booking_id, local_date, payload_json, dedupe_key,
       created_at_utc, push_status, push_attempts, starts_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, 0, ?)
     ON CONFLICT(dedupe_key) DO NOTHING RETURNING notification_id`,
    draft.type, draft.audience, draft.recipientStaffId, draft.actorStaffId, draft.bookingId, draft.localDate, draft.dedupeKey,
    toIso(now), pushStatus, draft.startsAt === null ? null : toIso(draft.startsAt),
  ).toArray()[0];
  if (!inserted) return null;
  const id = inserted.notification_id;
  sql.exec('UPDATE notifications SET payload_json = ? WHERE notification_id = ?', JSON.stringify(buildPayload(id)), id);
  return id;
}

export function readCursor(sql: SqlStorage, staffId: string): number {
  return sql.exec<{ read_through_id: number }>('SELECT read_through_id FROM notification_cursors WHERE staff_id = ?', staffId)
    .toArray()[0]?.read_through_id ?? 0;
}

export function setReadCursor(sql: SqlStorage, staffId: string, readThroughId: number, now: InstantMs): void {
  sql.exec(
    `INSERT INTO notification_cursors (staff_id, read_through_id, updated_at_utc) VALUES (?, ?, ?)
     ON CONFLICT(staff_id) DO UPDATE SET read_through_id = MAX(read_through_id, excluded.read_through_id), updated_at_utc = excluded.updated_at_utc`,
    staffId, readThroughId, toIso(now),
  );
  sql.exec('DELETE FROM notification_reads WHERE staff_id = ? AND notification_id <= ?', staffId, readThroughId);
}

/** Unread count, stopping at `cap` rows (§2.9.3). */
export function countUnread(sql: SqlStorage, viewer: Viewer, cap: number): number {
  const c = readCursor(sql, viewer.staffId);
  return sql.exec<{ n: number }>(
    `SELECT COUNT(*) AS n FROM (
       SELECT 1 FROM notifications n
       WHERE n.notification_id > ? AND ${VISIBLE}
         AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.staff_id = ? AND r.notification_id = n.notification_id)
       LIMIT ?)`,
    c, viewer.role, viewer.staffId, viewer.staffId, viewer.staffId, cap,
  ).one().n;
}

export function latestVisibleId(sql: SqlStorage, viewer: Viewer): number | null {
  return sql.exec<{ id: number | null }>(`SELECT MAX(n.notification_id) AS id FROM notifications n WHERE ${VISIBLE}`, viewer.role, viewer.staffId, viewer.staffId)
    .one().id;
}

export type NotificationListRow = NotificationRow & { is_read: number; customer_name: string | null; actor_display_name: string | null };

/** Newest first; `before` = only ids smaller than this (cursor paging). */
export function listVisible(sql: SqlStorage, viewer: Viewer, before: number | null, limit: number): NotificationListRow[] {
  const c = readCursor(sql, viewer.staffId);
  return sql.exec<NotificationListRow>(
    `SELECT n.*,
       CASE WHEN n.notification_id <= ? OR EXISTS (SELECT 1 FROM notification_reads r WHERE r.staff_id = ? AND r.notification_id = n.notification_id)
            THEN 1 ELSE 0 END AS is_read,
       b.customer_name AS customer_name,
       s.display_name AS actor_display_name
     FROM notifications n
     LEFT JOIN bookings b ON b.booking_id = n.booking_id
     LEFT JOIN staff s ON s.staff_id = n.actor_staff_id
     WHERE ${VISIBLE} AND (? IS NULL OR n.notification_id < ?)
     ORDER BY n.notification_id DESC LIMIT ?`,
    c, viewer.staffId, viewer.role, viewer.staffId, viewer.staffId, before, before, limit,
  ).toArray();
}

/** Marks visible ids above the cursor as read; other ids are skipped silently. */
export function markIdsRead(sql: SqlStorage, viewer: Viewer, ids: readonly number[], now: InstantMs): void {
  const c = readCursor(sql, viewer.staffId);
  for (const id of ids) {
    if (id <= c) continue;
    sql.exec(
      `INSERT INTO notification_reads (staff_id, notification_id, read_at_utc)
       SELECT ?, n.notification_id, ? FROM notifications n WHERE n.notification_id = ? AND ${VISIBLE}
       ON CONFLICT DO NOTHING`,
      viewer.staffId, toIso(now), id, viewer.role, viewer.staffId, viewer.staffId,
    );
  }
}

export function getNotification(sql: SqlStorage, id: number): NotificationRow | null {
  return sql.exec<NotificationRow>('SELECT * FROM notifications WHERE notification_id = ?', id).toArray()[0] ?? null;
}

export function listPendingPush(sql: SqlStorage, limit: number): NotificationRow[] {
  return sql.exec<NotificationRow>(`SELECT * FROM notifications WHERE push_status = 'PENDING' ORDER BY notification_id LIMIT ?`, limit).toArray();
}

export function countPendingPush(sql: SqlStorage): number {
  return sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM notifications WHERE push_status = 'PENDING'`).one().n;
}

export function incrementPushAttempts(sql: SqlStorage, id: number): void {
  sql.exec('UPDATE notifications SET push_attempts = push_attempts + 1 WHERE notification_id = ?', id);
}

export function setPushStatus(sql: SqlStorage, id: number, status: PushStatus): void {
  sql.exec('UPDATE notifications SET push_status = ? WHERE notification_id = ?', status, id);
}

/** Retention (§2.9.4): delete rows created before the cutoff, at most `limit` per call. reads cascade. */
export function deleteNotificationsBefore(sql: SqlStorage, cutoff: InstantMs, limit: number): number {
  return sql.exec(
    'DELETE FROM notifications WHERE notification_id IN (SELECT notification_id FROM notifications WHERE created_at_utc < ? ORDER BY notification_id LIMIT ?)',
    toIso(cutoff), limit,
  ).rowsWritten;
}

export function countNotifications(sql: SqlStorage, type?: NotificationType): number {
  return type === undefined
    ? sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM notifications').one().n
    : sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE type = ?', type).one().n;
}

export type { Audience };
