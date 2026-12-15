// Notifications feature entry (§2.9.8). The store calls registerNotifications() once when
// FEATURE_NOTIFICATIONS = 1. Removing the feature = this folder + that one call + api routes + a drop migration.
import { deleteSubscriptionsOfStaff } from '../../data/repos/push-subscriptions.ts';
import type { CoreExtensions } from '../deps.ts';
import type { EventBus } from '../events.ts';
import { createNotificationHook } from './on-domain-event.ts';
import { unreadFor } from './read.ts';

export function registerNotifications(bus: EventBus, extensions: CoreExtensions, pushEnabled: () => boolean): void {
  bus.register(createNotificationHook(pushEnabled));
  extensions.unreadCount = unreadFor;
  extensions.onAccountDeactivated = deleteSubscriptionsOfStaff;
}

export { drainPush, sendTestPush, type DrainState, type DeliverDeps } from './deliver.ts';
export { runSweep } from './sweep.ts';
export { listNotifications, markRead, unreadWithLatest } from './read.ts';
export { createSubscription, deleteSubscription, deleteSubscriptionOfViewer, listDevices } from './subscriptions.ts';
export { getPushPreferences, setPushPreference } from './preferences.ts';
export type { PushGateway, PushMessage, PushSendResult, PushTarget } from './ports.ts';
