// Activity log presentation helpers: filters <-> URL, labels and detail text. No rendering here.
import type { ActivityItemView, BookingChange } from '../../../contracts/api-types.ts';
import { ACTIVITY_ACTOR_WEB, addDays, EVENT_ACTIONS, type EventAction } from '../../../domain/index.ts';
import type { BadgeTone, IconName } from '../../../ui/index.ts';
import { CANCEL_REASON_LABEL, EVENT_LABEL, RELEASE_REASON_LABEL } from '../../copy/messages.th.ts';
import { formatDate, formatTimeRange } from '../../format.ts';

export interface ActivityQuery {
  from: string; // '' = server default
  to: string;
  action: string; // '' = all, else one EventAction
  room: string;
  actor: string;
  q: string;
}

const KEYS = ['from', 'to', 'action', 'room', 'actor', 'q'] as const;

export function queryFromUrl(p: URLSearchParams): ActivityQuery {
  const get = (k: string) => p.get(k) ?? '';
  const action = get('action');
  return { from: get('from'), to: get('to'), action: (EVENT_ACTIONS as readonly string[]).includes(action) ? action : '', room: get('room'), actor: get('actor'), q: get('q') };
}

export function toSearch(q: ActivityQuery, cursor: string | null): string {
  const p = new URLSearchParams();
  for (const k of KEYS) if (q[k]) p.set(k, q[k]);
  if (cursor) p.set('cursor', cursor);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const ACTOR_WEB = ACTIVITY_ACTOR_WEB;

/** Quick ranges: last N local days ending today. */
export function lastDays(today: string, n: number): { from: string; to: string } {
  return { from: addDays(today, -(n - 1)), to: today };
}

/** Badge look per action (semantic tones from the kit; no colours here). */
export const EVENT_LOOK: Record<EventAction, { tone: BadgeTone; icon: IconName }> = {
  CREATED: { tone: 'info', icon: 'plus' },
  APPROVED: { tone: 'approved', icon: 'checkCircle' },
  REJECTED: { tone: 'cancelled', icon: 'ban' },
  CONFIRMED: { tone: 'confirmed', icon: 'checkCircle' },
  CHECKED_IN: { tone: 'checked-in', icon: 'door' },
  RESCHEDULED: { tone: 'warning', icon: 'calendar' },
  CANCELLED: { tone: 'cancelled', icon: 'ban' },
  RELEASED_NO_SHOW: { tone: 'released', icon: 'ban' },
};

export function eventLabel(a: string): string {
  return EVENT_LABEL[a] ?? a;
}

function changeText(c: BookingChange): string {
  return `ห้อง ${c.roomId} ${formatDate(c.date)} ${formatTimeRange(c.start, c.end)}`;
}

/** The "รายละเอียด" cell: reason, notice class, or before → after of a reschedule. */
export function detailText(e: ActivityItemView): string {
  const parts: string[] = [];
  if (e.reasonCode) parts.push(`เหตุผล: ${(e.action === 'RELEASED_NO_SHOW' ? RELEASE_REASON_LABEL[e.reasonCode] : CANCEL_REASON_LABEL[e.reasonCode]) ?? e.reasonCode}`);
  if (e.noticeClass === 'SHORT_NOTICE') parts.push('กระชั้นชิด');
  if (e.changes) parts.push(`${changeText(e.changes.before)} → ${changeText(e.changes.after)}`);
  return parts.join(' · ');
}

export function actorText(e: ActivityItemView): string {
  if (e.actor.staff) return e.actor.staff.displayName;
  if (e.actor.type === 'CUSTOMER_WEB') return 'ลูกค้า (เว็บ)';
  return 'ระบบ';
}
