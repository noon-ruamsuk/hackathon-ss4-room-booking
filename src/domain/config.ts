// Rule numbers and assumption switches (docs/domain-contract.md §2.3, §2.9.8).
// Every rule in src/domain reads its numbers from here; nothing is keyed off ids.

export const BOOKING_RULES = {
  timeZone: 'Asia/Bangkok',
  utcOffsetMinutes: 420, // Thailand has no DST
  openDaysOfWeek: [1, 2, 3, 4, 5, 6], // BR01/BR02: Mon–Sat (0 = Sunday)
  openTime: '08:00',
  closeTime: '20:00', // BR01
  slotMinutes: 30, // BR05
  minDurationMinutes: 60,
  maxDurationMinutes: 240, // BR04
  cleaningMinutes: 30, // BR06
  webMaxAdvanceDays: 30, // BR08 + H13 (calendar days)
  staffMaxAdvanceDays: 365, // H20
  approvalRequiredBeyondDays: 30, // BR09 + H17: staff bookings more than this many days ahead are PENDING
  shortNoticeMinutes: 240, // BR13/BR15/BR16
  noShowReleaseAfterMinutes: 30, // BR18
  webMinLeadMinutes: 60, // H2
  callQueueLeadMinutes: 60, // H3
  checkInOpensMinutesBeforeStart: 30, // H18 (open until the booking ends)
  approvalOverdueBusinessMinutes: 120, // H7 + H21 (>= is overdue)
  cleaningMayExtendPastClose: true, // H1
  noShowReleasesCleaning: true, // H5
  unconfirmedSoonAlertMinutes: 120, // H24
  notificationRetentionDays: 30, // §2.9.4
  shopContact: { phone: '02-000-0000', line: '@example-cowork', isSample: true }, // H22 sample values
  maxPartySize: 50,
  nameMaxLength: 100,
  notesMaxLength: 500,
  lineMaxLength: 100,
  assumptionIds: [
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10', 'H11', 'H12', 'H13',
    'H14', 'H15', 'H16', 'H17', 'H18', 'H19', 'H20', 'H21', 'H22', 'H23', 'H24',
  ],
} as const;
export type BookingRules = typeof BOOKING_RULES;

/** Notification feature numbers (§2.9). */
export const NOTIFICATION_RULES = {
  sweepEveryMinutes: 5,
  sweepWindowLocal: ['06:00', '20:30'],
  dailyCleanupAfterLocal: '06:00',
  notifyChangedByOther: false,
  maxPushDevicesPerStaff: 5,
  pushFetchCapPerInvocation: 40,
  pushConcurrency: 6,
  pushTimeoutMs: 5000,
  pushPendingMaxAgeMinutes: 15,
  pushMaxAttempts: 3,
  cleanupBatchSize: 500,
  payloadMaxBytes: 512,
  dedupeKeyMinLength: 8,
  dedupeKeyMaxLength: 120,
  unreadCountCap: 100, // count stops at 100 rows; UI shows "99+"
  pushEndpointHosts: ['fcm.googleapis.com', '*.push.services.mozilla.com', '*.push.apple.com', '*.notify.windows.com'],
  uaLabelMaxLength: 60,
} as const;
export type NotificationRules = typeof NOTIFICATION_RULES;

/** Abuse limits enforced by the API layer (numbers only; counting is done outside the domain). */
export const SECURITY_RULES = {
  staffLogin: { maxAttempts: 5, windowMinutes: 5 }, // per IP + username
  publicLookup: { maxAttempts: 10, windowMinutes: 10 }, // per IP
  pushTest: { minIntervalSeconds: 30 }, // per staff account
  sessionMaxAgeSeconds: 43200,
  passwordMinLength: 10,
  publicRefLength: 10,
} as const;
export type SecurityRules = typeof SECURITY_RULES;
