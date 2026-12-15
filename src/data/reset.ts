// Test-only data wipe (APP_TEST_MODE). Child tables first because foreign keys are checked immediately (§2.9.3).
export function wipeAllData(sql: SqlStorage): void {
  for (const table of [
    'notification_reads', 'notification_cursors', 'notifications', 'push_subscriptions', 'push_preferences',
    'room_slot_claims', 'booking_requests', 'booking_events', 'bookings',
    'closed_date_events', 'closed_dates', 'audit_events', 'rate_limits', 'app_meta', 'staff',
  ]) {
    sql.exec(`DELETE FROM ${table}`);
  }
}
