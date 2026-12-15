// Domain types (docs/domain-contract.md §2.3). No I/O, no UI.
import type { ReasonCode } from './reason-codes.ts';

export type LocalDate = string; // 'YYYY-MM-DD' in Asia/Bangkok
export type LocalTime = string; // 'HH:MM'
export type InstantMs = number; // epoch ms UTC (domain-internal)
export type IsoInstant = string; // 'YYYY-MM-DDTHH:MM:SSZ' (DB/API)

export const LIFECYCLES = ['ACTIVE', 'CANCELLED', 'RELEASED_NO_SHOW'] as const;
export const APPROVALS = ['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export const CONFIRMATIONS = ['UNCONFIRMED', 'CONFIRMED'] as const;
export const ARRIVALS = ['NOT_ARRIVED', 'CHECKED_IN'] as const; // H4
export const SOURCES = ['WEB', 'STAFF_LINE', 'STAFF_PHONE', 'STAFF_WALK_IN'] as const;
export const STAFF_SOURCES = ['STAFF_LINE', 'STAFF_PHONE', 'STAFF_WALK_IN'] as const;
export const CANCEL_REASONS = [
  'CUSTOMER_CHANGED_PLAN', 'CUSTOMER_BUSY', 'BOOKED_BY_MISTAKE', 'SHOP_REJECTED', 'SHOP_CLOSED', 'OTHER',
] as const; // H6 + H20
/** Cancel reasons a person may pick. SHOP_REJECTED is only written by recordApproval(REJECTED). */
export const STAFF_CANCEL_REASONS = [
  'CUSTOMER_CHANGED_PLAN', 'CUSTOMER_BUSY', 'BOOKED_BY_MISTAKE', 'SHOP_CLOSED', 'OTHER',
] as const satisfies readonly (typeof CANCEL_REASONS)[number][];
export const RELEASE_REASONS = ['UNREACHABLE', 'CUSTOMER_SAID_NO_SHOW', 'OTHER'] as const; // H6
export const APPROVAL_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export const STAFF_ROLES = ['OWNER', 'STAFF'] as const;
export const EVENT_ACTIONS = [
  'CREATED', 'APPROVED', 'REJECTED', 'CONFIRMED', 'CHECKED_IN', 'RESCHEDULED', 'CANCELLED', 'RELEASED_NO_SHOW',
] as const;

export type Lifecycle = (typeof LIFECYCLES)[number];
export type Approval = (typeof APPROVALS)[number];
export type Confirmation = (typeof CONFIRMATIONS)[number];
export type Arrival = (typeof ARRIVALS)[number];
export type BookingSource = (typeof SOURCES)[number];
export type StaffBookingSource = (typeof STAFF_SOURCES)[number];
export type CancelReason = (typeof CANCEL_REASONS)[number];
export type StaffCancelReason = (typeof STAFF_CANCEL_REASONS)[number];
export type ReleaseReason = (typeof RELEASE_REASONS)[number];
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];
export type StaffRole = (typeof STAFF_ROLES)[number];
export type EventAction = (typeof EVENT_ACTIONS)[number];
export type Channel = 'WEB' | 'STAFF';
export type SlotKind = 'USE' | 'CLEANING';
export type NoticeClass = 'NORMAL' | 'SHORT_NOTICE';
export type Actor = { kind: 'CUSTOMER_WEB' } | { kind: 'STAFF'; staffId: string; role: StaffRole };

export interface BookingStatus {
  lifecycle: Lifecycle;
  approval: Approval;
  confirmation: Confirmation;
  arrival: Arrival;
}
export interface Room {
  roomId: string;
  displayName: string;
  capacity: number | null;
  sortOrder: number;
}
export interface Booking {
  bookingId: number;
  publicRef: string;
  roomId: string;
  startsAt: InstantMs;
  endsAt: InstantMs;
  localDate: LocalDate;
  customerName: string;
  phone: string;
  lineContact: string | null;
  notes: string | null;
  partySize: number;
  source: BookingSource;
  status: BookingStatus;
  version: number;
  createdAt: InstantMs;
  updatedAt: InstantMs;
  createdBy: string | null;
}
export interface PlannedSlot {
  slotStart: InstantMs;
  kind: SlotKind;
}
export interface SlotClaim extends PlannedSlot {
  roomId: string;
  bookingId: number;
}

/** Raw booking form input. There is no customer-type field (BR11). */
export interface BookingDraft {
  roomId: string;
  date: string;
  start: string;
  end: string;
  customerName: string;
  phone: string;
  partySize: number | string;
  lineContact?: string;
  notes?: string;
}
/** Room + time part of a draft (used by reschedule). */
export interface SlotRequest {
  roomId: string;
  date: string;
  start: string;
  end: string;
}
export interface ValidatedBooking {
  roomId: string;
  localDate: LocalDate;
  startsAt: InstantMs;
  endsAt: InstantMs;
  customerName: string;
  phone: string;
  partySize: number;
  lineContact: string | null;
  notes: string | null;
  slots: PlannedSlot[];
  approval: 'NOT_REQUIRED' | 'PENDING';
  capacityWarning: boolean;
}

// One schedule shape for public and staff (staff gets bookingId on cells).
export type CellState = 'FREE' | 'BOOKED' | 'PENDING_APPROVAL' | 'CLEANING'; // public has no PENDING_APPROVAL
export type ScheduleAudience = 'PUBLIC' | 'STAFF';
export type ClosedBy = 'SUNDAY' | 'SPECIAL' | null;
export interface ScheduleCell {
  start: LocalTime;
  state: CellState;
  bookingId?: number; // staff only (USE and CLEANING cells)
}
export interface ScheduleRoom {
  roomId: string;
  displayName: string;
  capacity: number | null;
  cells: ScheduleCell[]; // 25 cells 08:00–20:00
}
export interface ScheduleSnapshot {
  date: LocalDate;
  closedBy: ClosedBy;
  rooms: ScheduleRoom[];
}

/** Predicate for special closed dates (Sunday is handled by openDaysOfWeek). */
export type IsClosedDate = (date: LocalDate) => boolean;

/** One staff action and whether the current actor may do it now (§2.6 allowedActions). */
export interface AllowedAction {
  allowed: boolean;
  reason: ReasonCode | null;
}
export interface AllowedActions {
  cancel: AllowedAction;
  reschedule: AllowedAction;
  confirm: AllowedAction;
  checkIn: AllowedAction;
  release: AllowedAction;
  approve: AllowedAction;
}
