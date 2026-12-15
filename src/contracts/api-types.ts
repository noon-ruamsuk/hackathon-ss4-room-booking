// HTTP contract between the Worker API and the web client (docs/domain-contract.md §2.6, §2.9.5).
// Type-only file: no runtime values (enforced by `bun run lint:layers`). Changing a shape here needs
// agreement between software and web.
//
// Conventions
// - Every JSON response, including errors, has `serverNow` (ISO UTC, 'YYYY-MM-DDTHH:MM:SSZ') at the top.
//   The UI uses it for every time rule (getStartOptions, allowedActions); never the browser clock.
// - Times sent TO the API are local Asia/Bangkok: `date` 'YYYY-MM-DD', `start`/`end` 'HH:MM'.
//   Times sent FROM the API carry both: UTC instants (`startsAt`, IsoInstant) and local `date`/`start`/`end`.
// - Mutating routes need `Content-Type: application/json` (else 415). `/api/staff/*` responses are no-store.
// - Create routes require an `Idempotency-Key` header (UUID). After a timeout the client sets
//   OUTCOME_UNKNOWN and may resend with the SAME key up to 2 times; the server replays the first result
//   with `replayed: true`. A key reused with a different body -> 409 IDEMPOTENCY_KEY_REUSED.
//
// HTTP status per error code (§2.2):
//   400 REQUIRED_FIELD, INVALID_PHONE, INVALID_PARTY_SIZE, INVALID_FIELD
//   422 CLOSED_SUNDAY, CLOSED_DATE, OUTSIDE_HOURS, DURATION_TOO_SHORT, DURATION_TOO_LONG, INVALID_SLOT_MINUTE,
//       BEYOND_BOOKING_WINDOW, LEAD_TIME_TOO_SHORT, PAST_TIME, ALREADY_STARTED, RELEASE_TOO_EARLY,
//       OUTSIDE_CHECK_IN_WINDOW, NO_CHANGE
//   409 SLOT_CONFLICT, STALE_VERSION, INVALID_STATE, IDEMPOTENCY_KEY_REUSED
//   401 UNAUTHENTICATED · 403 FORBIDDEN · 404 NOT_FOUND · 429 RATE_LIMITED
//   503 SERVER_ERROR with details.retryable = true (Durable Object unreachable; retry with the same key) · 500 SERVER_ERROR otherwise
//   OUTCOME_UNKNOWN is client-only and never sent by the server.

import type {
  AllowedActions, Approval, Arrival, BookingSource, CancelReason, Confirmation, EventAction, IsoInstant, Lifecycle,
  LocalDate, LocalTime, NoticeClass, ReleaseReason, ScheduleSnapshot, StaffBookingSource, StaffCancelReason, StaffRole,
} from '../domain/types.ts';
import type { ReasonCode } from '../domain/reason-codes.ts';
import type { FieldErrors } from '../domain/errors.ts';
import type { NotificationPayload, NotificationType, PushOutcome } from '../domain/notifications.ts';

export type { ScheduleSnapshot, ScheduleCell, ScheduleRoom, CellState, AllowedActions, AllowedAction } from '../domain/types.ts';
export type { ReasonCode } from '../domain/reason-codes.ts';

// ---------------------------------------------------------------------------------------------
// Envelope
// ---------------------------------------------------------------------------------------------

export interface WithServerNow {
  serverNow: IsoInstant;
}

/**
 * Error body for every non-2xx JSON response.
 * - `fieldErrors` is present when `code` is a field reason (REQUIRED_FIELD/INVALID_PHONE/INVALID_PARTY_SIZE/INVALID_FIELD);
 *   it lists EVERY failing field, and `code` is the reason of the first field in form order.
 * - `details` by code (all optional):
 *   SLOT_CONFLICT          { conflictingSlots: LocalTime[] }        (public: only this key)
 *   BEYOND_BOOKING_WINDOW  { maxDays: number, channel: 'WEB' | 'STAFF' }
 *   RELEASE_TOO_EARLY      { eligibleAt: IsoInstant }
 *   OUTSIDE_CHECK_IN_WINDOW{ opensAt: IsoInstant, closesAt: IsoInstant }
 *   INVALID_STATE          { reason: 'APPROVAL_PENDING' } when the booking is waiting for owner approval
 *   STALE_VERSION          { current: StaffBookingView }            (reload, then retry)
 *   INVALID_FIELD          { unknownFields: string[] } for keys the route does not accept (BR11),
 *                          { reason: 'TAKEN' } for a duplicate username
 *   RATE_LIMITED           { retryAfterSeconds: number }
 *   SERVER_ERROR           { retryable: boolean }
 */
