// audit_events (IR-01): authentication and account actions. Booking and closed-date actions are audited in
// booking_events and closed_date_events; listAudit() unions all three for the owner.
import { toIso } from '../../domain/time.ts';
import type { InstantMs } from '../../domain/types.ts';

export const AUDIT_ACTIONS = [
  'LOGIN_SUCCEEDED', 'LOGIN_FAILED', 'LOGIN_RATE_LIMITED', 'LOGOUT', 'PASSWORD_CHANGED',
  'ACCOUNT_CREATED', 'ACCOUNT_UPDATED', 'ACCOUNT_DEACTIVATED', 'ACCOUNT_REACTIVATED', 'PASSWORD_RESET',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface NewAuditEvent {
  action: AuditAction;
  actorStaffId: string | null;
  targetStaffId: string | null;
  username: string | null;
  ip: string | null;
  details: Record<string, unknown> | null;
}

export function insertAudit(sql: SqlStorage, e: NewAuditEvent, now: InstantMs): number {
  return sql.exec<{ audit_id: number }>(
    `INSERT INTO audit_events (recorded_at_utc, action, actor_staff_id, target_staff_id, username, ip, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING audit_id`,
    toIso(now), e.action, e.actorStaffId, e.targetStaffId,
    e.username === null ? null : e.username.slice(0, 64), e.ip === null ? null : e.ip.slice(0, 64),
    e.details === null ? null : JSON.stringify(e.details),
  ).one().audit_id;
}

export type AuditListRow = {
  source: string; // 'ACCOUNT' | 'BOOKING' | 'CLOSED_DATE'
  id: number;
  recorded_at_utc: string;
  action: string;
  actor_staff_id: string | null;
  actor_type: string | null;
  target: string | null;
  username: string | null;
  ip: string | null;
  details_json: string | null;
};

/** Newest first across the three audit tables. `before` = recorded_at_utc upper bound (exclusive) for paging. */
export function listAudit(sql: SqlStorage, before: string | null, limit: number): AuditListRow[] {
  return sql.exec<AuditListRow>(
    `SELECT * FROM (
       SELECT 'ACCOUNT' AS source, audit_id AS id, recorded_at_utc, action, actor_staff_id, NULL AS actor_type,
              target_staff_id AS target, username, ip, details_json FROM audit_events
       UNION ALL
       SELECT 'BOOKING', event_id, recorded_at_utc, action, actor_ref, actor_type, CAST(booking_id AS TEXT), NULL, NULL,
              json_object('reasonCode', reason_code, 'noticeClass', notice_class) FROM booking_events
       UNION ALL
       SELECT 'CLOSED_DATE', event_id, recorded_at_utc, action, actor_ref, 'STAFF', local_date, NULL, NULL,
              json_object('reason', reason) FROM closed_date_events
     ) WHERE (? IS NULL OR recorded_at_utc < ?)
     ORDER BY recorded_at_utc DESC, source, id DESC LIMIT ?`,
    before, before, limit,
  ).toArray();
}

export function countAudit(sql: SqlStorage, action?: AuditAction): number {
  return action === undefined
    ? sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM audit_events').one().n
    : sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM audit_events WHERE action = ?', action).one().n;
}
