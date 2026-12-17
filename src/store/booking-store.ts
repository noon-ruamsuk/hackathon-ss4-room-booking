// Durable Object `BookingStore` (one instance, name 'main'): the composition root (docs/domain-contract.md §2.1,
// §2.7, §2.9.6). It runs migrations in blockConcurrencyWhile, wires services + feature flags + clock + faults,
// exposes one RPC method per use case, and runs the notification sweep from alarm().
import { DurableObject } from 'cloudflare:workers';
import type {
  ActivityResponse, BookingDetailResponse, ClosedDateView, CreateClosedDateResponse, ListAuditResponse,
  ListNotificationsResponse, ListPushSubscriptionsResponse, MarkReadResponse, MetaResponse, PublicScheduleResult, PushPreferencesView, PushTestResponse,
  CustomerSuggestion, ReopenClosedDateResponse, SessionUser, StaffBookingView, StaffScheduleResponse, StaffUserView,
  UnreadCountResponse, VapidKeyResponse, WorkQueuesResponse,
} from '../contracts/api-types.ts';
import { DomainException, type DomainError } from '../domain/errors.ts';
import { nextSweepAt } from '../domain/notifications.ts';
import { fromIso, toIso } from '../domain/time.ts';
import { checkInvariants } from '../data/invariants.ts';
import { migrate } from '../data/migrate.ts';
import { countBookings } from '../data/repos/bookings.ts';
import { getMeta, setMeta } from '../data/repos/meta.ts';
import { countPendingPush } from '../data/repos/notifications.ts';
import { getStaff, type StaffRecord } from '../data/repos/staff.ts';
import { wipeAllData } from '../data/reset.ts';
import { inReadTransaction, inWriteTransaction } from '../data/transaction.ts';
import {
  actorOf, changePassword, createUser, ensureDemoStaff, ensureOwner, listAuditEvents, listUsers, login, logout,
  OWNER_STAFF_ID, resolveSession, toSessionUser, updateUser, type SessionPolicy,
} from '../services/accounts.ts';
import { createBooking, hashPayload, mutateBooking, type BookingOperation, type CreateBookingResult, type MutationResult } from '../services/bookings.ts';
import { createFixedClock, type Clock, type FixedClock } from '../services/clock.ts';
import { reopenClosedDate, setClosedDate } from '../services/closed-dates.ts';
import { cryptoRandom, type CoreExtensions, type ServiceDeps, type Viewer } from '../services/deps.ts';
import { createEventBus } from '../services/events.ts';
import { createFaults, isFaultPoint, noFaults, type Faults } from '../services/faults.ts';
import { createConsoleLogger, type Logger } from '../services/log.ts';
import {
  createSubscription, deleteSubscription, deleteSubscriptionOfViewer, drainPush, getPushPreferences, listDevices, listNotifications,
  markRead, registerNotifications, runSweep, sendTestPush, setPushPreference, unreadWithLatest, type DrainState, type PushGateway,
} from '../services/notifications/index.ts';
import {
  getBookingDetail, getClosedDateImpact, getMeta as getMetaView, getPublicSchedule, getStaffSchedule, getWorkQueues,
  listClosedDates, lookupBooking, searchCustomers,
} from '../services/queries.ts';
import { enforceRateLimit } from '../services/rate-limit.ts';
import { exportActivity, getActivity } from '../services/activity.ts';
import type { ActivityQueryInput } from '../domain/activity.ts';
import { seedDemoData } from '../services/seed-demo.ts';
import { createLiveHub, parseLiveClaim, type LiveHub } from './live-hub.ts';
import { createWebPushGateway } from '../infra/web-push/gateway.ts';
import type { AppEnv } from './env.ts';
import type { FeatureFlags, RequestMeta, RpcResult, SessionClaim } from './rpc-types.ts';

const TEST_CLOCK_KEY = 'test.clockNow';
const FIRST_ALARM_DELAY_MS = 60_000;

type Staffed<T> = (staff: StaffRecord, viewer: Viewer, now: number) => T | Promise<T>;