export interface ApiError {
  code: ReasonCode;
  fieldErrors?: FieldErrors;
  details?: Record<string, unknown>;
}
export interface ApiErrorBody extends WithServerNow {
  error: ApiError;
}

export interface ConflictDetails {
  conflictingSlots: LocalTime[];
}

/** GET /api/healthz -> 200 */
export interface HealthResponse extends WithServerNow {
  ok: true;
  version: string;
}

// ---------------------------------------------------------------------------------------------
// Public (no login). Responses are built from an allowlist (NFR06): never another customer's
// bookingId/publicRef, name, phone, LINE, notes, party size, source or 4-part status; never staff
// names, events or closed-date reasons. PENDING shows as BOOKED.
// ---------------------------------------------------------------------------------------------

export interface PublicRoom {
  roomId: string;
  displayName: string;
  capacity: number | null;
}

/** Rule numbers the UI needs to explain limits (from BOOKING_RULES). */
export interface PublicRules {
  timeZone: string;
  openDaysOfWeek: number[];
  openTime: LocalTime;
  closeTime: LocalTime;
  slotMinutes: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  cleaningMinutes: number;
  webMaxAdvanceDays: number;
  webMinLeadMinutes: number;
  maxPartySize: number;
  nameMaxLength: number;
  notesMaxLength: number;
  lineMaxLength: number;
}

/** GET /api/public/meta -> 200 */
export interface MetaResponse extends WithServerNow {
  today: LocalDate;
  timeZone: string;
  rules: PublicRules;
  rooms: PublicRoom[];
  assumptionIds: string[];
  shopContact: { phone: string; line: string; isSample: boolean }; // H22: show a "ตัวอย่าง" badge when isSample
  payment: { onSite: true; deposit: false }; // BR19, D5
}

/** GET /api/public/schedule?date=YYYY-MM-DD -> 200. Cells have no bookingId; no PENDING_APPROVAL state. */
export interface PublicScheduleResponse extends WithServerNow {
  schedule: ScheduleSnapshot;
}

/**
 * POST /api/public/bookings (Idempotency-Key required) -> 201.
 * Any other key (e.g. a customer-type field) -> 400 INVALID_FIELD (BR11).
 * `partySize` may be a number or a numeric string. `phone` may contain spaces or '-'; it is stored as digits.
 */
export interface CreatePublicBookingRequest {
  roomId: string;
  date: LocalDate;
  start: LocalTime;
  end: LocalTime;
  customerName: string;
  phone: string;
  partySize: number | string;
  lineContact?: string;
  notes?: string;
}

export interface PublicBookingStatus {
  lifecycle: Lifecycle;
  approval: Approval; // web bookings are always NOT_REQUIRED
  confirmation: Confirmation;
}

/** The customer's own booking. customerNameMasked keeps the first character of each word, e.g. "ส*** ใ***". */
export interface PublicBookingView {
  publicRef: string;
  roomId: string;
  roomName: string;
  date: LocalDate;
  start: LocalTime;
  end: LocalTime;
  partySize: number;
  customerNameMasked: string;
  status: PublicBookingStatus;
}

export interface CreatePublicBookingResponse extends WithServerNow {
  booking: PublicBookingView;
  capacityWarning: boolean; // H10: party larger than the room; booking still succeeded
  replayed: boolean;
}

/** GET /api/public/bookings/:publicRef (optional route) -> 200 */
export interface PublicBookingResponse extends WithServerNow {
  booking: PublicBookingView;
}

/**
 * POST /api/public/bookings/lookup -> 200 (page /status, ux-flows §2.1).
 * Both values must match; a wrong ref and a wrong phone give the same 404 NOT_FOUND (no enumeration).
 * Rate limit per IP (SECURITY_RULES.publicLookup: 10 per 10 min) -> 429 RATE_LIMITED.
 * `publicRef` is case-insensitive; spaces and '-' are ignored. `phoneLast4` is exactly 4 digits.
 */
