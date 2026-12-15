// Public projections (NFR06, AC-02): everything that leaves /api/public/* is built here from an allowlist.
import type { PublicBookingView, ScheduleSnapshot, StaffBookingView } from '../contracts/api-types.ts';

/** First character of each word + '***' (fixed length, so the mask does not leak name length). */
export function maskName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${Array.from(w)[0] ?? ''}***`)
    .join(' ');
}

export function toPublicBookingView(b: StaffBookingView): PublicBookingView {
  return {
    publicRef: b.publicRef,
    roomId: b.roomId,
    roomName: b.roomName,
    date: b.date,
    start: b.start,
    end: b.end,
    partySize: b.partySize,
    customerNameMasked: maskName(b.customerName),
    status: { lifecycle: b.status.lifecycle, approval: b.status.approval, confirmation: b.status.confirmation, arrival: b.status.arrival },
  };
}

/** Defence in depth: strip bookingId and fold PENDING_APPROVAL into BOOKED even if the store already did. */
export function toPublicSchedule(s: ScheduleSnapshot): ScheduleSnapshot {
  return {
    date: s.date,
    closedBy: s.closedBy,
    rooms: s.rooms.map((r) => ({
      roomId: r.roomId,
      displayName: r.displayName,
      capacity: r.capacity,
      cells: r.cells.map((cell) => ({ start: cell.start, state: cell.state === 'PENDING_APPROVAL' ? 'BOOKED' : cell.state })),
    })),
  };
}
