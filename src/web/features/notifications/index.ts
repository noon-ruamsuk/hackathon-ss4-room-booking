// Notifications feature entry (bell, panel, push opt-in, settings page, service worker client).
// PLACEHOLDER: filled in by the notifications work stream.
import type { StaffFeature } from '../registry.ts';

export const notificationsFeature: StaffFeature = {
  id: 'notifications',
  enabled: (f) => f.notifications,
};
