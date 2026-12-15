// DEV-ONLY MOCK: notification + push routes (§2.9.5). Push delivery is simulated (no real push service).
import { toIso } from '../../../domain/index.ts';
import { db, nextId, now, save } from './db.ts';
import { guard, unreadFor } from './staff.ts';
import { err, json, type MockRoute } from './util.ts';

export const notificationRoutes: MockRoute[] = [
  {
    method: 'GET', pattern: '/api/staff/notifications', handler: (req) => guard(req, (s) => {
      const d = db();
      const limit = Math.min(Math.max(Number(req.query.get('limit') ?? 20), 1), 50);
      const cursor = Number(req.query.get('cursor') ?? 0) || Infinity;
      const visible = d.notifications
        .filter((n) => (!n.ownerOnly || s.role === 'OWNER') && n.notificationId < cursor)
        .sort((a, b) => b.notificationId - a.notificationId);
      const page = visible.slice(0, limit);
      const u = unreadFor(s);
      return json(200, {
        items: page.map((n) => {
          const b = n.bookingId ? d.bookings.find((x) => x.bookingId === n.bookingId) : null;
          return {
            notificationId: n.notificationId, type: n.type, createdAt: toIso(n.createdAt), read: n.readBy.includes(s.staffId),
            bookingId: n.bookingId, data: n.data, customerName: b?.customerName ?? null, actorDisplayName: null,
          };
        }),
        nextCursor: visible.length > limit ? page[page.length - 1]?.notificationId ?? null : null,
        unreadCount: u.count,
        unreadCapped: u.capped,
      });
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/notifications/read', handler: (req) => guard(req, (s) => {
      const d = db();
      const body = (req.body ?? {}) as { ids?: number[]; all?: boolean; upToId?: number };
      for (const n of d.notifications) {
        const hit = body.all ? n.notificationId <= (body.upToId ?? 0) : (body.ids ?? []).includes(n.notificationId);
        if (hit && !n.readBy.includes(s.staffId)) n.readBy.push(s.staffId);
      }
      save();
      const u = unreadFor(s);
      return json(200, { unreadCount: u.count, unreadCapped: u.capped });
    }),
  },
  {
    method: 'GET', pattern: '/api/staff/notifications/unread-count', handler: (req) => guard(req, (s) => {
      const u = unreadFor(s);
      const latest = db().notifications.reduce((m, n) => Math.max(m, n.notificationId), 0);
      return json(200, { unreadCount: u.count, unreadCapped: u.capped, latestId: latest || null });
    }),
  },
  { method: 'GET', pattern: '/api/staff/push/vapid-public-key', handler: (req) => guard(req, () => json(200, { enabled: false, publicKey: null })) },
  {
    method: 'GET', pattern: '/api/staff/push/subscriptions', handler: (req) => guard(req, (s) => {
      const ep = req.query.get('endpoint');
      return json(200, {
        devices: db().devices.filter((x) => x.staffId === s.staffId).map((x) => ({
          subscriptionId: x.subscriptionId, uaLabel: x.uaLabel, createdAt: toIso(x.createdAt), lastSuccessAt: null, failureCount: 0, isThisDevice: ep === x.endpoint,
        })),
      });
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/push/subscriptions', handler: (req) => guard(req, (s) => {
      const body = (req.body ?? {}) as { endpoint?: string; uaLabel?: string };
      if (!body.endpoint) return err(400, 'INVALID_FIELD', { fieldErrors: { endpoint: 'INVALID_FIELD' } });
      const d = db();
      d.devices = d.devices.filter((x) => x.endpoint !== body.endpoint);
      const id = nextId();
      d.devices.push({ subscriptionId: id, staffId: s.staffId, endpoint: body.endpoint, uaLabel: body.uaLabel ?? null, createdAt: now() });
      save();
      return json(201, { subscriptionId: id });
    }),
  },
  {
    method: 'DELETE', pattern: '/api/staff/push/subscriptions', handler: (req) => guard(req, (s) => {
      const d = db();
      const ep = (req.body as { endpoint?: string } | null)?.endpoint;
      const before = d.devices.length;
      d.devices = d.devices.filter((x) => !(x.endpoint === ep && x.staffId === s.staffId));
      save();
      return before === d.devices.length ? err(404, 'NOT_FOUND') : { status: 204 };
    }),
  },
  {
    method: 'POST', pattern: '/api/staff/push/test', handler: (req) => guard(req, (s) => json(200, {
      results: db().devices.filter((x) => x.staffId === s.staffId).map((x) => ({ subscriptionId: x.subscriptionId, uaLabel: x.uaLabel, outcome: 'SENT', status: 201 })),
    })),
  },
];
