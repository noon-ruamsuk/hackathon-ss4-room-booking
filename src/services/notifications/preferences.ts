// Per-type push preferences of the signed-in account (§2.9.5, gap c). They only filter Web Push in the drain;
// the bell keeps every notification. A type the account never receives (owner-only for STAFF) is reported as
// off and cannot be switched on.
import type { PushPreferencesView } from '../../contracts/api-types.ts';
import { DomainException } from '../../domain/errors.ts';
import { NOTIFICATION_TYPES, NOTIFICATION_TYPE_SPECS, type NotificationType } from '../../domain/notifications.ts';
import type { InstantMs } from '../../domain/types.ts';
import { listPushPreferences, upsertPushPreference } from '../../data/repos/push-preferences.ts';
import type { Viewer } from '../../data/repos/notifications.ts';

function receives(viewer: Viewer, type: NotificationType): boolean {
  return NOTIFICATION_TYPE_SPECS[type].audience !== 'OWNER_ONLY' || viewer.role === 'OWNER';
}

export function getPushPreferences(sql: SqlStorage, viewer: Viewer): PushPreferencesView {
  const stored = new Map(listPushPreferences(sql, viewer.staffId).map((r) => [r.type, r.enabled] as const));
  const preferences = {} as Record<NotificationType, boolean>;
  const available = {} as Record<NotificationType, boolean>;
  for (const t of NOTIFICATION_TYPES) {
    available[t] = receives(viewer, t);
    preferences[t] = available[t] && (stored.get(t) ?? true);
  }
  return { preferences, available };
}

/** PUT body `{ type, enabled }`. Unknown type -> INVALID_FIELD; a type the account never receives -> FORBIDDEN. */
export function setPushPreference(sql: SqlStorage, viewer: Viewer, body: unknown, now: InstantMs): PushPreferencesView {
  const b = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const type = b['type'];
  const enabled = b['enabled'];
  const fieldErrors: Record<string, 'REQUIRED_FIELD' | 'INVALID_FIELD'> = {};
  if (type === undefined || type === null || type === '') fieldErrors['type'] = 'REQUIRED_FIELD';
  else if (typeof type !== 'string' || !(NOTIFICATION_TYPES as readonly string[]).includes(type)) fieldErrors['type'] = 'INVALID_FIELD';
  if (enabled === undefined || enabled === null) fieldErrors['enabled'] = 'REQUIRED_FIELD';
  else if (typeof enabled !== 'boolean') fieldErrors['enabled'] = 'INVALID_FIELD';
  const codes = Object.values(fieldErrors);
  if (codes.length > 0) throw new DomainException({ code: codes.includes('REQUIRED_FIELD') ? 'REQUIRED_FIELD' : 'INVALID_FIELD', fieldErrors });
  const t = type as NotificationType;
  if (!receives(viewer, t)) throw new DomainException({ code: 'FORBIDDEN' });
  upsertPushPreference(sql, viewer.staffId, t, enabled as boolean, now);
  return getPushPreferences(sql, viewer);
}
