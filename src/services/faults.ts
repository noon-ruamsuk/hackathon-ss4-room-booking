// Fault injection for tests (AT21, IT04): an armed point throws inside the transaction so it rolls back.
export const FAULT_POINTS = ['afterClaimsWritten', 'beforeCommit'] as const;
export type FaultPoint = (typeof FAULT_POINTS)[number];

export class InjectedFault extends Error {
  constructor(point: FaultPoint) {
    super(`injected fault at ${point}`);
    this.name = 'InjectedFault';
  }
}

export interface Faults {
  arm(point: FaultPoint | null): void;
  hit(point: FaultPoint): void;
  armed(): FaultPoint | null;
}

export function createFaults(): Faults {
  let armed: FaultPoint | null = null;
  return {
    arm: (p) => {
      armed = p;
    },
    hit: (p) => {
      if (armed === p) throw new InjectedFault(p);
    },
    armed: () => armed,
  };
}

/** Production: hit() never throws. */
export const noFaults: Faults = { arm: () => {}, hit: () => {}, armed: () => null };

export function isFaultPoint(v: unknown): v is FaultPoint {
  return typeof v === 'string' && (FAULT_POINTS as readonly string[]).includes(v);
}
