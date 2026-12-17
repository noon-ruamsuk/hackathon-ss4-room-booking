// Activity log feature entry: the "ประวัติรายการ" page (all booking actions, filters, owner CSV export).
// Plugs into the staff shell through STAFF_FEATURES; gated by session `features.activityLog`.
// Removing it = delete this folder, its line in ../index.ts, its route line in src/api/app.ts and the
// activity files in src/{domain,data/repos,services,api/routes} (no data to migrate: it reads booking_events).
import { lazy } from 'react';
import type { StaffFeature } from '../registry.ts';

export const activityFeature: StaffFeature = {
  id: 'activity',
  enabled: (f) => f.activityLog,
  routes: [
    { pattern: '/staff/activity', title: 'ประวัติรายการ', component: lazy(() => import('./ActivityPage.tsx')) },
  ],
  navLinks: [{ to: '/staff/activity', label: 'ประวัติรายการ', icon: 'clock' }],
};
