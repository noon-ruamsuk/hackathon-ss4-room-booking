// staff accounts (H9 revised): OWNER + STAFF.
import { toIso } from '../../domain/time.ts';
import type { InstantMs, StaffRole } from '../../domain/types.ts';

export type StaffRow = {
  staff_id: string;
  username: string;
  display_name: string;
  role: string;
  password_hash: string;
  must_change_password: number;
  is_active: number;
  session_version: number;
  created_at_utc: string;
  updated_at_utc: string;
};

export interface StaffRecord {
  staffId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  passwordHash: string;
  mustChangePassword: boolean;
  isActive: boolean;
  sessionVersion: number;
}

function toStaff(r: StaffRow): StaffRecord {
  return {
    staffId: r.staff_id,
    username: r.username,
    displayName: r.display_name,
    role: r.role as StaffRole,
    passwordHash: r.password_hash,
    mustChangePassword: r.must_change_password === 1,
    isActive: r.is_active === 1,
    sessionVersion: r.session_version,
  };
}

export function getStaff(sql: SqlStorage, staffId: string): StaffRecord | null {
  const r = sql.exec<StaffRow>('SELECT * FROM staff WHERE staff_id = ?', staffId).toArray()[0];
  return r ? toStaff(r) : null;
}

export function getStaffByUsername(sql: SqlStorage, username: string): StaffRecord | null {
  const r = sql.exec<StaffRow>('SELECT * FROM staff WHERE username = ? COLLATE NOCASE', username).toArray()[0];
  return r ? toStaff(r) : null;
}

export function listStaff(sql: SqlStorage): StaffRecord[] {
  return sql.exec<StaffRow>(`SELECT * FROM staff ORDER BY CASE role WHEN 'OWNER' THEN 0 ELSE 1 END, username`).toArray().map(toStaff);
}

export function staffDisplayNames(sql: SqlStorage): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of sql.exec<{ staff_id: string; display_name: string }>('SELECT staff_id, display_name FROM staff')) map.set(r.staff_id, r.display_name);
  return map;
}

export function hasOwner(sql: SqlStorage): boolean {
  return sql.exec(`SELECT 1 FROM staff WHERE role = 'OWNER'`).toArray().length > 0;
}

export interface NewStaff {
  staffId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  passwordHash: string;
  mustChangePassword: boolean;
}

export function insertStaff(sql: SqlStorage, s: NewStaff, now: InstantMs): void {
  sql.exec(
    `INSERT INTO staff (staff_id, username, display_name, role, password_hash, must_change_password, is_active, session_version, created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    s.staffId, s.username, s.displayName, s.role, s.passwordHash, s.mustChangePassword ? 1 : 0, toIso(now), toIso(now),
  );
}

export interface StaffPatch {
  displayName?: string;
  isActive?: boolean;
  passwordHash?: string;
  mustChangePassword?: boolean;
  bumpSessionVersion?: boolean;
}

export function updateStaff(sql: SqlStorage, staffId: string, patch: StaffPatch, now: InstantMs): void {
  const sets: string[] = ['updated_at_utc = ?'];
  const values: (string | number)[] = [toIso(now)];
  if (patch.displayName !== undefined) { sets.push('display_name = ?'); values.push(patch.displayName); }
  if (patch.isActive !== undefined) { sets.push('is_active = ?'); values.push(patch.isActive ? 1 : 0); }
  if (patch.passwordHash !== undefined) { sets.push('password_hash = ?'); values.push(patch.passwordHash); }
  if (patch.mustChangePassword !== undefined) { sets.push('must_change_password = ?'); values.push(patch.mustChangePassword ? 1 : 0); }
  if (patch.bumpSessionVersion) sets.push('session_version = session_version + 1');
  sql.exec(`UPDATE staff SET ${sets.join(', ')} WHERE staff_id = ?`, ...values, staffId);
}