export class BookingStore extends DurableObject<AppEnv> {
  private readonly testMode: boolean;
  private readonly notificationsOn: boolean;
  private readonly activityOn: boolean;
  private pushFlagOn: boolean;
  private readonly faults: Faults;
  private readonly log: Logger;
  private readonly clock: Clock;
  private readonly deps: ServiceDeps;
  private testClock: FixedClock | null = null;
  private gateway: PushGateway | null = null;
  private readonly drainState: DrainState = { running: false };
  private readonly liveOn: boolean;
  private live: LiveHub | null = null;
  /** Set by the domain-event hook inside a write; the live channel is told once the RPC has finished. */
  private liveDirty = false;

  constructor(ctx: DurableObjectState, env: AppEnv) {
    super(ctx, env);
    this.testMode = env.APP_TEST_MODE === '1';
    this.notificationsOn = env.FEATURE_NOTIFICATIONS === '1';
    this.pushFlagOn = this.notificationsOn && env.FEATURE_PUSH === '1';
    this.liveOn = env.FEATURE_LIVE === '1';
    this.activityOn = env.FEATURE_ACTIVITY_LOG === '1';
    this.faults = this.testMode ? createFaults() : noFaults;
    this.log = createConsoleLogger({ component: 'store' });
    this.clock = { now: () => (this.testClock ? this.testClock.now() : Date.now()) };
    const extensions: CoreExtensions = {};
    const events = createEventBus();
    this.deps = { storage: ctx.storage, clock: this.clock, faults: this.faults, events, log: this.log, random: cryptoRandom, extensions };

    if (this.pushFlagOn && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT) {
      this.gateway = createWebPushGateway({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT });
    } else if (this.pushFlagOn) {
      this.log.log('warn', 'push_disabled', { reason: 'VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT not set' });
    }
    if (this.notificationsOn) registerNotifications(events, extensions, () => this.pushActive());
    if (this.liveOn) {
      this.live = createLiveHub(ctx, (a, nowSeconds) => a.exp > nowSeconds && this.sessionValid(a.staffId, a.sessionVersion));
      events.register(() => {
        this.liveDirty = true;
      });
    }

    void ctx.blockConcurrencyWhile(() => this.init());
  }

  private async init(): Promise<void> {
    const version = migrate(this.ctx.storage);
    if (this.testMode) {
      const pinned = inReadTransaction(this.ctx.storage, (sql) => getMeta(sql, TEST_CLOCK_KEY));
      if (pinned) this.testClock = createFixedClock(pinned);
    }
    const now = this.seedNow();
    await ensureOwner(this.deps, this.env.OWNER_USERNAME, this.env.OWNER_INITIAL_PASSWORD, now);
    if (this.env.SEED_DEMO_STAFF === '1') await ensureDemoStaff(this.deps, this.env.DEMO_STAFF_PASSWORD, now);
    if (this.env.SEED_DEMO_DATA === '1' && inReadTransaction(this.ctx.storage, (sql) => countBookings(sql)) === 0) {
      seedDemoData(this.deps, now, OWNER_STAFF_ID);
    }
    if (this.notificationsOn && (await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + FIRST_ALARM_DELAY_MS);
    }
    this.log.log('info', 'store_ready', { schemaVersion: version, testMode: this.testMode, notifications: this.notificationsOn, push: this.pushActive() });
  }

  /** SEED_NOW pins demo seed dates; otherwise the clock. */
  private seedNow(): number {
    const pinned = this.env.SEED_NOW;
    if (pinned) {
      try {
        return fromIso(pinned);
      } catch {
        this.log.log('warn', 'seed_now_invalid', {});
      }
    }
    return this.clock.now();
  }

  private pushActive(): boolean {
    return this.pushFlagOn && this.gateway !== null;
  }

  private features(): FeatureFlags {
    return { notifications: this.notificationsOn, push: this.pushActive(), live: this.liveOn, activityLog: this.activityOn };
  }

  private sessionValid(staffId: string, sessionVersion: number): boolean {
    try {
      inReadTransaction(this.ctx.storage, (sql) => resolveSession(sql, { staffId, sessionVersion }));
      return true;
    } catch {
      return false;
    }
  }

