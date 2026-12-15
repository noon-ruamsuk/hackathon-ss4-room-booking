// Notifications feature entry (bell, panel, push opt-in, settings page, service worker client).
// Plugs into the staff shell through STAFF_FEATURES; gated by session `features.notifications`.
// Removing it = delete this folder, src/web/sw, src/ui/notif-kit.css, src/web/api-client/push-prefs.ts
// and its line in ../index.ts.
import { lazy } from 'react';
import type { StaffFeature } from '../registry.ts';
import { BellButton } from './Bell.tsx';
import { NewBookingsBar } from './NewBookingsBar.tsx';
import { NotificationsProvider } from './state.tsx';

export const notificationsFeature: StaffFeature = {
  id: 'notifications',
  enabled: (f) => f.notifications,
  Provider: NotificationsProvider,
  HeaderItem: BellButton,
  PageOverlay: NewBookingsBar,
  routes: [
    { pattern: '/staff/settings/notifications', title: 'การแจ้งเตือน', component: lazy(() => import('./SettingsPage.tsx')) },
  ],
};
