// DEV-ONLY MOCK: public routes + staff session routes.
import {
  BOOKING_RULES, SECURITY_RULES, buildScheduleSnapshot, closedByFor, expandSlots, findConflicts, isValidLocalDate,
  matchesPhoneLast4, todayOf, validateBookingRequest, type Booking,
} from '../../../domain/index.ts';
import { ROOMS, claimsOf, db, nextId, now, save } from './db.ts';
import { domainErr, err, isClosed, json, publicView, type MockRoute } from './util.ts';

export function scheduleFor(date: string, audience: 'PUBLIC' | 'STAFF') {
  const d = db();
  const special = d.closedDates.some((c) => c.date === date);
  const byId = new Map(d.bookings.map((b) => [b.bookingId, b] as const));
  return buildScheduleSnapshot(date, ROOMS, claimsOf(d), byId, closedByFor(date, special), audience);
}

export function createBookingCore(body: unknown, channel: 'WEB' | 'STAFF', createdBy: string | null) {
  const d = db();
  const t = now();
  const v = validateBookingRequest(body, {
    now: t, channel, rooms: ROOMS, isClosedDate: isClosed(d), conflicts: { kind: 'none' },
    ...(channel === 'STAFF' ? { extraAllowedKeys: ['source'] } : {}),
  });
  if (!v.ok) return { ok: false as const, res: domainErr(v.error) };
  const conflicts = findConflicts(v.value.slots, claimsOf(d).filter((c) => c.roomId === v.value.roomId), null);
  if (conflicts.length > 0) {
    const fmt = (ms: number) => new Date(ms + BOOKING_RULES.utcOffsetMinutes * 60_000).toISOString().slice(11, 16);
    return { ok: false as const, res: err(409, 'SLOT_CONFLICT', { details: { conflictingSlots: conflicts.map((c) => fmt(c.slotStart)) } }) };
  }
  const id = nextId();
  const src = (body as { source?: string }).source;
  const b: Booking = {
    bookingId: id,
    publicRef: Array.from({ length: SECURITY_RULES.publicRefLength }, (_, i) => '23456789ABCDEFGHJKMNPQRSTVWXYZ'[(id * 7 + i * 13 + (t % 97)) % 30]).join(''),
    roomId: v.value.roomId,
    startsAt: v.value.startsAt,
    endsAt: v.value.endsAt,
    localDate: v.value.localDate,
    customerName: v.value.customerName,
    phone: v.value.phone,
    lineContact: v.value.lineContact,
    notes: v.value.notes,
    partySize: v.value.partySize,
    source: channel === 'WEB' ? 'WEB' : (src as Booking['source']),
    status: { lifecycle: 'ACTIVE', approval: v.value.approval, confirmation: 'UNCONFIRMED', arrival: 'NOT_ARRIVED' },
    version: 1,
    createdAt: t,
    updatedAt: t,
    createdBy,
  };
  d.bookings.push(b);
  d.events.push({ eventId: nextId(), bookingId: id, action: 'CREATED', reasonCode: null, noticeClass: null, at: t, actorStaffId: createdBy, changes: null });
  if (channel === 'WEB') {
    d.notifications.push({ notificationId: nextId(), type: 'NEW_WEB_BOOKING', createdAt: t, readBy: [], bookingId: id, ownerOnly: false, data: { roomId: b.roomId, localDate: b.localDate, start: (body as { start: string }).start, end: (body as { end: string }).end } });
  } else if (b.status.approval === 'PENDING') {
    d.notifications.push({ notificationId: nextId(), type: 'APPROVAL_REQUESTED', createdAt: t, readBy: [], bookingId: id, ownerOnly: true, data: { roomId: b.roomId, localDate: b.localDate, start: (body as { start: string }).start, end: (body as { end: string }).end } });
  }
  save();
  return { ok: true as const, booking: b, capacityWarning: v.value.capacityWarning };
}

/** Replays a create with the same Idempotency-Key (IT01). */
export function withIdempotency(key: string | null, run: () => { status: number; body?: unknown }) {
  const d = db();
  if (!key) return err(400, 'INVALID_FIELD', { fieldErrors: {} });
  const prev = d.idempotency[key];
  if (prev) return { status: prev.status, body: { ...(prev.body as object), replayed: true } };
  const res = run();
  if (res.status < 500) {
    d.idempotency[key] = { status: res.status, body: res.body };
    save();
  }
  return res;
}

