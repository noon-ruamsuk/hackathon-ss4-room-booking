// DEV-ONLY MOCK: staff routes (schedule, queues, booking detail + mutations, closed dates, users).
import {
  allowedActions, businessMinutesBetween, checkApproval, checkApprovalPermission, checkCancel, checkCheckIn, checkConfirm,
  checkRelease, isApprovalOverdue, isInApprovalQueue, isInCallQueue, isReleasable, planReschedule, toIso, todayOf,
  findConflicts, type Actor, type Booking,
} from '../../../domain/index.ts';
import { ROOMS, claimsOf, db, nextId, now, save, timeOf, type MockStaff } from './db.ts';
import { createBookingCore, currentStaff, scheduleFor, withIdempotency } from './public.ts';
import { domainErr, err, isClosed, json, staffView, type MockReq, type MockRes, type MockRoute } from './util.ts';

function guard(req: MockReq, run: (s: MockStaff, actor: Actor) => MockRes, ownerOnly = false): MockRes {
  const s = currentStaff();
  if (!s) return err(401, 'UNAUTHENTICATED');
  if (s.mustChangePassword) return err(403, 'FORBIDDEN');
  if (ownerOnly && s.role !== 'OWNER') return err(403, 'FORBIDDEN');
  void req;
  return run(s, { kind: 'STAFF', staffId: s.staffId, role: s.role });
}

function unreadFor(s: MockStaff) {
  const d = db();
  const visible = d.notifications.filter((n) => (!n.ownerOnly || s.role === 'OWNER') && !n.readBy.includes(s.staffId));
  return { count: Math.min(visible.length, 99), capped: visible.length > 99 };
}

function findBooking(req: MockReq): Booking | null {
  const id = Number(req.params['id']);
  return db().bookings.find((b) => b.bookingId === id) ?? null;
}

function eventsOf(bookingId: number) {
  const d = db();
  return d.events.filter((e) => e.bookingId === bookingId).sort((a, b) => a.at - b.at).map((e) => {
    const st = e.actorStaffId ? d.staff.find((x) => x.staffId === e.actorStaffId) : null;
    return {
      eventId: e.eventId, action: e.action, reasonCode: e.reasonCode, noticeClass: e.noticeClass,
      requestedAt: toIso(e.at), recordedAt: toIso(e.at),
      actor: { type: st ? 'STAFF' : 'CUSTOMER_WEB', staff: st ? { staffId: st.staffId, displayName: st.displayName } : null },
      changes: e.changes,
    };
  });
}

function mutate(
  req: MockReq,
  check: (b: Booking, s: MockStaff, actor: Actor, t: number) => { ok: true; apply: () => { action: string; reasonCode?: string | null; noticeClass?: string | null; changes?: unknown } } | { ok: false; res: MockRes },
  ownerOnly = false,
): MockRes {
  return guard(req, (s, actor) => {
    const b = findBooking(req);
    if (!b) return err(404, 'NOT_FOUND');
    const body = (req.body ?? {}) as { expectedVersion?: number };
    if (body.expectedVersion !== b.version) return err(409, 'STALE_VERSION', { details: { current: staffView(b) } });
    const t = now();
    const c = check(b, s, actor, t);
    if (!c.ok) return c.res;
    const r = c.apply();
    b.version += 1;
    b.updatedAt = t;
    const event = { eventId: nextId(), bookingId: b.bookingId, action: r.action, reasonCode: r.reasonCode ?? null, noticeClass: r.noticeClass ?? null, at: t, actorStaffId: s.staffId, changes: (r.changes as never) ?? null };
    db().events.push(event);
    save();
    const ev = eventsOf(b.bookingId).find((e) => e.eventId === event.eventId);
    return json(200, { booking: staffView(b), event: ev, ...(r.noticeClass ? { noticeClass: r.noticeClass } : {}), replayed: false });
  }, ownerOnly);
}

