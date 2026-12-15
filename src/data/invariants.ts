// Data invariants (docs/domain-contract.md §2.5). Checked after seeding and in integration afterEach.
import { expandSlots } from '../domain/slots.ts';
import { toIso } from '../domain/time.ts';
import { claimsByBooking } from './repos/claims.ts';
import { toBooking, type BookingRow } from './repos/bookings.ts';

/** Returns a list of violations (empty = all good). */
export function checkInvariants(sql: SqlStorage): string[] {
  const problems: string[] = [];
  for (const row of sql.exec<BookingRow>('SELECT * FROM bookings')) {
    const b = toBooking(row);
    const claims = claimsByBooking(sql, b.bookingId);
    if (b.status.lifecycle === 'ACTIVE') {
      const want = expandSlots(b.startsAt, b.endsAt).map((s) => `${b.roomId}@${toIso(s.slotStart)}:${s.kind}`).sort();
      const have = claims.map((c) => `${c.roomId}@${toIso(c.slotStart)}:${c.kind}`).sort();
      if (want.join('|') !== have.join('|')) problems.push(`booking ${b.bookingId}: claims ${have.join(',')} != expected ${want.join(',')}`);
    } else if (claims.length > 0) {
      problems.push(`booking ${b.bookingId}: ${b.status.lifecycle} but holds ${claims.length} claim(s)`);
    }
    for (const c of claims) if (c.roomId !== b.roomId) problems.push(`booking ${b.bookingId}: claim in room ${c.roomId} != ${b.roomId}`);
  }
  const orphans = sql.exec<{ n: number }>(
    'SELECT COUNT(*) AS n FROM room_slot_claims c LEFT JOIN bookings b ON b.booking_id = c.booking_id WHERE b.booking_id IS NULL',
  ).one().n;
  if (orphans > 0) problems.push(`${orphans} orphan claim(s)`);
  return problems;
}