  /** Tells open staff pages that data changed (after the write has committed). */
  private flushLive(): void {
    if (!this.liveDirty) return;
    this.liveDirty = false;
    this.live?.notify();
  }

  private markLive = (): void => {
    this.liveDirty = true;
  };

  private endLiveSessions = (): void => {
    this.live?.revalidate();
  };

  /** H15: the Worker's receive time, unless a test clock is pinned. */
  private resolveNow(receivedAt: number): number {
    return this.testClock ? this.testClock.now() : receivedAt;
  }

  // -------------------------------------------------------------------------------------------
  // RPC plumbing
  // -------------------------------------------------------------------------------------------

  private async run<T>(meta: Pick<RequestMeta, 'receivedAt' | 'requestId'>, fn: (now: number) => T | Promise<T>, after?: () => void): Promise<RpcResult<T>> {
    const now = this.resolveNow(meta.receivedAt);
    const serverNow = toIso(now);
    try {
      const value = await fn(now);
      after?.();
      return { ok: true, value, serverNow };
    } catch (err) {
      if (err instanceof DomainException) return { ok: false, error: err.error, serverNow };
      this.log.log('error', 'rpc_failed', { requestId: meta.requestId, error: err });
      const error: DomainError = { code: 'SERVER_ERROR', details: { retryable: false } };
      return { ok: false, error, serverNow };
    } finally {
      // A rolled-back write may leave the flag set; the extra "changed" only makes pages refetch.
      this.flushLive();
    }
  }

  private staff<T>(claim: SessionClaim | null, meta: RequestMeta, policy: SessionPolicy, fn: Staffed<T>, after?: () => void): Promise<RpcResult<T>> {
    return this.run(meta, (now) => {
      const s = inReadTransaction(this.ctx.storage, (sql) => resolveSession(sql, claim, policy));
      return fn(s, { staffId: s.staffId, role: s.role }, now);
    }, after);
  }

  private requireActivity(): void {
    if (!this.activityOn) throw new DomainException({ code: 'NOT_FOUND' });
  }

  private requireNotifications(): void {
    if (!this.notificationsOn) throw new DomainException({ code: 'NOT_FOUND' });
  }

  private requirePush(): PushGateway {
    this.requireNotifications();
    if (!this.pushActive() || !this.gateway) throw new DomainException({ code: 'NOT_FOUND' });
    return this.gateway;
  }

  /** After a write: send pending pushes without delaying the response (waitUntil, §2.9.6). */
  private kickPush = (): void => {
    if (!this.pushActive() || !this.gateway) return;
    if (inReadTransaction(this.ctx.storage, (sql) => countPendingPush(sql)) === 0) return;
    this.ctx.waitUntil(this.drain());
  };

  private drain() {
    const gateway = this.gateway;
    if (!gateway) return Promise.resolve({ fetches: 0, done: 0, skipped: 0, leftPending: false });
    return drainPush({ storage: this.ctx.storage, clock: this.clock, log: this.log, gateway }, this.drainState);
  }

  // -------------------------------------------------------------------------------------------
  // Public
  // -------------------------------------------------------------------------------------------

  async getMeta(meta: RequestMeta): Promise<RpcResult<Omit<MetaResponse, 'serverNow'>>> {
    return this.run(meta, (now) => getMetaView(this.deps, now));
  }

  async getPublicSchedule(meta: RequestMeta, date: string | undefined): Promise<RpcResult<PublicScheduleResult>> {
    return this.run(meta, () => getPublicSchedule(this.deps, date));
  }

  async createPublicBooking(meta: RequestMeta, idempotencyKey: string, body: unknown): Promise<RpcResult<CreateBookingResult>> {
    const payloadHash = await hashPayload(body);
    return this.run(meta, (now) => {
      enforceRateLimit(this.deps, 'publicCreate', meta.ip, now);
      return createBooking(this.deps, { actor: { kind: 'CUSTOMER_WEB' }, idempotencyKey, payloadHash, body, receivedAt: now });
    }, this.kickPush);
  }