export const staffRoutes: MockRoute[] = [
  {
    method: 'GET', pattern: '/api/staff/schedule', handler: (req) => guard(req, (s) => {
      const d = db();
      const date = req.query.get('date') ?? todayOf(now());
      const t = now();
      const closed = d.closedDates.find((c) => c.date === date);
      const u = unreadFor(s);
      return json(200, {
        schedule: scheduleFor(date, 'STAFF'),
        closed: closed ? { date, reason: closed.reason } : null,
        bookings: d.bookings.filter((b) => b.localDate === date && b.status.lifecycle === 'ACTIVE').map((b) => staffView(b)),
        counts: {
          callQueue: d.bookings.filter((b) => isInCallQueue(b, t)).length,
          approvalQueue: d.bookings.filter((b) => isInApprovalQueue(b)).length,
          notificationsUnread: u.count,
          notificationsUnreadCapped: u.capped,
        },
      });
    }),
  },
  {
    method: 'GET', pattern: '/api/staff/queues', handler: (req) => guard(req, () => {
      const d = db();
      const t = now();
      const closed = isClosed(d);
      return json(200, {
        callQueue: d.bookings.filter((b) => isInCallQueue(b, t)).sort((a, b) => a.startsAt - b.startsAt).map((b) => ({ ...staffView(b), releasable: isReleasable(b, t) })),
        approvalQueue: d.bookings.filter((b) => isInApprovalQueue(b)).sort((a, b) => a.createdAt - b.createdAt).map((b) => ({
          ...staffView(b), overdue: isApprovalOverdue(b, t, closed), businessMinutesWaiting: businessMinutesBetween(b.createdAt, t, closed),
        })),
      });
    }),
  },
  {
    method: 'GET', pattern: '/api/staff/bookings/:id', handler: (req) => guard(req, (_s, actor) => {
      const b = findBooking(req);
      if (!b) return err(404, 'NOT_FOUND');
      return json(200, { booking: staffView(b), events: eventsOf(b.bookingId), allowedActions: allowedActions(b, now(), actor) });
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/bookings', handler: (req) => guard(req, (s) => withIdempotency(req.idempotencyKey, () => {
      const src = (req.body as { source?: string } | null)?.source;
      if (!src || !['STAFF_LINE', 'STAFF_PHONE', 'STAFF_WALK_IN'].includes(src)) {
        return err(400, src ? 'INVALID_FIELD' : 'REQUIRED_FIELD', { fieldErrors: { source: src ? 'INVALID_FIELD' : 'REQUIRED_FIELD' } });
      }
      const r = createBookingCore(req.body, 'STAFF', s.staffId);
      if (!r.ok) return r.res;
      return json(201, { booking: staffView(r.booking), capacityWarning: r.capacityWarning, replayed: false });
    })),
  },
  {
    method: 'POST', pattern: '/api/staff/bookings/:id/confirmation',
    handler: (req) => mutate(req, (b, _s, _a, t) => {
      const c = checkConfirm(b, t);
      if (!c.ok) return { ok: false, res: domainErr(c.error) };
      return { ok: true, apply: () => { b.status.confirmation = 'CONFIRMED'; return { action: 'CONFIRMED' }; } };
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/bookings/:id/check-in',
    handler: (req) => mutate(req, (b, _s, _a, t) => {
      const c = checkCheckIn(b, t);
      if (!c.ok) return { ok: false, res: domainErr(c.error) };
      return { ok: true, apply: () => { b.status.arrival = 'CHECKED_IN'; return { action: 'CHECKED_IN' }; } };
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/bookings/:id/cancel',
    handler: (req) => mutate(req, (b, _s, _a, t) => {
      const c = checkCancel(b, t, (req.body as { reasonCode?: unknown }).reasonCode);
      if (!c.ok) return { ok: false, res: domainErr(c.error) };
      return { ok: true, apply: () => { b.status.lifecycle = 'CANCELLED'; return { action: 'CANCELLED', reasonCode: c.value.reason, noticeClass: c.value.noticeClass }; } };
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/bookings/:id/release',
    handler: (req) => mutate(req, (b, _s, _a, t) => {
      const c = checkRelease(b, t, (req.body as { reasonCode?: unknown }).reasonCode ?? null);
      if (!c.ok) return { ok: false, res: domainErr(c.error) };
      return { ok: true, apply: () => { b.status.lifecycle = 'RELEASED_NO_SHOW'; return { action: 'RELEASED_NO_SHOW', reasonCode: c.value.reason }; } };
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/bookings/:id/approval',
    handler: (req) => mutate(req, (b, _s, actor, t) => {
      const p = checkApprovalPermission(actor);
      if (!p.ok) return { ok: false, res: domainErr(p.error) };
      const c = checkApproval(b, t, (req.body as { decision?: unknown }).decision);
      if (!c.ok) return { ok: false, res: domainErr(c.error) };
      return {
        ok: true, apply: () => {
          if (c.value.decision === 'APPROVED') { b.status.approval = 'APPROVED'; return { action: 'APPROVED' }; }
          b.status.approval = 'REJECTED';
          b.status.lifecycle = 'CANCELLED';
          return { action: 'REJECTED', reasonCode: 'SHOP_REJECTED' };
        },
      };
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/bookings/:id/reschedule',
    handler: (req) => mutate(req, (b, _s, _a, t) => {
      const body = (req.body ?? {}) as { roomId: string; date: string; start: string; end: string };
      const d = db();
      const plan = planReschedule(b, body, { now: t, rooms: ROOMS, isClosedDate: isClosed(d), conflicts: { kind: 'none' } });
      if (!plan.ok) return { ok: false, res: domainErr(plan.error) };
      const conflicts = findConflicts(plan.value.next.slots, claimsOf(d).filter((c) => c.roomId === body.roomId), b.bookingId);
      if (conflicts.length) return { ok: false, res: err(409, 'SLOT_CONFLICT', { details: { conflictingSlots: conflicts.map((c) => timeOf(c.slotStart)) } }) };
      return {
        ok: true, apply: () => {
          const before = { roomId: b.roomId, date: b.localDate, start: timeOf(b.startsAt), end: timeOf(b.endsAt), approval: b.status.approval };
          b.roomId = plan.value.next.roomId;
          b.localDate = plan.value.next.localDate;
          b.startsAt = plan.value.next.startsAt;
          b.endsAt = plan.value.next.endsAt;
          b.status.approval = plan.value.approval;
          const after = { roomId: b.roomId, date: b.localDate, start: timeOf(b.startsAt), end: timeOf(b.endsAt), approval: b.status.approval };
          return { action: 'RESCHEDULED', noticeClass: plan.value.noticeClass, changes: { before, after } };
        },
      };
    }),
  },
  // ---- closed dates ----
  {
    method: 'GET', pattern: '/api/staff/closed-dates', handler: (req) => guard(req, () => {
      const d = db();
      return json(200, {
        closedDates: [...d.closedDates].sort((a, b) => a.date.localeCompare(b.date)).map((c) => {
          const by = d.staff.find((x) => x.staffId === c.createdBy);
          return { date: c.date, reason: c.reason, createdBy: { staffId: c.createdBy, displayName: by?.displayName ?? c.createdBy }, createdAt: toIso(c.createdAt) };
        }),
      });
    }),
  },
  {
    method: 'GET', pattern: '/api/staff/closed-dates/:date/impact', handler: (req) => guard(req, () => {
      const date = req.params['date'] ?? '';
      return json(200, { affectedBookings: db().bookings.filter((b) => b.localDate === date && b.status.lifecycle === 'ACTIVE').map((b) => staffView(b)) });
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/closed-dates', handler: (req) => guard(req, (s) => {
      const d = db();
      const { date, reason } = (req.body ?? {}) as { date?: string; reason?: string };
      if (!date) return err(400, 'REQUIRED_FIELD', { fieldErrors: { date: 'REQUIRED_FIELD' } });
      if (date < todayOf(now())) return err(422, 'PAST_TIME');
      if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) return err(422, 'CLOSED_SUNDAY');
      if (d.closedDates.some((c) => c.date === date)) return err(409, 'INVALID_STATE');
      const c = { date, reason: (reason ?? '').trim() || 'วันปิดพิเศษ', createdBy: s.staffId, createdAt: now() };
      d.closedDates.push(c);
      const affected = d.bookings.filter((b) => b.localDate === date && b.status.lifecycle === 'ACTIVE');
      if (affected.length) d.notifications.push({ notificationId: nextId(), type: 'CLOSED_DATE_IMPACT', createdAt: now(), readBy: [s.staffId], bookingId: null, ownerOnly: false, data: { localDate: date, affectedCount: affected.length } });
      save();
      return json(201, { closedDate: { date, reason: c.reason, createdBy: { staffId: s.staffId, displayName: s.displayName }, createdAt: toIso(c.createdAt) }, affectedBookings: affected.map((b) => staffView(b)) });
    }, true),
  },
  {
    method: 'DELETE', pattern: '/api/staff/closed-dates/:date', handler: (req) => guard(req, () => {
      const d = db();
      const date = req.params['date'] ?? '';
      const i = d.closedDates.findIndex((c) => c.date === date);
      if (i < 0) return err(404, 'NOT_FOUND');
      if (date < todayOf(now())) return err(422, 'PAST_TIME');
      d.closedDates.splice(i, 1);
      save();
      return json(200, { reopenedDate: date });
    }, true),
  },
  // ---- users (OWNER) ----
  {
    method: 'GET', pattern: '/api/staff/users', handler: (req) => guard(req, () => json(200, {
      users: db().staff.map(({ staffId, username, displayName, role, isActive }) => ({ staffId, username, displayName, role, isActive })),
    }), true),
  },
  {
    method: 'POST', pattern: '/api/staff/users', handler: (req) => guard(req, () => {
      const d = db();
      const { username = '', displayName = '', temporaryPassword = '' } = (req.body ?? {}) as Record<string, string>;
      const fe: Record<string, string> = {};
      if (!displayName.trim()) fe['displayName'] = 'REQUIRED_FIELD';
      else if (displayName.length > 60) fe['displayName'] = 'INVALID_FIELD';
      if (!username) fe['username'] = 'REQUIRED_FIELD';
      else if (!/^[a-z0-9._-]{3,32}$/.test(username)) fe['username'] = 'INVALID_FIELD';
      if (!temporaryPassword) fe['temporaryPassword'] = 'REQUIRED_FIELD';
      else if (temporaryPassword.length < 10) fe['temporaryPassword'] = 'INVALID_FIELD';
      if (Object.keys(fe).length) return err(400, Object.values(fe)[0] as 'INVALID_FIELD', { fieldErrors: fe });
      if (d.staff.some((x) => x.username === username)) return err(400, 'INVALID_FIELD', { fieldErrors: { username: 'INVALID_FIELD' }, details: { reason: 'TAKEN' } });
      const u: MockStaff = { staffId: `s${nextId()}`, username, displayName: displayName.trim(), role: 'STAFF', password: temporaryPassword, isActive: true, mustChangePassword: true };
      d.staff.push(u);
      save();
      return json(201, { user: { staffId: u.staffId, username, displayName: u.displayName, role: u.role, isActive: true } });
    }, true),
  },
  {
    method: 'PATCH', pattern: '/api/staff/users/:id', handler: (req) => guard(req, (me) => {
      const d = db();
      const u = d.staff.find((x) => x.staffId === req.params['id']);
      if (!u) return err(404, 'NOT_FOUND');
      const body = (req.body ?? {}) as { displayName?: string; isActive?: boolean; temporaryPassword?: string };
      if (body.isActive === false && u.staffId === me.staffId) return err(409, 'INVALID_STATE');
      if (body.displayName !== undefined) {
        if (!body.displayName.trim()) return err(400, 'REQUIRED_FIELD', { fieldErrors: { displayName: 'REQUIRED_FIELD' } });
        if (body.displayName.length > 60) return err(400, 'INVALID_FIELD', { fieldErrors: { displayName: 'INVALID_FIELD' } });
        u.displayName = body.displayName.trim();
      }
      if (body.isActive !== undefined) u.isActive = body.isActive;
      if (body.temporaryPassword !== undefined) {
        if (body.temporaryPassword.length < 10) return err(400, 'INVALID_FIELD', { fieldErrors: { temporaryPassword: 'INVALID_FIELD' } });
        u.password = body.temporaryPassword;
        u.mustChangePassword = true;
      }
      save();
      return json(200, { user: { staffId: u.staffId, username: u.username, displayName: u.displayName, role: u.role, isActive: u.isActive } });
    }, true),
  },
];

export { unreadFor, guard };
