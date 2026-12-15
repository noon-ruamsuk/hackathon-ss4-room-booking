// Staff accounts and sessions (H9 revised; Security baseline AC-01, AC-03, AC-06, ID-04, ID-06, IR-01).
// Password work is async (WebCrypto), so each use case does: short sync transaction -> await hash ->
// short sync transaction that re-reads the row. Audit rows never contain a password.
import type { AuditEventView, SessionUser, StaffUserView } from '../contracts/api-types.ts';
import { DomainException } from '../domain/errors.ts';
import type { InstantMs } from '../domain/types.ts';
import { insertAudit, listAudit, type AuditAction } from '../data/repos/audit.ts';
import { getStaff, getStaffByUsername, hasOwner, insertStaff, listStaff, updateStaff, type StaffRecord } from '../data/repos/staff.ts';
import { inReadTransaction, inWriteTransaction } from '../data/transaction.ts';
import type { StaffActor } from './bookings.ts';
import type { ServiceDeps } from './deps.ts';
import { dummyPasswordHash, hashPassword, verifyPassword } from './password.ts';
import { checkPasswordPolicy, PASSWORD_POLICY } from './password-policy.ts';
import { enforceRateLimit, resetRateLimit } from './rate-limit.ts';

export const OWNER_STAFF_ID = 'u-owner';
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const MAX_LOGIN_INPUT = 256;

/** What the signed cookie carries (verified by the Worker) and the store re-checks against the DB. */
export interface SessionClaim {
  staffId: string;
  sessionVersion: number;
}

export interface SessionPolicy {
  /** true only for /me/password, GET and DELETE session (must_change_password gate). */
  allowMustChange?: boolean;
  ownerOnly?: boolean;
}

export function toSessionUser(s: StaffRecord): SessionUser {
  return { staffId: s.staffId, username: s.username, displayName: s.displayName, role: s.role, mustChangePassword: s.mustChangePassword };
}

export function toUserView(s: StaffRecord): StaffUserView {
  return { staffId: s.staffId, username: s.username, displayName: s.displayName, role: s.role, isActive: s.isActive };
}

export function actorOf(s: StaffRecord): StaffActor {
  return { kind: 'STAFF', staffId: s.staffId, role: s.role };
}

/**
 * Deny by default (AC-01): the account must exist, be active, and carry the same session_version as the
 * cookie (AC-06: logout, password change, reset and deactivation bump it). Then the must-change gate and
 * the owner check (AC-03).
 */
export function resolveSession(sql: SqlStorage, claim: SessionClaim | null, policy: SessionPolicy = {}): StaffRecord {
  if (!claim) throw new DomainException({ code: 'UNAUTHENTICATED' });
  const s = getStaff(sql, claim.staffId);
  if (!s || !s.isActive || s.sessionVersion !== claim.sessionVersion) throw new DomainException({ code: 'UNAUTHENTICATED' });
  if (s.mustChangePassword && !policy.allowMustChange) throw new DomainException({ code: 'FORBIDDEN', details: { reason: 'PASSWORD_CHANGE_REQUIRED' } });
  if (policy.ownerOnly && s.role !== 'OWNER') throw new DomainException({ code: 'FORBIDDEN' });
  return s;
}

function audit(sql: SqlStorage, now: InstantMs, action: AuditAction, e: { actor?: string | null; target?: string | null; username?: string | null; ip?: string | null; details?: Record<string, unknown> | null }): void {
  insertAudit(sql, {
    action,
    actorStaffId: e.actor ?? null,
    targetStaffId: e.target ?? null,
    username: e.username ?? null,
    ip: e.ip ?? null,
    details: e.details ?? null,
  }, now);
}

function str(body: Record<string, unknown>, key: string): unknown {
  return body[key];
}

