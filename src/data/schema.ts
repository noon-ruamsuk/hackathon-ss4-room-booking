// SQLite schema as ordered migrations (docs/domain-contract.md §2.5, §2.9.3, Security baseline).
// Rules (R-DO3): plain foreign keys only, never DEFERRABLE; one statement per array entry (no BEGIN/COMMIT,
// migrate.ts wraps each migration in transactionSync together with the schema_meta bump).

export interface Migration {
  version: number;
  name: string;
  statements: readonly string[];
}

// Durable Object SQLite rejects LIKE/GLOB patterns longer than 50 characters ("pattern too complex", measured
// in workerd 16 Dec), so the §2.5 slot pattern (62 chars) is replaced by: canonical ISO form via strftime (also
// rejects impossible dates) + a short GLOB for minute 00/30 and second 00.
const slotCheck = (col: string) => `strftime('%Y-%m-%dT%H:%M:%SZ', ${col}) = ${col} AND ${col} GLOB '*:[03]0:00Z'`;
const DATE_GLOB = `'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`;

const M1_CORE: Migration = {
  version: 1,
  name: 'core booking schema',
  statements: [
    `CREATE TABLE rooms (
      room_id TEXT PRIMARY KEY CHECK (room_id GLOB '[A-Z]'),
      display_name TEXT NOT NULL,
      capacity INTEGER CHECK (capacity IS NULL OR capacity > 0),
      sort_order INTEGER NOT NULL UNIQUE
    ) STRICT`,
    `CREATE TABLE staff (
      staff_id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (username GLOB '[a-z0-9._-]*' AND length(username) BETWEEN 3 AND 32),
      display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 60),
      role TEXT NOT NULL CHECK (role IN ('OWNER','STAFF')),
      password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0,1)),
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
      session_version INTEGER NOT NULL DEFAULT 1,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    ) STRICT`,
    `CREATE TABLE bookings (
      booking_id INTEGER PRIMARY KEY,
      public_ref TEXT NOT NULL UNIQUE CHECK (length(public_ref) BETWEEN 8 AND 16),
      room_id TEXT NOT NULL REFERENCES rooms(room_id),
      starts_at_utc TEXT NOT NULL CHECK (${slotCheck('starts_at_utc')}),
      ends_at_utc TEXT NOT NULL CHECK (${slotCheck('ends_at_utc')}),
      local_date TEXT NOT NULL CHECK (local_date GLOB ${DATE_GLOB}),
      customer_name TEXT NOT NULL CHECK (length(trim(customer_name)) BETWEEN 1 AND 100),
      phone TEXT NOT NULL CHECK (phone GLOB '0[0-9]*' AND length(phone) BETWEEN 9 AND 10),
      party_size INTEGER NOT NULL CHECK (party_size >= 1),
      line_contact TEXT CHECK (line_contact IS NULL OR length(line_contact) <= 100),
      notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
      source TEXT NOT NULL CHECK (source IN ('WEB','STAFF_LINE','STAFF_PHONE','STAFF_WALK_IN')),
      lifecycle TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (lifecycle IN ('ACTIVE','CANCELLED','RELEASED_NO_SHOW')),
      approval TEXT NOT NULL CHECK (approval IN ('NOT_REQUIRED','PENDING','APPROVED','REJECTED')),
      confirmation TEXT NOT NULL DEFAULT 'UNCONFIRMED' CHECK (confirmation IN ('UNCONFIRMED','CONFIRMED')),
      arrival TEXT NOT NULL DEFAULT 'NOT_ARRIVED' CHECK (arrival IN ('NOT_ARRIVED','CHECKED_IN')),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL,
      created_by TEXT REFERENCES staff(staff_id),
      CHECK (ends_at_utc > starts_at_utc),
      CHECK (approval <> 'REJECTED' OR lifecycle = 'CANCELLED'),
      CHECK (NOT (approval = 'PENDING' AND confirmation = 'CONFIRMED')),
      CHECK (NOT (approval = 'PENDING' AND arrival = 'CHECKED_IN')),
      UNIQUE (booking_id, room_id)
    ) STRICT`,
    `CREATE INDEX ix_bookings_room_start ON bookings (room_id, starts_at_utc)`,
    `CREATE INDEX ix_bookings_local_date ON bookings (local_date, room_id)`,
    `CREATE INDEX ix_bookings_call_queue ON bookings (lifecycle, confirmation, starts_at_utc)`,
    `CREATE INDEX ix_bookings_approval ON bookings (approval, starts_at_utc)`,
    `CREATE TABLE room_slot_claims (
      room_id TEXT NOT NULL REFERENCES rooms(room_id),
      slot_start_utc TEXT NOT NULL CHECK (${slotCheck('slot_start_utc')}),
      booking_id INTEGER NOT NULL,
      slot_kind TEXT NOT NULL CHECK (slot_kind IN ('USE','CLEANING')),
      PRIMARY KEY (room_id, slot_start_utc),
      FOREIGN KEY (booking_id, room_id) REFERENCES bookings (booking_id, room_id)
    ) STRICT, WITHOUT ROWID`,
    `CREATE INDEX ix_claims_booking ON room_slot_claims (booking_id, room_id)`,
    `CREATE TABLE booking_events (
      event_id INTEGER PRIMARY KEY,
      booking_id INTEGER NOT NULL REFERENCES bookings(booking_id),
      action TEXT NOT NULL CHECK (action IN ('CREATED','APPROVED','REJECTED','CONFIRMED','CHECKED_IN','RESCHEDULED','CANCELLED','RELEASED_NO_SHOW')),
      reason_code TEXT,
      notice_class TEXT CHECK (notice_class IS NULL OR notice_class IN ('NORMAL','SHORT_NOTICE')),
      requested_at_utc TEXT NOT NULL,
      recorded_at_utc TEXT NOT NULL,
      actor_type TEXT NOT NULL CHECK (actor_type IN ('CUSTOMER_WEB','STAFF','SYSTEM_SEED')),
      actor_ref TEXT REFERENCES staff(staff_id),
      changes_json TEXT CHECK (changes_json IS NULL OR json_valid(changes_json)),
      CHECK (actor_type <> 'STAFF' OR actor_ref IS NOT NULL)
    ) STRICT`,
    `CREATE INDEX ix_events_booking ON booking_events (booking_id, recorded_at_utc, event_id)`,
    `CREATE TABLE booking_requests (
      scope_key TEXT NOT NULL,
      request_key TEXT NOT NULL CHECK (length(request_key) BETWEEN 16 AND 64),
      payload_hash TEXT NOT NULL,
      booking_id INTEGER REFERENCES bookings(booking_id),
      outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED')),
      created_at_utc TEXT NOT NULL,
      PRIMARY KEY (scope_key, request_key)
    ) STRICT, WITHOUT ROWID`,
    `CREATE TABLE closed_dates (
      local_date TEXT PRIMARY KEY CHECK (local_date GLOB ${DATE_GLOB}),
      reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 100),
      created_by TEXT NOT NULL REFERENCES staff(staff_id),
      created_at_utc TEXT NOT NULL
    ) STRICT`,
    `CREATE TABLE closed_date_events (
      event_id INTEGER PRIMARY KEY,
      local_date TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('CLOSED','REOPENED')),
      reason TEXT,
      actor_ref TEXT NOT NULL REFERENCES staff(staff_id),
      recorded_at_utc TEXT NOT NULL
    ) STRICT`,
    // Rooms are reference data (H10): A 4 · B 6 · C 8 · D 12.
    `INSERT INTO rooms (room_id, display_name, capacity, sort_order) VALUES
      ('A', 'ห้อง A', 4, 1), ('B', 'ห้อง B', 6, 2), ('C', 'ห้อง C', 8, 3), ('D', 'ห้อง D', 12, 4)`,
  ],
};