export interface BookingLookupRequest {
  publicRef: string;
  phoneLast4: string;
}
export interface BookingLookupResponse extends WithServerNow {
  booking: PublicBookingView;
}

// ---------------------------------------------------------------------------------------------
// Staff session and accounts (H9). Cookie `rb_staff_session` (HttpOnly, SameSite=Strict).
// An account with mustChangePassword = true may only call POST /api/staff/me/password and DELETE session.
// ---------------------------------------------------------------------------------------------

export interface FeatureFlags {
  notifications: boolean; // FEATURE_NOTIFICATIONS
  push: boolean; // FEATURE_PUSH and VAPID keys present
}

export interface SessionUser {
  staffId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  mustChangePassword: boolean;
}

/** POST /api/staff/session. Wrong username or password -> 401 UNAUTHENTICATED (same message); > 5 tries / 5 min -> 429. */
export interface LoginRequest {
  username: string;
  password: string;
}
/** POST /api/staff/session -> 200 (+ cookie) · GET /api/staff/session -> 200 · DELETE -> 204 */
export interface SessionResponse extends WithServerNow {
  user: SessionUser;
  features: FeatureFlags;
}

/** POST /api/staff/me/password -> 204 (new cookie). newPassword length >= 10. Wrong current -> 401. */
export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface StaffUserView {
  staffId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  isActive: boolean;
}
/** GET /api/staff/users (OWNER) -> 200 */
export interface ListUsersResponse extends WithServerNow {
  users: StaffUserView[];
}
/** POST /api/staff/users (OWNER) -> 201. Role is always STAFF. Taken username -> 400 INVALID_FIELD + fieldErrors.username + details.reason 'TAKEN'. */
export interface CreateUserRequest {
  username: string;
  displayName: string;
  temporaryPassword: string;
}
export interface UserResponse extends WithServerNow {
  user: StaffUserView;
}
/** PATCH /api/staff/users/:id (OWNER) -> 200 UserResponse. Deactivating yourself -> 409 INVALID_STATE. */
export interface UpdateUserRequest {
  displayName?: string;
  isActive?: boolean;
  temporaryPassword?: string;
}

// ---------------------------------------------------------------------------------------------
// Staff bookings
// ---------------------------------------------------------------------------------------------

export interface BookingStatusView {
  lifecycle: Lifecycle;
  approval: Approval;
  confirmation: Confirmation;
  arrival: Arrival;
}

export interface StaffRef {
  staffId: string;
  displayName: string;
}

export interface StaffBookingView {
  bookingId: number;
  publicRef: string;
  roomId: string;
  roomName: string;
  date: LocalDate;
  start: LocalTime;
  end: LocalTime;
  startsAt: IsoInstant;
  endsAt: IsoInstant;
  customerName: string;
  phone: string; // digits only
  lineContact: string | null;
  notes: string | null;
  partySize: number;
  capacityWarning: boolean;
  source: BookingSource;
  status: BookingStatusView;
  version: number; // send as expectedVersion on every mutation
  createdAt: IsoInstant;
  updatedAt: IsoInstant;
  createdBy: StaffRef | null; // null = customer web
}

export interface BookingChange {
  roomId: string;
  date: LocalDate;
  start: LocalTime;
  end: LocalTime;
  approval?: Approval;
}

export interface BookingEventView {
  eventId: number;
  action: EventAction;
  reasonCode: CancelReason | ReleaseReason | null;
  noticeClass: NoticeClass | null;
  requestedAt: IsoInstant; // H15: server time the request was received
  recordedAt: IsoInstant;
  actor: { type: 'CUSTOMER_WEB' | 'STAFF' | 'SYSTEM_SEED'; staff: StaffRef | null };
  changes: { before: BookingChange; after: BookingChange } | null; // RESCHEDULED
}

export interface ScheduleCounts {
  callQueue: number;
  approvalQueue: number;
  notificationsUnread: number; // 0 when notifications are off
  notificationsUnreadCapped: boolean; // true -> show "99+"
}

