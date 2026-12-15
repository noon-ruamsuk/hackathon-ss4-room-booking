// Clock port (docs/domain-contract.md §2.8). Services never call Date.now() directly.
import { fromIso } from '../domain/time.ts';
import type { InstantMs, IsoInstant } from '../domain/types.ts';

export interface Clock {
  now(): InstantMs;
}

export const systemClock: Clock = { now: () => Date.now() };

export interface FixedClock extends Clock {
  set(at: InstantMs | IsoInstant): void;
  advance(ms: number): void;
}

export function createFixedClock(at: InstantMs | IsoInstant): FixedClock {
  let current = typeof at === 'string' ? fromIso(at) : at;
  return {
    now: () => current,
    set: (next) => {
      current = typeof next === 'string' ? fromIso(next) : next;
    },
    advance: (ms) => {
      current += ms;
    },
  };
}
