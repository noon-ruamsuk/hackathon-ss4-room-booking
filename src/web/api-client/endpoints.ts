// Typed API calls, one per route in contracts/api-types.ts. Pages call these; never fetch() directly.
import type {
  ApprovalRequest, BookingDetailResponse, BookingLookupRequest, CustomerSearchResponse, BookingLookupResponse, BookingMutationResponse,
  CancelRequest, ChangePasswordRequest, ClosedDateImpactResponse, CreateClosedDateRequest, CreateClosedDateResponse,
  CreatePublicBookingRequest, CreatePublicBookingResponse, CreatePushSubscriptionRequest, CreatePushSubscriptionResponse,
  CreateStaffBookingRequest, CreateStaffBookingResponse, CreateUserRequest, ListClosedDatesResponse,
  ListNotificationsResponse, ListPushSubscriptionsResponse, ListUsersResponse, LoginRequest, MarkReadRequest,
  MarkReadResponse, MetaResponse, PublicScheduleResponse, PushPreferencesResponse, PushTestResponse, UpdatePushPreferenceRequest, ReleaseRequest, ReopenClosedDateResponse,
  RescheduleRequest, SessionResponse, StaffScheduleResponse, UnreadCountResponse, UpdateUserRequest, UserResponse,
  VapidKeyResponse, VersionedRequest, WorkQueuesResponse,
} from '../../contracts/api-types.ts';
import { api } from './http.ts';

const enc = encodeURIComponent;

export const publicApi = {
  meta: () => api.get<MetaResponse>('/api/public/meta'),
  schedule: (date: string) => api.get<PublicScheduleResponse>(`/api/public/schedule?date=${enc(date)}`),
  createBooking: (body: CreatePublicBookingRequest, idempotencyKey: string) =>
    api.post<CreatePublicBookingResponse>('/api/public/bookings', body, { idempotencyKey }),
  lookup: (body: BookingLookupRequest) => api.post<BookingLookupResponse>('/api/public/bookings/lookup', body),
};

export const sessionApi = {
  get: () => api.get<SessionResponse>('/api/staff/session', { allow401: true }),
  login: (body: LoginRequest) => api.post<SessionResponse>('/api/staff/session', body, { allow401: true }),
  logout: () => api.del<void>('/api/staff/session', undefined, { allow401: true }),
  changePassword: (body: ChangePasswordRequest) => api.post<void>('/api/staff/me/password', body, { allow401: true }),
};

export const staffApi = {
  schedule: (date: string) => api.get<StaffScheduleResponse>(`/api/staff/schedule?date=${enc(date)}`),
  queues: () => api.get<WorkQueuesResponse>('/api/staff/queues'),
  booking: (id: number) => api.get<BookingDetailResponse>(`/api/staff/bookings/${id}`),
  customers: (q: string) => api.get<CustomerSearchResponse>(`/api/staff/customers?q=${enc(q)}`),
  createBooking: (body: CreateStaffBookingRequest, idempotencyKey: string) =>
    api.post<CreateStaffBookingResponse>('/api/staff/bookings', body, { idempotencyKey }),
  approval: (id: number, body: ApprovalRequest, idempotencyKey?: string) =>
    api.post<BookingMutationResponse>(`/api/staff/bookings/${id}/approval`, body, idempotencyKey ? { idempotencyKey } : {}),
  confirm: (id: number, body: VersionedRequest, idempotencyKey?: string) =>
    api.post<BookingMutationResponse>(`/api/staff/bookings/${id}/confirmation`, body, idempotencyKey ? { idempotencyKey } : {}),
  checkIn: (id: number, body: VersionedRequest, idempotencyKey?: string) =>
    api.post<BookingMutationResponse>(`/api/staff/bookings/${id}/check-in`, body, idempotencyKey ? { idempotencyKey } : {}),
  reschedule: (id: number, body: RescheduleRequest, idempotencyKey?: string) =>
    api.post<BookingMutationResponse>(`/api/staff/bookings/${id}/reschedule`, body, idempotencyKey ? { idempotencyKey } : {}),
  cancel: (id: number, body: CancelRequest, idempotencyKey?: string) =>
    api.post<BookingMutationResponse>(`/api/staff/bookings/${id}/cancel`, body, idempotencyKey ? { idempotencyKey } : {}),
  release: (id: number, body: ReleaseRequest, idempotencyKey?: string) =>
    api.post<BookingMutationResponse>(`/api/staff/bookings/${id}/release`, body, idempotencyKey ? { idempotencyKey } : {}),
  closedDates: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    const qs = q.toString();
    return api.get<ListClosedDatesResponse>(`/api/staff/closed-dates${qs ? `?${qs}` : ''}`);
  },
  closedDateImpact: (date: string) => api.get<ClosedDateImpactResponse>(`/api/staff/closed-dates/${enc(date)}/impact`),
  createClosedDate: (body: CreateClosedDateRequest) => api.post<CreateClosedDateResponse>('/api/staff/closed-dates', body),
  reopenClosedDate: (date: string) => api.del<ReopenClosedDateResponse>(`/api/staff/closed-dates/${enc(date)}`),
  users: () => api.get<ListUsersResponse>('/api/staff/users'),
  createUser: (body: CreateUserRequest) => api.post<UserResponse>('/api/staff/users', body),
  updateUser: (id: string, body: UpdateUserRequest) => api.patch<UserResponse>(`/api/staff/users/${enc(id)}`, body),
};

export const notificationsApi = {
  list: (cursor?: number, limit = 20) =>
    api.get<ListNotificationsResponse>(`/api/staff/notifications?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`),
  markRead: (body: MarkReadRequest) => api.post<MarkReadResponse>('/api/staff/notifications/read', body),
  unreadCount: () => api.get<UnreadCountResponse>('/api/staff/notifications/unread-count'),
  vapidKey: () => api.get<VapidKeyResponse>('/api/staff/push/vapid-public-key'),
  devices: (endpoint?: string) =>
    api.get<ListPushSubscriptionsResponse>(`/api/staff/push/subscriptions${endpoint ? `?endpoint=${enc(endpoint)}` : ''}`),
  subscribe: (body: CreatePushSubscriptionRequest) => api.post<CreatePushSubscriptionResponse>('/api/staff/push/subscriptions', body),
  unsubscribe: (endpoint: string) => api.del<void>('/api/staff/push/subscriptions', { endpoint }),
  removeDevice: (subscriptionId: number) => api.del<void>(`/api/staff/push/subscriptions/${subscriptionId}`),
  preferences: () => api.get<PushPreferencesResponse>('/api/staff/notifications/preferences'),
  setPreference: (body: UpdatePushPreferenceRequest) => api.put<PushPreferencesResponse>('/api/staff/notifications/preferences', body),
  test: () => api.post<PushTestResponse>('/api/staff/push/test', {}),
};