/** GET /api/staff/schedule?date= -> 200. Cells carry bookingId and PENDING_APPROVAL. */
export interface StaffScheduleResponse extends WithServerNow {
  schedule: ScheduleSnapshot;
  closed: { date: LocalDate; reason: string } | null;
  bookings: StaffBookingView[]; // ACTIVE bookings of that date
  counts: ScheduleCounts;
}

export type CallQueueEntry = StaffBookingView & { releasable: boolean };
export type ApprovalQueueEntry = StaffBookingView & { overdue: boolean; businessMinutesWaiting: number };

/** GET /api/staff/queues -> 200 */
export interface WorkQueuesResponse extends WithServerNow {
  callQueue: CallQueueEntry[];
  approvalQueue: ApprovalQueueEntry[];
}

/** GET /api/staff/bookings/:id -> 200. allowedActions is computed with serverNow by the same domain guards. */
export interface BookingDetailResponse extends WithServerNow {
  booking: StaffBookingView;
  events: BookingEventView[];
  allowedActions: AllowedActions;
}

/** POST /api/staff/bookings (Idempotency-Key required) -> 201. > 30 days ahead -> approval PENDING (H17). */
export interface CreateStaffBookingRequest extends CreatePublicBookingRequest {
  source: StaffBookingSource;
}
export interface CreateStaffBookingResponse extends WithServerNow {
  booking: StaffBookingView;
  capacityWarning: boolean;
  replayed: boolean;
}

/** Every mutation of an existing booking sends the version it last saw. Mismatch -> 409 STALE_VERSION. */
export interface VersionedRequest {
  expectedVersion: number;
}
/** POST /api/staff/bookings/:id/approval (OWNER). After start -> 422 ALREADY_STARTED (H17). */
export interface ApprovalRequest extends VersionedRequest {
  decision: 'APPROVED' | 'REJECTED';
}
/** POST …/:id/confirmation · POST …/:id/check-in -> body is just { expectedVersion }. */
export type ConfirmRequest = VersionedRequest;
export type CheckInRequest = VersionedRequest;
/** POST …/:id/reschedule. Same room and times -> 422 NO_CHANGE. */
export interface RescheduleRequest extends VersionedRequest {
  roomId: string;
  date: LocalDate;
  start: LocalTime;
  end: LocalTime;
}
/** POST …/:id/cancel. SHOP_REJECTED is not allowed here (INVALID_FIELD); SHOP_CLOSED is (H20). */
export interface CancelRequest extends VersionedRequest {
  reasonCode: StaffCancelReason;
}
/** POST …/:id/release. Before start + 30 min -> 422 RELEASE_TOO_EARLY { eligibleAt }. */
export interface ReleaseRequest extends VersionedRequest {
  reasonCode: ReleaseReason;
}
/** 200 for every booking mutation above. noticeClass is set for cancel and reschedule. */
export interface BookingMutationResponse extends WithServerNow {
  booking: StaffBookingView;
  event: BookingEventView;
  noticeClass?: NoticeClass;
  replayed: boolean;
}

// ---------------------------------------------------------------------------------------------
// Closed dates (OWNER for changes; H8, H20)
// ---------------------------------------------------------------------------------------------

export interface ClosedDateView {
  date: LocalDate;
  reason: string;
  createdBy: StaffRef;
  createdAt: IsoInstant;
}
/** GET /api/staff/closed-dates?from&to -> 200 */
export interface ListClosedDatesResponse extends WithServerNow {
  closedDates: ClosedDateView[];
}
/** GET /api/staff/closed-dates/:date/impact -> 200 (ACTIVE bookings on that date, with phone for calling) */
export interface ClosedDateImpactResponse extends WithServerNow {
  affectedBookings: StaffBookingView[];
}
/** POST /api/staff/closed-dates -> 201. Past date -> PAST_TIME · Sunday -> CLOSED_SUNDAY · already closed -> INVALID_STATE. */
export interface CreateClosedDateRequest {
  date: LocalDate;
  reason: string; // 1–100 chars
}
export interface CreateClosedDateResponse extends WithServerNow {
  closedDate: ClosedDateView;
  affectedBookings: StaffBookingView[]; // not cancelled automatically (H8)
}
/** DELETE /api/staff/closed-dates/:date -> 200. Missing -> NOT_FOUND · before today -> PAST_TIME · today is allowed. */
export interface ReopenClosedDateResponse extends WithServerNow {
  reopenedDate: LocalDate;
}

