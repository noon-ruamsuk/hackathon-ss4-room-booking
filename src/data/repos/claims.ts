// room_slot_claims: one row per 30-minute slot a booking holds (USE + CLEANING).
import { toInstant, toIso, fromIso } from '../../domain/time.ts';
import type { InstantMs, LocalDate, PlannedSlot, SlotClaim, SlotKind } from '../../domain/types.ts';
import { BOOKING_RULES } from '../../domain/config.ts';

type ClaimRow = { room_id: string; slot_start_utc: string; booking_id: number; slot_kind: string };

function toClaim(r: ClaimRow): SlotClaim {
  return { roomId: r.room_id, slotStart: fromIso(r.slot_start_utc), bookingId: r.booking_id, kind: r.slot_kind as SlotKind };
}

/** Claims in one room whose slot starts in [from, to]. */
export function claimsInRoom(sql: SqlStorage, roomId: string, from: InstantMs, to: InstantMs): SlotClaim[] {
  return sql.exec<ClaimRow>(
    'SELECT * FROM room_slot_claims WHERE room_id = ? AND slot_start_utc >= ? AND slot_start_utc <= ? ORDER BY slot_start_utc',
    roomId, toIso(from), toIso(to),
  ).toArray().map(toClaim);
}

/** Claims of every room that fall on one local date (open time to close time + cleaning). */
export function claimsOnDate(sql: SqlStorage, date: LocalDate): SlotClaim[] {
  const from = toInstant(date, BOOKING_RULES.openTime);
  const to = toInstant(date, BOOKING_RULES.closeTime) + BOOKING_RULES.cleaningMinutes * 60_000;
  return sql.exec<ClaimRow>(
    'SELECT * FROM room_slot_claims WHERE slot_start_utc >= ? AND slot_start_utc < ? ORDER BY room_id, slot_start_utc',
    toIso(from), toIso(to),
  ).toArray().map(toClaim);
}

export function claimsByBooking(sql: SqlStorage, bookingId: number): SlotClaim[] {
  return sql.exec<ClaimRow>('SELECT * FROM room_slot_claims WHERE booking_id = ? ORDER BY room_id, slot_start_utc', bookingId)
    .toArray().map(toClaim);
}

export function insertClaims(sql: SqlStorage, roomId: string, bookingId: number, slots: readonly PlannedSlot[]): void {
  for (const s of slots) {
    sql.exec('INSERT INTO room_slot_claims (room_id, slot_start_utc, booking_id, slot_kind) VALUES (?, ?, ?, ?)',
      roomId, toIso(s.slotStart), bookingId, s.kind);
  }
}

/** Deletes only claims that still belong to this booking (BR14: frees just its own slots). */
export function deleteClaims(sql: SqlStorage, bookingId: number, claims: readonly SlotClaim[]): void {
  for (const c of claims) {
    sql.exec('DELETE FROM room_slot_claims WHERE room_id = ? AND slot_start_utc = ? AND booking_id = ?', c.roomId, toIso(c.slotStart), bookingId);
  }
}

export function deleteClaimsByBooking(sql: SqlStorage, bookingId: number): void {
  sql.exec('DELETE FROM room_slot_claims WHERE booking_id = ?', bookingId);
}

export function retypeClaims(sql: SqlStorage, bookingId: number, claims: readonly SlotClaim[]): void {
  for (const c of claims) {
    sql.exec('UPDATE room_slot_claims SET slot_kind = ? WHERE room_id = ? AND slot_start_utc = ? AND booking_id = ?',
      c.kind, c.roomId, toIso(c.slotStart), bookingId);
  }
}