function objectBody(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function policyError(field: 'newPassword' | 'temporaryPassword', reason: string): DomainException {
  const fieldErrors = field === 'newPassword' ? { newPassword: 'INVALID_FIELD' as const } : { temporaryPassword: 'INVALID_FIELD' as const };
  return new DomainException({ code: 'INVALID_FIELD', fieldErrors, details: { reason, minLength: PASSWORD_POLICY.minLength } });
}

// ---------------------------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------------------------

/** First start: create the owner from secrets when there is none (never overwrites an existing owner). */
export async function ensureOwner(deps: ServiceDeps, username: string | undefined, password: string | undefined, now: InstantMs, mustChangePassword = true): Promise<boolean> {
  if (inReadTransaction(deps.storage, (sql) => hasOwner(sql))) return false;
  const name = (username ?? '').trim().toLowerCase();
  if (!USERNAME_RE.test(name) || !password) {
    deps.log.log('error', 'owner_seed_skipped', { reason: 'OWNER_USERNAME or OWNER_INITIAL_PASSWORD missing or invalid' });
    return false;
  }
  const hash = await hashPassword(password, deps.random);
  return inWriteTransaction(deps.storage, (sql) => {
    if (hasOwner(sql)) return false;
    insertStaff(sql, { staffId: OWNER_STAFF_ID, username: name, displayName: 'เจ้าของร้าน', role: 'OWNER', passwordHash: hash, mustChangePassword }, now);
    deps.log.log('info', 'owner_seeded', { username: name });
    return true;
  });
}

/** Demo staff (SEED_DEMO_STAFF=1): staff-morning / staff-afternoon with DEMO_STAFF_PASSWORD. */
export async function ensureDemoStaff(deps: ServiceDeps, password: string | undefined, now: InstantMs): Promise<void> {
  if (!password) {
    deps.log.log('warn', 'demo_staff_skipped', { reason: 'DEMO_STAFF_PASSWORD missing' });
    return;
  }
  const demo = [
    { staffId: 'u-staff-morning', username: 'staff-morning', displayName: 'พนักงานกะเช้า' },
    { staffId: 'u-staff-afternoon', username: 'staff-afternoon', displayName: 'พนักงานกะบ่าย' },
  ];
  for (const d of demo) {
    if (inReadTransaction(deps.storage, (sql) => getStaff(sql, d.staffId) !== null)) continue;
    const hash = await hashPassword(password, deps.random);
    inWriteTransaction(deps.storage, (sql) => {
      if (!getStaff(sql, d.staffId)) insertStaff(sql, { ...d, role: 'STAFF', passwordHash: hash, mustChangePassword: false }, now);
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------------------------

export interface LoginInput {
  body: unknown;
  ip: string;
  now: InstantMs;
}

export async function login(deps: ServiceDeps, input: LoginInput): Promise<{ user: SessionUser; sessionVersion: number }> {
  const body = objectBody(input.body);
  const rawUser = str(body, 'username');
  const rawPass = str(body, 'password');
  const fieldErrors: Record<string, 'REQUIRED_FIELD'> = {};
  if (typeof rawUser !== 'string' || rawUser.trim() === '') fieldErrors['username'] = 'REQUIRED_FIELD';
  if (typeof rawPass !== 'string' || rawPass === '') fieldErrors['password'] = 'REQUIRED_FIELD';
  if (Object.keys(fieldErrors).length > 0) throw new DomainException({ code: 'REQUIRED_FIELD', fieldErrors });
  const username = (rawUser as string).trim().toLowerCase().slice(0, MAX_LOGIN_INPUT);
  const password = (rawPass as string).slice(0, MAX_LOGIN_INPUT);
  const subject = `${input.ip}|${username.slice(0, 64)}`;

  try {
    enforceRateLimit(deps, 'staffLogin', subject, input.now);
  } catch (err) {
    inWriteTransaction(deps.storage, (sql) => audit(sql, input.now, 'LOGIN_RATE_LIMITED', { username, ip: input.ip }));
    throw err;
  }

  const found = inReadTransaction(deps.storage, (sql) => getStaffByUsername(sql, username));
  const ok = await verifyPassword(password, found?.passwordHash ?? (await dummyPasswordHash(deps.random)));

  const outcome = inWriteTransaction(deps.storage, (sql) => {
    // Re-read after the await: the account may have changed while hashing.
    const s = found ? getStaff(sql, found.staffId) : null;
    if (!ok || !s || !s.isActive || s.passwordHash !== found?.passwordHash) {
      const reason = !s ? 'UNKNOWN_USER' : !s.isActive ? 'INACTIVE' : 'BAD_PASSWORD';
      audit(sql, input.now, 'LOGIN_FAILED', { username, ip: input.ip, target: s?.staffId ?? null, details: { reason } });
      return null;
    }
    audit(sql, input.now, 'LOGIN_SUCCEEDED', { actor: s.staffId, target: s.staffId, username, ip: input.ip });
    return { user: toSessionUser(s), sessionVersion: s.sessionVersion };
  });
  if (!outcome) {
    deps.log.log('info', 'login_failed', { ip: input.ip });
    throw new DomainException({ code: 'UNAUTHENTICATED' });
  }
  resetRateLimit(deps, 'staffLogin', subject);
  return outcome;
}

/** Logout bumps session_version, so every cookie of this account stops working (AC-06). */
export function logout(deps: ServiceDeps, staff: StaffRecord, ip: string, now: InstantMs): void {
  inWriteTransaction(deps.storage, (sql) => {
    updateStaff(sql, staff.staffId, { bumpSessionVersion: true }, now);
    audit(sql, now, 'LOGOUT', { actor: staff.staffId, target: staff.staffId, username: staff.username, ip });
  });
}

export async function changePassword(deps: ServiceDeps, staff: StaffRecord, rawBody: unknown, ip: string, now: InstantMs): Promise<{ user: SessionUser; sessionVersion: number }> {
  const body = objectBody(rawBody);
  const current = body['currentPassword'];
  const next = body['newPassword'];
  const fieldErrors: Record<string, 'REQUIRED_FIELD' | 'INVALID_FIELD'> = {};
  if (typeof current !== 'string' || current === '') fieldErrors['currentPassword'] = 'REQUIRED_FIELD';
  if (next === undefined || next === null || next === '') fieldErrors['newPassword'] = 'REQUIRED_FIELD';
  else if (typeof next !== 'string') fieldErrors['newPassword'] = 'INVALID_FIELD';
  if (Object.keys(fieldErrors).length > 0) {
    throw new DomainException({ code: fieldErrors['currentPassword'] ?? fieldErrors['newPassword'] ?? 'REQUIRED_FIELD', fieldErrors });
  }
  const newPassword = next as string;
  const reject = checkPasswordPolicy(newPassword, staff.username) ?? (newPassword === current ? 'SAME_AS_CURRENT' : null);
  if (reject) throw policyError('newPassword', reject);

  enforceRateLimit(deps, 'passwordChange', staff.staffId, now);
  if (!(await verifyPassword((current as string).slice(0, MAX_LOGIN_INPUT), staff.passwordHash))) {
    throw new DomainException({ code: 'UNAUTHENTICATED', details: { reason: 'WRONG_CURRENT_PASSWORD' } });
  }
  const hash = await hashPassword(newPassword, deps.random);
  return inWriteTransaction(deps.storage, (sql) => {
    const s = getStaff(sql, staff.staffId);
    if (!s || !s.isActive || s.sessionVersion !== staff.sessionVersion) throw new DomainException({ code: 'UNAUTHENTICATED' });
    updateStaff(sql, s.staffId, { passwordHash: hash, mustChangePassword: false, bumpSessionVersion: true }, now);
    audit(sql, now, 'PASSWORD_CHANGED', { actor: s.staffId, target: s.staffId, username: s.username, ip });
    const after = getStaff(sql, s.staffId) as StaffRecord;
    return { user: toSessionUser(after), sessionVersion: after.sessionVersion };
  });
}

// ---------------------------------------------------------------------------------------------
// Account management (OWNER)
// ---------------------------------------------------------------------------------------------

export function listUsers(deps: ServiceDeps): StaffUserView[] {
  return inReadTransaction(deps.storage, (sql) => listStaff(sql).map(toUserView));
}

function displayNameOf(raw: unknown): string {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    throw new DomainException({ code: 'REQUIRED_FIELD', fieldErrors: { displayName: 'REQUIRED_FIELD' } });
  }
  if (typeof raw !== 'string' || raw.trim().length > 60) throw new DomainException({ code: 'INVALID_FIELD', fieldErrors: { displayName: 'INVALID_FIELD' } });
  return raw.trim();
}

export async function createUser(deps: ServiceDeps, owner: StaffRecord, rawBody: unknown, ip: string, now: InstantMs): Promise<StaffUserView> {
  const body = objectBody(rawBody);
  const rawUsername = body['username'];
  if (rawUsername === undefined || rawUsername === null || rawUsername === '') {
    throw new DomainException({ code: 'REQUIRED_FIELD', fieldErrors: { username: 'REQUIRED_FIELD' } });
  }
  const username = typeof rawUsername === 'string' ? rawUsername.trim().toLowerCase() : '';
  if (!USERNAME_RE.test(username)) throw new DomainException({ code: 'INVALID_FIELD', fieldErrors: { username: 'INVALID_FIELD' } });
  const displayName = displayNameOf(body['displayName']);
  const temp = body['temporaryPassword'];
  if (temp === undefined || temp === null || temp === '') {
    throw new DomainException({ code: 'REQUIRED_FIELD', fieldErrors: { temporaryPassword: 'REQUIRED_FIELD' } });
  }
  if (typeof temp !== 'string') throw new DomainException({ code: 'INVALID_FIELD', fieldErrors: { temporaryPassword: 'INVALID_FIELD' } });
  const reject = checkPasswordPolicy(temp, username);
  if (reject) throw policyError('temporaryPassword', reject);

  const taken = () => new DomainException({ code: 'INVALID_FIELD', fieldErrors: { username: 'INVALID_FIELD' }, details: { reason: 'TAKEN' } });
  if (inReadTransaction(deps.storage, (sql) => getStaffByUsername(sql, username))) throw taken();
  const hash = await hashPassword(temp, deps.random);
  const idBytes = deps.random(6);
  const staffId = `u-${Array.from(idBytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  return inWriteTransaction(deps.storage, (sql) => {
    if (getStaffByUsername(sql, username)) throw taken();
    insertStaff(sql, { staffId, username, displayName, role: 'STAFF', passwordHash: hash, mustChangePassword: true }, now);
    audit(sql, now, 'ACCOUNT_CREATED', { actor: owner.staffId, target: staffId, username, ip });
    return toUserView(getStaff(sql, staffId) as StaffRecord);
  });
}

export async function updateUser(deps: ServiceDeps, owner: StaffRecord, targetId: string, rawBody: unknown, ip: string, now: InstantMs): Promise<StaffUserView> {
  const body = objectBody(rawBody);
  const displayName = body['displayName'] === undefined ? undefined : displayNameOf(body['displayName']);
  const isActive = body['isActive'];
  if (isActive !== undefined && typeof isActive !== 'boolean') throw new DomainException({ code: 'INVALID_FIELD', fieldErrors: { isActive: 'INVALID_FIELD' } });
  const temp = body['temporaryPassword'];
  if (temp !== undefined && (typeof temp !== 'string' || temp === '')) throw new DomainException({ code: 'INVALID_FIELD', fieldErrors: { temporaryPassword: 'INVALID_FIELD' } });

  const target = inReadTransaction(deps.storage, (sql) => getStaff(sql, targetId));
  if (!target) throw new DomainException({ code: 'NOT_FOUND' });
  if (isActive === false && (target.staffId === owner.staffId || target.role === 'OWNER')) throw new DomainException({ code: 'INVALID_STATE' });
  let hash: string | undefined;
  if (typeof temp === 'string') {
    const reject = checkPasswordPolicy(temp, target.username);
    if (reject) throw policyError('temporaryPassword', reject);
    hash = await hashPassword(temp, deps.random);
  }

  return inWriteTransaction(deps.storage, (sql) => {
    const t = getStaff(sql, targetId);
    if (!t) throw new DomainException({ code: 'NOT_FOUND' });
    const deactivating = isActive === false && t.isActive;
    const reactivating = isActive === true && !t.isActive;
    updateStaff(sql, t.staffId, {
      ...(displayName !== undefined ? { displayName } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
      ...(hash !== undefined ? { passwordHash: hash, mustChangePassword: true } : {}),
      bumpSessionVersion: deactivating || hash !== undefined, // AC-06: old cookies stop working
    }, now);
    if (deactivating) deps.extensions.onAccountDeactivated?.(sql, t.staffId);
    const base = { actor: owner.staffId, target: t.staffId, username: t.username, ip };
    if (deactivating) audit(sql, now, 'ACCOUNT_DEACTIVATED', base);
    if (reactivating) audit(sql, now, 'ACCOUNT_REACTIVATED', base);
    if (hash !== undefined) audit(sql, now, 'PASSWORD_RESET', base);
    if (displayName !== undefined && displayName !== t.displayName) audit(sql, now, 'ACCOUNT_UPDATED', { ...base, details: { field: 'displayName' } });
    return toUserView(getStaff(sql, t.staffId) as StaffRecord);
  });
}

// ---------------------------------------------------------------------------------------------
// Audit log (IR-01): owner view across account, booking and closed-date events.
// ---------------------------------------------------------------------------------------------

export function listAuditEvents(deps: ServiceDeps, query: { before?: unknown; limit?: unknown }): { items: AuditEventView[]; nextBefore: string | null } {
  const limitRaw = query.limit === undefined || query.limit === '' ? 50 : Number(query.limit);
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 200) throw new DomainException({ code: 'INVALID_FIELD', details: { field: 'limit' } });
  const before = typeof query.before === 'string' && query.before !== '' ? query.before : null;
  if (before !== null && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(before)) throw new DomainException({ code: 'INVALID_FIELD', details: { field: 'before' } });
  return inReadTransaction(deps.storage, (sql) => {
    const rows = listAudit(sql, before, limitRaw);
    const items: AuditEventView[] = rows.map((r) => ({
      source: r.source as AuditEventView['source'],
      id: r.id,
      at: r.recorded_at_utc,
      action: r.action,
      actorStaffId: r.actor_staff_id,
      actorType: (r.actor_type ?? (r.actor_staff_id ? 'STAFF' : null)) as AuditEventView['actorType'],
      target: r.target,
      username: r.username,
      ip: r.ip,
      details: r.details_json === null ? null : (JSON.parse(r.details_json) as Record<string, unknown>),
    }));
    const last = rows.at(-1);
    return { items, nextBefore: rows.length === limitRaw && last ? last.recorded_at_utc : null };
  });
}