// ---------------------------------------------------------------------------------------------
// Notifications (§2.9.5). Session required; 404 when FEATURE_NOTIFICATIONS = 0.
// ---------------------------------------------------------------------------------------------

export type { NotificationType, NotificationPayload, PushOutcome } from '../domain/notifications.ts';

export interface NotificationView {
  notificationId: number;
  type: NotificationType;
  createdAt: IsoInstant;
  read: boolean;
  bookingId: number | null;
  data: Omit<NotificationPayload, 'v' | 'notificationId' | 'type' | 'bookingId'>;
  customerName: string | null; // joined at read time; never in push
  actorDisplayName: string | null; // BOOKING_CHANGED_BY_OTHER
}

export interface UnreadCount {
  unreadCount: number; // at most 99 when capped
  unreadCapped: boolean; // true -> show "99+"
}

/** GET /api/staff/notifications?cursor=<notificationId>&limit=1..50 (default 20) -> 200, newest first. */
export interface ListNotificationsResponse extends WithServerNow, UnreadCount {
  items: NotificationView[];
  nextCursor: number | null;
}
/** POST /api/staff/notifications/read -> 200. Unknown or invisible ids are skipped silently. */
export type MarkReadRequest = { ids: number[] } | { all: true; upToId: number };
export interface MarkReadResponse extends WithServerNow, UnreadCount {}
/** GET /api/staff/notifications/unread-count -> 200 */
export interface UnreadCountResponse extends WithServerNow, UnreadCount {
  latestId: number | null;
}

/** GET /api/staff/push/vapid-public-key -> 200. enabled = false when FEATURE_PUSH != 1 or no VAPID secret. */
export interface VapidKeyResponse extends WithServerNow {
  enabled: boolean;
  publicKey: string | null;
}
export interface PushDeviceView {
  subscriptionId: number;
  uaLabel: string | null;
  createdAt: IsoInstant;
  lastSuccessAt: IsoInstant | null;
  failureCount: number;
  isThisDevice: boolean; // compared with the ?endpoint= query when sent
}
/** GET /api/staff/push/subscriptions[?endpoint=] -> 200 (own devices only) */
export interface ListPushSubscriptionsResponse extends WithServerNow {
  devices: PushDeviceView[];
}
/**
 * POST /api/staff/push/subscriptions -> 201. Same shape as PushSubscription.toJSON() plus uaLabel.
 * endpoint must be https on an allowlisted push host, else 400 INVALID_FIELD (fieldErrors.endpoint).
 */
export interface CreatePushSubscriptionRequest {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  expirationTime?: number | null;
  uaLabel?: string; // e.g. "iPhone · Safari", <= 60 chars
}
export interface CreatePushSubscriptionResponse extends WithServerNow {
  subscriptionId: number;
}
/** DELETE /api/staff/push/subscriptions -> 204. Another account's or unknown endpoint -> 404 NOT_FOUND. */
export interface DeletePushSubscriptionRequest {
  endpoint: string;
}
/** POST /api/staff/push/test {} -> 200. More than once per 30 s -> 429 RATE_LIMITED. */
export interface PushTestResponse extends WithServerNow {
  results: { subscriptionId: number; uaLabel: string | null; outcome: PushOutcome; status: number | null }[];
}

// ---------------------------------------------------------------------------------------------
// Test mode only (APP_TEST_MODE = 1). Not registered in production.
// ---------------------------------------------------------------------------------------------

/** POST /api/__test__/reset -> 200 { serverNow } */
export interface TestResetRequest {
  now: IsoInstant;
  scenario?: string;
}
/** PUT /api/__test__/clock -> 200 { serverNow } */
export interface TestClockRequest {
  now: IsoInstant;
}
/** PUT /api/__test__/faults -> 200 { serverNow }. point null clears the fault. */
export interface TestFaultRequest {
  point: 'afterClaimsWritten' | 'beforeCommit' | null;
}
/** POST /api/__test__/sweep -> 200 { serverNow } */
export interface TestSweepRequest {
  now?: IsoInstant;
}
