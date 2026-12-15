// Per-type push preferences (gap c): GET/PUT /api/staff/notifications/preferences, stored per staff account.
// They decide which notification types may pop up on the account's devices; the bell always shows everything.
import type { NotificationType } from '../../domain/index.ts';
import { notificationsApi } from './endpoints.ts';

export type PushPrefs = Partial<Record<NotificationType, boolean>>;
export type PushPrefsResult =
  | { available: true; prefs: PushPrefs; receivable: PushPrefs }
  | { available: false; reason: string };

const UNAVAILABLE = 'โหลดการตั้งค่าไม่สำเร็จ กรุณาโหลดหน้าใหม่';

export const pushPrefsApi = {
  async get(): Promise<PushPrefsResult> {
    const r = await notificationsApi.preferences();
    if (!r.ok) return { available: false, reason: UNAVAILABLE };
    return { available: true, prefs: r.data.preferences, receivable: r.data.available };
  },
  /** Resolves true when saved. */
  async set(type: NotificationType, on: boolean): Promise<boolean> {
    const r = await notificationsApi.setPreference({ type, enabled: on });
    return r.ok;
  },
};
