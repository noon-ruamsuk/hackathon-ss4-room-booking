// Minimal ServiceWorkerGlobalScope types for sw.ts. tsconfig.web.json uses the DOM lib (not "WebWorker"),
// so the few service-worker-only shapes used here are declared locally instead of changing tsconfig.

export interface SwExtendableEvent extends Event {
  waitUntil(p: Promise<unknown>): void;
}
export interface SwPushEvent extends SwExtendableEvent {
  readonly data: { json(): unknown; text(): string } | null;
}
export interface SwNotificationEvent extends SwExtendableEvent {
  readonly notification: Notification;
}
export interface SwSubscriptionChangeEvent extends SwExtendableEvent {
  readonly oldSubscription: PushSubscription | null;
  readonly newSubscription: PushSubscription | null;
}
export interface SwClient {
  readonly url: string;
  postMessage(message: unknown): void;
  focus(): Promise<SwClient>;
  navigate?(url: string): Promise<SwClient | null>;
}
export interface SwClients {
  matchAll(opts: { type: 'window'; includeUncontrolled: boolean }): Promise<SwClient[]>;
  openWindow(url: string): Promise<SwClient | null>;
  claim(): Promise<void>;
}
interface SwEventMap {
  install: SwExtendableEvent;
  activate: SwExtendableEvent;
  push: SwPushEvent;
  notificationclick: SwNotificationEvent;
  pushsubscriptionchange: SwSubscriptionChangeEvent;
}
export interface SwGlobal {
  readonly registration: ServiceWorkerRegistration;
  readonly clients: SwClients;
  readonly location: Location;
  skipWaiting(): Promise<void>;
  addEventListener<K extends keyof SwEventMap>(type: K, listener: (e: SwEventMap[K]) => void): void;
}
