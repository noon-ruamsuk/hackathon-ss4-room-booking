// LOCAL ADAPTER (contract gap): per-type "pop up on this device" switches on /staff/settings/notifications.
// contracts/api-types.ts has no endpoint for push preferences, so in real mode this reports `available: false`
// and the switches are shown aria-disabled with a reason. In the dev mock it keeps values in localStorage so
// the UI can be exercised. Replace the real-mode branch when the API adds e.g. GET/PUT /api/staff/push/preferences.
import type { NotificationType } from '../../domain/index.ts';
import { isMockMode } from './http.ts';

export type PushPrefs = Partial<Record<NotificationType, boolean>>;
export type PushPrefsResult = { available: true; prefs: PushPrefs } | { available: false; reason: string };

const MOCK_KEY = 'ss4.mockPushPrefs';
const UNAVAILABLE = 'ยังเลือกทีละเรื่องไม่ได้ในรุ่นนี้ · ตอนนี้ทุกเรื่องเด้งบนเครื่อง';

function mockRead(): PushPrefs {
  try {
    return JSON.parse(window.localStorage.getItem(MOCK_KEY) ?? '{}') as PushPrefs;
  } catch {
    return {};
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const pushPrefsApi = {
  async get(): Promise<PushPrefsResult> {
    if (!isMockMode()) return { available: false, reason: UNAVAILABLE };
    await sleep(200);
    return { available: true, prefs: mockRead() };
  },
  /** Resolves true when saved. */
  async set(type: NotificationType, on: boolean): Promise<boolean> {
    if (!isMockMode()) return false;
    await sleep(400);
    if (window.sessionStorage.getItem('ss4.mockFault') === 'server') return false;
    window.localStorage.setItem(MOCK_KEY, JSON.stringify({ ...mockRead(), [type]: on }));
    return true;
  },
};
