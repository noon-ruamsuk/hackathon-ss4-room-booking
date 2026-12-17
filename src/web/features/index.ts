// The one list of staff features. One line per feature.
import type { StaffFeature } from './registry.ts';
import { activityFeature } from './activity/index.ts';
import { notificationsFeature } from './notifications/index.ts';

export const STAFF_FEATURES: readonly StaffFeature[] = [activityFeature, notificationsFeature];