const M2_NOTIFICATIONS: Migration = {
  version: 2,
  name: 'notifications and web push (§2.9.3)',
  statements: [
    `CREATE TABLE notifications (
      notification_id INTEGER PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('NEW_WEB_BOOKING','APPROVAL_REQUESTED','APPROVAL_OVERDUE',
                                         'UNCONFIRMED_SOON','BOOKING_CHANGED_BY_OTHER','CLOSED_DATE_IMPACT')),
      audience TEXT NOT NULL CHECK (audience IN ('ALL_STAFF','OWNER_ONLY','ONE_STAFF')),
      recipient_staff_id TEXT REFERENCES staff(staff_id),
      actor_staff_id TEXT REFERENCES staff(staff_id),
      booking_id INTEGER REFERENCES bookings(booking_id),
      local_date TEXT CHECK (local_date IS NULL OR local_date GLOB ${DATE_GLOB}),
      payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND length(payload_json) <= 512),
      dedupe_key TEXT NOT NULL UNIQUE CHECK (length(dedupe_key) BETWEEN 8 AND 120),
      created_at_utc TEXT NOT NULL,
      push_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (push_status IN ('PENDING','DONE','SKIPPED')),
      push_attempts INTEGER NOT NULL DEFAULT 0 CHECK (push_attempts >= 0),
      starts_at_utc TEXT,
      CHECK ((audience = 'ONE_STAFF') = (recipient_staff_id IS NOT NULL)),
      CHECK (booking_id IS NOT NULL OR local_date IS NOT NULL)
    ) STRICT`,
    `CREATE INDEX ix_notifications_created ON notifications (created_at_utc)`,
    `CREATE INDEX ix_notifications_push ON notifications (push_status, notification_id)`,
    `CREATE TABLE notification_cursors (
      staff_id TEXT PRIMARY KEY REFERENCES staff(staff_id),
      read_through_id INTEGER NOT NULL DEFAULT 0 CHECK (read_through_id >= 0),
      updated_at_utc TEXT NOT NULL
    ) STRICT`,
    `CREATE TABLE notification_reads (
      staff_id TEXT NOT NULL REFERENCES staff(staff_id),
      notification_id INTEGER NOT NULL REFERENCES notifications(notification_id) ON DELETE CASCADE,
      read_at_utc TEXT NOT NULL,
      PRIMARY KEY (staff_id, notification_id)
    ) STRICT, WITHOUT ROWID`,
    `CREATE TABLE push_subscriptions (
      subscription_id INTEGER PRIMARY KEY,
      staff_id TEXT NOT NULL REFERENCES staff(staff_id),
      endpoint TEXT NOT NULL UNIQUE CHECK (endpoint GLOB 'https://*' AND length(endpoint) <= 1024),
      p256dh TEXT NOT NULL CHECK (length(p256dh) = 87),
      auth TEXT NOT NULL CHECK (length(auth) = 22),
      ua_label TEXT CHECK (ua_label IS NULL OR length(ua_label) <= 60),
      vapid_key_id TEXT NOT NULL CHECK (length(vapid_key_id) = 8),
      created_at_utc TEXT NOT NULL,
      last_success_at_utc TEXT,
      failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0)
    ) STRICT`,
    `CREATE INDEX ix_push_subs_staff ON push_subscriptions (staff_id)`,
  ],
};