export const publicRoutes: MockRoute[] = [
  {
    method: 'GET', pattern: '/api/public/meta', handler: () => {
      const r = BOOKING_RULES;
      return json(200, {
        today: todayOf(now()), timeZone: r.timeZone,
        rules: {
          timeZone: r.timeZone, openDaysOfWeek: [...r.openDaysOfWeek], openTime: r.openTime, closeTime: r.closeTime,
          slotMinutes: r.slotMinutes, minDurationMinutes: r.minDurationMinutes, maxDurationMinutes: r.maxDurationMinutes,
          cleaningMinutes: r.cleaningMinutes, webMaxAdvanceDays: r.webMaxAdvanceDays, webMinLeadMinutes: r.webMinLeadMinutes,
          maxPartySize: r.maxPartySize, nameMaxLength: r.nameMaxLength, notesMaxLength: r.notesMaxLength, lineMaxLength: r.lineMaxLength,
        },
        rooms: ROOMS.map(({ roomId, displayName, capacity }) => ({ roomId, displayName, capacity })),
        assumptionIds: [...r.assumptionIds],
        shopContact: { ...r.shopContact },
        payment: { onSite: true, deposit: false },
      });
    },
  },
  {
    method: 'GET', pattern: '/api/public/schedule', handler: (req) => {
      const date = req.query.get('date') ?? '';
      if (!isValidLocalDate(date)) return err(400, 'INVALID_FIELD', { fieldErrors: { date: 'INVALID_FIELD' } });
      return json(200, { schedule: scheduleFor(date, 'PUBLIC') });
    },
  },
  {
    method: 'POST', pattern: '/api/public/bookings', handler: (req) => withIdempotency(req.idempotencyKey, () => {
      const r = createBookingCore(req.body, 'WEB', null);
      if (!r.ok) return r.res;
      return json(201, { booking: publicView(r.booking), capacityWarning: r.capacityWarning, replayed: false });
    }),
  },
  {
    method: 'POST', pattern: '/api/public/bookings/lookup', handler: (req) => {
      const body = (req.body ?? {}) as { publicRef?: string; phoneLast4?: string };
      const ref = String(body.publicRef ?? '').toUpperCase().replace(/[\s-]/g, '');
      const last4 = String(body.phoneLast4 ?? '');
      const fe: Record<string, string> = {};
      if (!ref) fe['publicRef'] = 'REQUIRED_FIELD';
      if (!last4) fe['phoneLast4'] = 'REQUIRED_FIELD';
      else if (!/^\d{4}$/.test(last4)) fe['phoneLast4'] = 'INVALID_FIELD';
      const first = Object.values(fe)[0];
      if (first) return err(400, first as 'REQUIRED_FIELD', { fieldErrors: fe });
      const b = db().bookings.find((x) => x.publicRef === ref);
      if (!b || !matchesPhoneLast4(b.phone, last4)) return err(404, 'NOT_FOUND');
      return json(200, { booking: publicView(b) });
    },
  },
];

// ---- staff session ----

function sessionBody() {
  const d = db();
  const s = d.staff.find((x) => x.staffId === d.sessionStaffId && x.isActive);
  if (!s) return null;
  return {
    user: { staffId: s.staffId, username: s.username, displayName: s.displayName, role: s.role, mustChangePassword: s.mustChangePassword },
    features: { notifications: true, push: true },
  };
}

const loginFails: number[] = [];

export const sessionRoutes: MockRoute[] = [
  {
    method: 'GET', pattern: '/api/staff/session', handler: () => {
      const s = sessionBody();
      return s ? json(200, s) : err(401, 'UNAUTHENTICATED');
    },
  },
  {
    method: 'POST', pattern: '/api/staff/session', handler: (req) => {
      const { username, password } = (req.body ?? {}) as { username?: string; password?: string };
      const t = now();
      while (loginFails.length && (loginFails[0] ?? 0) < t - 5 * 60_000) loginFails.shift();
      if (loginFails.length >= SECURITY_RULES.staffLogin.maxAttempts) return err(429, 'RATE_LIMITED', { details: { retryAfterSeconds: 300 } });
      const d = db();
      const s = d.staff.find((x) => x.username === username && x.password === password && x.isActive);
      if (!s) {
        loginFails.push(t);
        return err(401, 'UNAUTHENTICATED');
      }
      d.sessionStaffId = s.staffId;
      save();
      return json(200, sessionBody() ?? {});
    },
  },
  {
    method: 'DELETE', pattern: '/api/staff/session', handler: () => {
      const d = db();
      d.sessionStaffId = null;
      save();
      return { status: 204 };
    },
  },
  {
    method: 'POST', pattern: '/api/staff/me/password', handler: (req) => {
      const d = db();
      const s = d.staff.find((x) => x.staffId === d.sessionStaffId);
      if (!s) return err(401, 'UNAUTHENTICATED');
      const { currentPassword, newPassword } = (req.body ?? {}) as { currentPassword?: string; newPassword?: string };
      if (!newPassword || newPassword.length < SECURITY_RULES.passwordMinLength) return err(400, 'INVALID_FIELD', { fieldErrors: { newPassword: 'INVALID_FIELD' } });
      if (currentPassword !== s.password) return err(401, 'UNAUTHENTICATED');
      s.password = newPassword;
      s.mustChangePassword = false;
      save();
      return { status: 204 };
    },
  },
];

/** Shared guard for staff routes. */
export function currentStaff() {
  const d = db();
  return d.staff.find((x) => x.staffId === d.sessionStaffId && x.isActive) ?? null;
}

export { expandSlots };
