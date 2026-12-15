// Pure server helpers: password policy (ID-04), log redaction (IR-02), public projections (NFR06/AC-02),
// error status mapping and the public error-details allowlist (BE-13).
import { describe, expect, it } from 'vitest';
import { maskName, toPublicSchedule } from '../../src/api/projections.ts';
import { publicError, statusOf } from '../../src/api/error-mapping.ts';
import { parseSessionValue } from '../../src/api/auth.ts';
import { checkPasswordPolicy, PASSWORD_POLICY } from '../../src/services/password-policy.ts';
import { createMemoryLogger, redact } from '../../src/services/log.ts';

describe('password policy (ID-04)', () => {
  it('needs 12..128 characters, counted as code points', () => {
    expect(PASSWORD_POLICY.minLength).toBe(12);
    expect(checkPasswordPolicy('a-b-c-d-e-f', null)).toBe('TOO_SHORT'); // 11
    expect(checkPasswordPolicy('a-b-c-d-e-fg', null)).toBeNull(); // 12
    expect(checkPasswordPolicy('รหัสผ่านยาวพอแล้ว', null)).toBeNull();
    expect(checkPasswordPolicy('x'.repeat(129) + 'y', null)).toBe('TOO_LONG');
  });
  it('refuses common passwords and single-character repeats, case-insensitive', () => {
    expect(checkPasswordPolicy('Password1234', null)).toBe('TOO_COMMON');
    expect(checkPasswordPolicy('zzzzzzzzzzzz', null)).toBe('TOO_COMMON');
  });
  it('refuses passwords that contain the username (3+ chars)', () => {
    expect(checkPasswordPolicy('my-Somchai-2026', 'somchai')).toBe('CONTAINS_USERNAME');
    expect(checkPasswordPolicy('ab-long-enough-pw', 'ab')).toBeNull();
  });
});

describe('log redaction (IR-02)', () => {
  it('hides passwords, cookies, sessions, push keys; masks phones; endpoints keep the origin only', () => {
    const out = redact({
      username: 'owner', password: 'hunter2-long-pw', newPassword: 'x', cookie: 'rb_staff_session=abc', sessionVersion: 3,
      authorization: 'vapid t=...', keys: { p256dh: 'k', auth: 'a' }, p256dh: 'k', auth: 'a', vapidPrivateKey: 'pk',
      phone: '081-234-5678', endpoint: 'https://fcm.googleapis.com/fcm/send/SECRET-TOKEN', nested: { phoneLast4: '5678', ok: 1 },
      error: new Error('boom'),
    }) as Record<string, unknown>;
    const text = JSON.stringify(out);
    for (const secret of ['hunter2', 'rb_staff_session', 'vapid t=', 'SECRET-TOKEN', '081-234', '0812345678', '"pk"']) expect(text).not.toContain(secret);
    expect(out['username']).toBe('owner');
    expect(out['phone']).toBe('********78');
    expect(out['endpoint']).toBe('https://fcm.googleapis.com');
    expect(out['nested']).toEqual({ phoneLast4: '**78', ok: 1 });
    expect(out['error']).toEqual({ name: 'Error', message: 'boom' });
  });
  it('the memory logger stores redacted fields', () => {
    const log = createMemoryLogger();
    log.log('info', 'login', { username: 'a', password: 'secret-pass-123' });
    expect(JSON.stringify(log.lines)).not.toContain('secret-pass-123');
  });
});

describe('public projections (NFR06, AC-02)', () => {
  it('masks each word to first character + ***', () => {
    expect(maskName('สมชาย ใจดี')).toBe('ส*** ใ***');
    expect(maskName('  Ann   Lee ')).toBe('A*** L***');
    expect(maskName('😀abc')).toBe('😀***');
    expect(maskName('')).toBe('');
  });
  it('public schedule never carries bookingId or PENDING_APPROVAL', () => {
    const s = toPublicSchedule({
      date: '2026-12-16', closedBy: null,
      rooms: [{ roomId: 'A', displayName: 'ห้อง A', capacity: 4, cells: [
        { start: '10:00', state: 'PENDING_APPROVAL', bookingId: 7 } as never,
        { start: '10:30', state: 'FREE' },
      ] }],
    });
    expect(s.rooms[0]?.cells).toEqual([{ start: '10:00', state: 'BOOKED' }, { start: '10:30', state: 'FREE' }]);
  });
});

describe('error mapping (BE-13)', () => {
  it('maps codes to HTTP statuses', () => {
    expect(statusOf({ code: 'REQUIRED_FIELD' })).toBe(400);
    expect(statusOf({ code: 'CLOSED_DATE' })).toBe(422);
    expect(statusOf({ code: 'SLOT_CONFLICT' })).toBe(409);
    expect(statusOf({ code: 'UNAUTHENTICATED' })).toBe(401);
    expect(statusOf({ code: 'FORBIDDEN' })).toBe(403);
    expect(statusOf({ code: 'RATE_LIMITED' })).toBe(429);
    expect(statusOf({ code: 'SERVER_ERROR', details: { retryable: true } })).toBe(503);
    expect(statusOf({ code: 'SERVER_ERROR' })).toBe(500);
  });
  it('public errors keep only allowlisted details', () => {
    expect(publicError({ code: 'SLOT_CONFLICT', details: { conflictingSlots: ['10:00'], bookingId: 5, customerName: 'x' } }))
      .toEqual({ code: 'SLOT_CONFLICT', details: { conflictingSlots: ['10:00'] } });
    expect(publicError({ code: 'STALE_VERSION', details: { current: { phone: '0812345678' } } })).toEqual({ code: 'STALE_VERSION' });
    expect(publicError({ code: 'FORBIDDEN', details: { reason: 'ORIGIN' } })).toEqual({ code: 'FORBIDDEN', details: { reason: 'ORIGIN' } });
    expect(publicError({ code: 'INVALID_STATE', details: { reason: 'SOMETHING_INTERNAL' } })).toEqual({ code: 'INVALID_STATE' });
  });
});

describe('session cookie value', () => {
  it('parses only the strict shape', () => {
    expect(parseSessionValue('u-owner.OWNER.3.1800000000')).toEqual({ staffId: 'u-owner', role: 'OWNER', sessionVersion: 3, exp: 1800000000 });
    for (const bad of ['u-owner.ADMIN.3.1', 'owner.OWNER.3.1', 'u-owner.OWNER.x.1', 'u-owner.OWNER.3', '']) expect(parseSessionValue(bad)).toBeNull();
  });
});
