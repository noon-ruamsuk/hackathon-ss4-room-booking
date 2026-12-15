// What every use case receives. The store (composition root) builds one per Durable Object instance.
import type { Clock } from './clock.ts';
import type { EventBus } from './events.ts';
import type { Faults } from './faults.ts';
import type { Logger } from './log.ts';
import type { StaffRole } from '../domain/types.ts';

export interface Viewer {
  staffId: string;
  role: StaffRole;
}

/** Extension points the core offers to features (the core never imports a feature). */
export interface CoreExtensions {
  /** Unread notification count for the staff schedule counts (§2.9.5). Absent = feature off. */
  unreadCount?: (sql: SqlStorage, viewer: Viewer) => { unreadCount: number; unreadCapped: boolean };
  /** Called when an account is deactivated, e.g. to drop its push subscriptions. */
  onAccountDeactivated?: (sql: SqlStorage, staffId: string) => void;
}

export interface ServiceDeps {
  storage: DurableObjectStorage;
  clock: Clock;
  faults: Faults;
  events: EventBus;
  log: Logger;
  random: (n: number) => Uint8Array;
  extensions: CoreExtensions;
}

export const cryptoRandom = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));
