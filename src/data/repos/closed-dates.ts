// closed_dates + closed_date_events (H8, H20).
import { toIso } from '../../domain/time.ts';
import type { InstantMs, LocalDate } from '../../domain/types.ts';

export type ClosedDateRow = { local_date: string; reason: string; created_by: string; created_at_utc: string };

export function isClosedDate(sql: SqlStorage, date: LocalDate): boolean {
  return sql.exec('SELECT 1 FROM closed_dates WHERE local_date = ?', date).toArray().length > 0;
}

export function getClosedDate(sql: SqlStorage, date: LocalDate): ClosedDateRow | null {
  return sql.exec<ClosedDateRow>('SELECT * FROM closed_dates WHERE local_date = ?', date).toArray()[0] ?? null;
}

export function listClosedDates(sql: SqlStorage, from: LocalDate | null, to: LocalDate | null): ClosedDateRow[] {
  return sql.exec<ClosedDateRow>(
    'SELECT * FROM closed_dates WHERE (? IS NULL OR local_date >= ?) AND (? IS NULL OR local_date <= ?) ORDER BY local_date',
    from, from, to, to,
  ).toArray();
}

export function allClosedDateValues(sql: SqlStorage): string[] {
  return sql.exec<{ local_date: string }>('SELECT local_date FROM closed_dates').toArray().map((r) => r.local_date);
}

export function insertClosedDate(sql: SqlStorage, date: LocalDate, reason: string, createdBy: string, now: InstantMs): void {
  sql.exec('INSERT INTO closed_dates (local_date, reason, created_by, created_at_utc) VALUES (?, ?, ?, ?)', date, reason, createdBy, toIso(now));
}

export function deleteClosedDate(sql: SqlStorage, date: LocalDate): void {
  sql.exec('DELETE FROM closed_dates WHERE local_date = ?', date);
}

export function insertClosedDateEvent(sql: SqlStorage, date: LocalDate, action: 'CLOSED' | 'REOPENED', reason: string | null, actorRef: string, now: InstantMs): number {
  return sql.exec<{ event_id: number }>(
    'INSERT INTO closed_date_events (local_date, action, reason, actor_ref, recorded_at_utc) VALUES (?, ?, ?, ?, ?) RETURNING event_id',
    date, action, reason, actorRef, toIso(now),
  ).one().event_id;
}