const M3_SECURITY: Migration = {
  version: 3,
  name: 'audit log, rate limits, app meta (Security baseline IR-01, AB-04)',
  statements: [
    `CREATE TABLE app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT`,
    `CREATE TABLE audit_events (
      audit_id INTEGER PRIMARY KEY,
      recorded_at_utc TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('LOGIN_SUCCEEDED','LOGIN_FAILED','LOGIN_RATE_LIMITED','LOGOUT',
        'PASSWORD_CHANGED','ACCOUNT_CREATED','ACCOUNT_UPDATED','ACCOUNT_DEACTIVATED','ACCOUNT_REACTIVATED','PASSWORD_RESET')),
      actor_staff_id TEXT REFERENCES staff(staff_id),
      target_staff_id TEXT REFERENCES staff(staff_id),
      username TEXT CHECK (username IS NULL OR length(username) <= 64),
      ip TEXT CHECK (ip IS NULL OR length(ip) <= 64),
      details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json))
    ) STRICT`,
    `CREATE INDEX ix_audit_recorded ON audit_events (recorded_at_utc, audit_id)`,
    `CREATE TABLE rate_limits (
      bucket TEXT NOT NULL,
      subject TEXT NOT NULL CHECK (length(subject) <= 200),
      window_start_ms INTEGER NOT NULL,
      hits INTEGER NOT NULL CHECK (hits >= 0),
      PRIMARY KEY (bucket, subject)
    ) STRICT, WITHOUT ROWID`,
  ],
};

const M4_REPLAY_AND_PUSH_PREFS: Migration = {
  version: 4,
  name: 'staff mutation replay by Idempotency-Key (§2.6) and per-type push preferences (§2.9.5)',
  statements: [
    // The event a successful staff mutation recorded, so a resend with the same key returns the same answer.
    `ALTER TABLE booking_requests ADD COLUMN event_id INTEGER REFERENCES booking_events(event_id)`,
    // Absent row = push on (default). Only "off" changes behaviour; the bell always shows every type.
    `CREATE TABLE push_preferences (
      staff_id TEXT NOT NULL REFERENCES staff(staff_id),
      type TEXT NOT NULL CHECK (type IN ('NEW_WEB_BOOKING','APPROVAL_REQUESTED','APPROVAL_OVERDUE',
                                         'UNCONFIRMED_SOON','BOOKING_CHANGED_BY_OTHER','CLOSED_DATE_IMPACT')),
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      updated_at_utc TEXT NOT NULL,
      PRIMARY KEY (staff_id, type)
    ) STRICT, WITHOUT ROWID`,
  ],
};

export const MIGRATIONS: readonly Migration[] = [M1_CORE, M2_NOTIFICATIONS, M3_SECURITY, M4_REPLAY_AND_PUSH_PREFS];
export const LATEST_SCHEMA_VERSION = MIGRATIONS.length;