  async lookupBooking(meta: RequestMeta, body: unknown): Promise<RpcResult<StaffBookingView>> {
    return this.run(meta, (now) => {
      enforceRateLimit(this.deps, 'publicLookup', meta.ip, now);
      return lookupBooking(this.deps, body);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Session + accounts
  // -------------------------------------------------------------------------------------------

  async login(meta: RequestMeta, body: unknown): Promise<RpcResult<{ user: SessionUser; sessionVersion: number; features: FeatureFlags }>> {
    return this.run(meta, async (now) => ({ ...(await login(this.deps, { body, ip: meta.ip, now })), features: this.features() }));
  }

  async getSession(claim: SessionClaim | null, meta: RequestMeta): Promise<RpcResult<{ user: SessionUser; features: FeatureFlags }>> {
    return this.staff(claim, meta, { allowMustChange: true }, (s) => ({ user: toSessionUser(s), features: this.features() }));
  }

  async logout(claim: SessionClaim | null, meta: RequestMeta): Promise<RpcResult<null>> {
    return this.staff(claim, meta, { allowMustChange: true }, (s, _v, now) => {
      logout(this.deps, s, meta.ip, now);
      return null;
    }, this.endLiveSessions);
  }

  async changePassword(claim: SessionClaim | null, meta: RequestMeta, body: unknown): Promise<RpcResult<{ user: SessionUser; sessionVersion: number }>> {
    return this.staff(claim, meta, { allowMustChange: true }, (s, _v, now) => changePassword(this.deps, s, body, meta.ip, now), this.endLiveSessions);
  }

  async listUsers(claim: SessionClaim | null, meta: RequestMeta): Promise<RpcResult<StaffUserView[]>> {
    return this.staff(claim, meta, { ownerOnly: true }, () => listUsers(this.deps));
  }

  async createUser(claim: SessionClaim | null, meta: RequestMeta, body: unknown): Promise<RpcResult<StaffUserView>> {
    return this.staff(claim, meta, { ownerOnly: true }, (s, _v, now) => createUser(this.deps, s, body, meta.ip, now));
  }

  async updateUser(claim: SessionClaim | null, meta: RequestMeta, staffId: string, body: unknown): Promise<RpcResult<StaffUserView>> {
    return this.staff(claim, meta, { ownerOnly: true }, (s, _v, now) => updateUser(this.deps, s, staffId, body, meta.ip, now), this.endLiveSessions);
  }

  async listAudit(claim: SessionClaim | null, meta: RequestMeta, query: { before?: string; limit?: string }): Promise<RpcResult<Omit<ListAuditResponse, 'serverNow'>>> {
    return this.staff(claim, meta, { ownerOnly: true }, () => listAuditEvents(this.deps, query));
  }

  // -------------------------------------------------------------------------------------------
  // Staff bookings
  // -------------------------------------------------------------------------------------------

  async getStaffSchedule(claim: SessionClaim | null, meta: RequestMeta, date: string | undefined): Promise<RpcResult<Omit<StaffScheduleResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, (_s, viewer, now) => getStaffSchedule(this.deps, viewer, date, now));
  }

  async getWorkQueues(claim: SessionClaim | null, meta: RequestMeta): Promise<RpcResult<Omit<WorkQueuesResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, (s, _v, now) => getWorkQueues(this.deps, actorOf(s), now));
  }

  async searchCustomers(claim: SessionClaim | null, meta: RequestMeta, q: string | undefined): Promise<RpcResult<{ customers: CustomerSuggestion[] }>> {
    return this.staff(claim, meta, {}, () => ({ customers: searchCustomers(this.deps, q) }));
  }

  // Activity log (feature: activity log). Any staff may read; only the owner may export (the CSV has phones).
  async getActivity(claim: SessionClaim | null, meta: RequestMeta, query: ActivityQueryInput): Promise<RpcResult<Omit<ActivityResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, (_s, _v, now) => {
      this.requireActivity();
      return getActivity(this.deps, query, now);
    });
  }

  async exportActivity(claim: SessionClaim | null, meta: RequestMeta, query: ActivityQueryInput): Promise<RpcResult<{ filename: string; body: string }>> {
    return this.staff(claim, meta, { ownerOnly: true }, (_s, _v, now) => {
      this.requireActivity();
      return exportActivity(this.deps, query, now);
    });
  }

  async getBookingDetail(claim: SessionClaim | null, meta: RequestMeta, bookingId: number): Promise<RpcResult<Omit<BookingDetailResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, (s, _v, now) => getBookingDetail(this.deps, actorOf(s), bookingId, now));
  }

  async createStaffBooking(claim: SessionClaim | null, meta: RequestMeta, idempotencyKey: string, body: unknown): Promise<RpcResult<CreateBookingResult>> {
    const payloadHash = await hashPayload(body);
    return this.staff(claim, meta, {}, (s, _v, now) =>
      createBooking(this.deps, { actor: actorOf(s), idempotencyKey, payloadHash, body, receivedAt: now }), this.kickPush);
  }

  /** `idempotencyKey` is optional on these routes (§2.6); when sent, a resend replays the first answer. */
  async mutateBooking(claim: SessionClaim | null, meta: RequestMeta, op: BookingOperation, bookingId: number, body: unknown, idempotencyKey: string | null = null): Promise<RpcResult<MutationResult>> {
    const request = idempotencyKey === null ? null : { key: idempotencyKey, payloadHash: await hashPayload(body) };
    return this.staff(claim, meta, {}, (s, _v, now) => mutateBooking(this.deps, op, { actor: actorOf(s), bookingId, body, receivedAt: now, request }), this.kickPush);
  }

  // -------------------------------------------------------------------------------------------
  // Closed dates
  // -------------------------------------------------------------------------------------------

  async listClosedDates(claim: SessionClaim | null, meta: RequestMeta, from: string | undefined, to: string | undefined): Promise<RpcResult<ClosedDateView[]>> {
    return this.staff(claim, meta, {}, () => listClosedDates(this.deps, from, to));
  }

  async getClosedDateImpact(claim: SessionClaim | null, meta: RequestMeta, date: string): Promise<RpcResult<StaffBookingView[]>> {
    return this.staff(claim, meta, {}, () => getClosedDateImpact(this.deps, date));
  }

  async setClosedDate(claim: SessionClaim | null, meta: RequestMeta, body: unknown): Promise<RpcResult<Omit<CreateClosedDateResponse, 'serverNow'>>> {
    return this.staff(claim, meta, { ownerOnly: true }, (s, _v, now) => setClosedDate(this.deps, actorOf(s), body, now), this.kickPush);
  }

  async reopenClosedDate(claim: SessionClaim | null, meta: RequestMeta, date: string): Promise<RpcResult<Omit<ReopenClosedDateResponse, 'serverNow'>>> {
    return this.staff(claim, meta, { ownerOnly: true }, (s, _v, now) => ({ reopenedDate: reopenClosedDate(this.deps, actorOf(s), date, now) }));
  }

  // -------------------------------------------------------------------------------------------
  // Notifications (FEATURE_NOTIFICATIONS) and push (FEATURE_PUSH + VAPID secrets)
  // -------------------------------------------------------------------------------------------

  async listNotifications(claim: SessionClaim | null, meta: RequestMeta, query: { cursor?: string; limit?: string }): Promise<RpcResult<Omit<ListNotificationsResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, (_s, viewer) => {
      this.requireNotifications();
      return inReadTransaction(this.ctx.storage, (sql) => listNotifications(sql, viewer, query));
    });
  }

  async markNotificationsRead(claim: SessionClaim | null, meta: RequestMeta, body: unknown): Promise<RpcResult<Omit<MarkReadResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, (_s, viewer, now) => {
      this.requireNotifications();
      return inWriteTransaction(this.ctx.storage, (sql) => markRead(sql, viewer, body, now));
    }, this.markLive);
  }

  async getUnreadCount(claim: SessionClaim | null, meta: RequestMeta): Promise<RpcResult<Omit<UnreadCountResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, (_s, viewer) => {
      this.requireNotifications();
      return inReadTransaction(this.ctx.storage, (sql) => unreadWithLatest(sql, viewer));
    });
  }

  async getVapidKey(claim: SessionClaim | null, meta: RequestMeta): Promise<RpcResult<Omit<VapidKeyResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, () => {
      this.requireNotifications();
      const on = this.pushActive() && this.gateway !== null;
      return { enabled: on, publicKey: on && this.gateway ? this.gateway.vapidPublicKey : null };
    });
  }

  async listPushDevices(claim: SessionClaim | null, meta: RequestMeta, endpoint: string | null): Promise<RpcResult<Omit<ListPushSubscriptionsResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, (_s, viewer) => {
      this.requirePush();
      return { devices: inReadTransaction(this.ctx.storage, (sql) => listDevices(sql, viewer, endpoint)) };
    });
  }

  async createPushSubscription(claim: SessionClaim | null, meta: RequestMeta, body: unknown): Promise<RpcResult<{ subscriptionId: number }>> {
    return this.staff(claim, meta, {}, (_s, viewer, now) => {
      const gateway = this.requirePush();
      return { subscriptionId: inWriteTransaction(this.ctx.storage, (sql) => createSubscription(sql, viewer, body, gateway.vapidPublicKey, now)) };
    });
  }

  async deletePushSubscription(claim: SessionClaim | null, meta: RequestMeta, body: unknown): Promise<RpcResult<null>> {
    return this.staff(claim, meta, {}, (_s, viewer) => {
      this.requirePush();
      inWriteTransaction(this.ctx.storage, (sql) => deleteSubscription(sql, viewer, body));
      return null;
    });
  }

  async deletePushSubscriptionById(claim: SessionClaim | null, meta: RequestMeta, subscriptionId: string): Promise<RpcResult<null>> {
    return this.staff(claim, meta, {}, (_s, viewer) => {
      this.requirePush();
      inWriteTransaction(this.ctx.storage, (sql) => deleteSubscriptionOfViewer(sql, viewer, subscriptionId));
      return null;
    });
  }

  async getPushPreferences(claim: SessionClaim | null, meta: RequestMeta): Promise<RpcResult<PushPreferencesView>> {
    return this.staff(claim, meta, {}, (_s, viewer) => {
      this.requireNotifications();
      return inReadTransaction(this.ctx.storage, (sql) => getPushPreferences(sql, viewer));
    });
  }

  async setPushPreference(claim: SessionClaim | null, meta: RequestMeta, body: unknown): Promise<RpcResult<PushPreferencesView>> {
    return this.staff(claim, meta, {}, (_s, viewer, now) => {
      this.requireNotifications();
      return inWriteTransaction(this.ctx.storage, (sql) => setPushPreference(sql, viewer, body, now));
    });
  }

  async sendTestPush(claim: SessionClaim | null, meta: RequestMeta): Promise<RpcResult<Omit<PushTestResponse, 'serverNow'>>> {
    return this.staff(claim, meta, {}, async (_s, viewer, now) => {
      const gateway = this.requirePush();
      enforceRateLimit(this.deps, 'pushTest', viewer.staffId, now);
      return { results: await sendTestPush({ storage: this.ctx.storage, clock: this.clock, log: this.log, gateway }, viewer) };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Alarm: notification sweep (§2.9.6)
  // -------------------------------------------------------------------------------------------

  /** Live channel upgrade, forwarded by the Worker route GET /api/staff/live after it checked the cookie and Origin. */
  override async fetch(request: Request): Promise<Response> {
    if (!this.live || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 404 });
    const claim = parseLiveClaim(request.headers.get('X-Live-Claim'));
    if (!claim || claim.exp <= Math.floor(Date.now() / 1000) || !this.sessionValid(claim.staffId, claim.sessionVersion)) {
      return new Response(null, { status: 401 });
    }
    return this.live.accept(claim);
  }

  override async webSocketMessage(): Promise<void> {
    // Clients only send 'ping', which the runtime answers itself. Anything else is ignored.
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // Already closed.
    }
  }

  override async alarm(): Promise<void> {
    try {
      if (this.notificationsOn) await this.sweep(this.clock.now());
    } finally {
      if (this.notificationsOn) await this.ctx.storage.setAlarm(nextSweepAt(this.clock.now()));
    }
  }

  private async sweep(now: number) {
    const report = runSweep(this.ctx.storage, now, this.pushActive());
    if (report.created > 0) this.live?.notify();
    const push = await this.drain();
    this.log.log('info', 'sweep_done', { created: report.created, staleSkipped: report.staleSkipped, cleanup: report.cleanup, push });
    return { ...report, push };
  }

  // -------------------------------------------------------------------------------------------
  // Test mode only (APP_TEST_MODE = 1). The Worker also hides /api/__test__/* in production (OP-04);
  // these methods refuse on their own as a second layer.
  // -------------------------------------------------------------------------------------------

  private requireTestMode(): void {
    if (!this.testMode) throw new DomainException({ code: 'NOT_FOUND' });
  }

  async testReset(meta: RequestMeta, body: { now?: unknown; scenario?: unknown }): Promise<RpcResult<null>> {
    return this.run(meta, async () => {
      this.requireTestMode();
      if (typeof body.now !== 'string') throw new DomainException({ code: 'REQUIRED_FIELD', details: { field: 'now' } });
      const at = fromIso(body.now);
      inWriteTransaction(this.ctx.storage, (sql) => {
        wipeAllData(sql);
        setMeta(sql, TEST_CLOCK_KEY, toIso(at));
      });
      this.testClock = createFixedClock(at);
      this.faults.arm(null);
      await ensureOwner(this.deps, this.env.OWNER_USERNAME, this.env.OWNER_INITIAL_PASSWORD, at, false);
      if (body.scenario === 'demo') {
        await ensureDemoStaff(this.deps, this.env.DEMO_STAFF_PASSWORD, at);
        seedDemoData(this.deps, at, OWNER_STAFF_ID);
      }
      return null;
    });
  }

  async testSetClock(meta: RequestMeta, body: { now?: unknown }): Promise<RpcResult<null>> {
    return this.run(meta, () => {
      this.requireTestMode();
      if (typeof body.now !== 'string') throw new DomainException({ code: 'REQUIRED_FIELD', details: { field: 'now' } });
      const at = fromIso(body.now);
      this.testClock = createFixedClock(at);
      inWriteTransaction(this.ctx.storage, (sql) => setMeta(sql, TEST_CLOCK_KEY, toIso(at)));
      return null;
    });
  }

  async testSetFault(meta: RequestMeta, body: { point?: unknown }): Promise<RpcResult<null>> {
    return this.run(meta, () => {
      this.requireTestMode();
      if (body.point !== null && !isFaultPoint(body.point)) throw new DomainException({ code: 'INVALID_FIELD', details: { field: 'point' } });
      this.faults.arm(body.point);
      return null;
    });
  }

  async testSweep(meta: RequestMeta, body: { now?: unknown }): Promise<RpcResult<null>> {
    return this.run(meta, async (now) => {
      this.requireTestMode();
      const at = typeof body.now === 'string' ? fromIso(body.now) : now;
      await this.sweep(at);
      return null;
    });
  }

  // Direct hooks for vitest `runInDurableObject` (not routed by the Worker).

  /** Replaces the push gateway (fake in tests) and turns push on. Test mode only. */
  setPushGatewayForTest(gateway: PushGateway | null): void {
    this.requireTestMode();
    this.gateway = gateway;
    this.pushFlagOn = gateway !== null && this.notificationsOn;
  }

  async drainForTest(): Promise<Awaited<ReturnType<BookingStore['drain']>>> {
    this.requireTestMode();
    return this.drain();
  }

  invariantProblems(): string[] {
    return inReadTransaction(this.ctx.storage, (sql) => checkInvariants(sql));
  }

  staffForTest(staffId: string): StaffRecord | null {
    this.requireTestMode();
    return inReadTransaction(this.ctx.storage, (sql) => getStaff(sql, staffId));
  }
}
