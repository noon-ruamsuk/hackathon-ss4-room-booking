import { describe, expect, it } from 'vitest';
import { blockRange, diffClaims, expandSlots, findConflicts, rangesOverlap } from '../../src/domain/slots.ts';
import { localTimeOf } from '../../src/domain/time.ts';
import type { SlotClaim } from '../../src/domain/types.ts';
import { at, TODAY } from './helpers.ts';

const label = (s: { slotStart: number; kind: string }) => `${localTimeOf(s.slotStart)} ${s.kind}`;

describe('expandSlots / blockRange (BR05, BR06)', () => {
  it('10:00–12:00 gives 4 USE + 1 CLEANING slot', () => {
    expect(expandSlots(at(TODAY, '10:00'), at(TODAY, '12:00')).map(label)).toEqual([
      '10:00 USE', '10:30 USE', '11:00 USE', '11:30 USE', '12:00 CLEANING',
    ]);
  });

  it('19:00–20:00 claims cleaning at 20:00 (H1)', () => {
    expect(expandSlots(at(TODAY, '19:00'), at(TODAY, '20:00')).map(label)).toEqual(['19:00 USE', '19:30 USE', '20:00 CLEANING']);
  });

  it('blockRange is [start, end + 30m)', () => {
    expect(blockRange(at(TODAY, '13:00'), at(TODAY, '14:00'))).toEqual({ start: at(TODAY, '13:00'), end: at(TODAY, '14:30') });
  });
});

describe('findConflicts (BR07) agrees with the range-overlap oracle', () => {
  const existing = { start: '13:00', end: '14:00', id: 1 };
  const claims: SlotClaim[] = expandSlots(at(TODAY, existing.start), at(TODAY, existing.end)).map((s) => ({ ...s, roomId: 'A', bookingId: 1 }));

  const times: string[] = [];
  for (let m = 8 * 60; m <= 20 * 60; m += 30) times.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);

  it('for every start/end pair on the day', () => {
    let checked = 0;
    for (const s of times) {
      for (const e of times) {
        if (e <= s) continue;
        const planned = expandSlots(at(TODAY, s), at(TODAY, e));
        const got = findConflicts(planned, claims, null).length > 0;
        const oracle = rangesOverlap(blockRange(at(TODAY, s), at(TODAY, e)), blockRange(at(TODAY, existing.start), at(TODAY, existing.end)));
        expect(got, `${s}-${e}`).toBe(oracle);
        checked++;
      }
    }
    expect(checked).toBe(300);
  });

  it('ignores the booking itself (reschedule)', () => {
    expect(findConflicts(expandSlots(at(TODAY, '13:30'), at(TODAY, '14:30')), claims, 1)).toEqual([]);
  });

  it('a new booking may not start in the previous booking cleaning slot (V-CF5)', () => {
    expect(findConflicts(expandSlots(at(TODAY, '14:00'), at(TODAY, '15:00')), claims, null).map(label)).toEqual(['14:00 CLEANING']);
    expect(findConflicts(expandSlots(at(TODAY, '14:30'), at(TODAY, '15:30')), claims, null)).toEqual([]);
    // 12:00–13:00 needs 13:00 for its own cleaning
    expect(findConflicts(expandSlots(at(TODAY, '12:00'), at(TODAY, '13:00')), claims, null).map(label)).toEqual(['13:00 USE']);
  });
});

describe('diffClaims (AT15)', () => {
  const current: SlotClaim[] = expandSlots(at(TODAY, '10:00'), at(TODAY, '11:00')).map((s) => ({ ...s, roomId: 'A', bookingId: 7 }));

  it('same room: keep / retype / release / add from the intersection', () => {
    const d = diffClaims(current, 'A', expandSlots(at(TODAY, '10:30'), at(TODAY, '11:30')));
    expect(d.keep.map(label)).toEqual(['10:30 USE']);
    expect(d.retype.map(label)).toEqual(['11:00 USE']); // was CLEANING
    expect(d.release.map(label)).toEqual(['10:00 USE']);
    expect(d.add.map(label)).toEqual(['11:30 CLEANING']);
    expect(d.add[0]).toMatchObject({ roomId: 'A', bookingId: 7 });
  });

  it('different room: release all, add all', () => {
    const d = diffClaims(current, 'B', expandSlots(at(TODAY, '10:00'), at(TODAY, '11:00')));
    expect(d.keep).toEqual([]);
    expect(d.retype).toEqual([]);
    expect(d.release).toHaveLength(3);
    expect(d.add.map((c) => c.roomId)).toEqual(['B', 'B', 'B']);
  });

  it('no change gives only keep', () => {
    const d = diffClaims(current, 'A', expandSlots(at(TODAY, '10:00'), at(TODAY, '11:00')));
    expect(d.keep).toHaveLength(3);
    expect([...d.retype, ...d.release, ...d.add]).toEqual([]);
  });

  it('needs a bookingId when there are no current claims', () => {
    expect(() => diffClaims([], 'A', [])).toThrow();
    expect(diffClaims([], 'A', expandSlots(at(TODAY, '10:00'), at(TODAY, '11:00')), 9).add).toHaveLength(3);
  });
});
