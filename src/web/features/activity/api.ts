// Activity log API calls (feature-owned; the core api-client never names this feature).
import type { ActivityResponse } from '../../../contracts/api-types.ts';
import { api } from '../../api-client/index.ts';
import { toSearch, type ActivityQuery } from './model.ts';

export const activityApi = {
  list: (q: ActivityQuery, cursor: string | null) => api.get<ActivityResponse>(`/api/staff/activity${toSearch(q, cursor)}`),
  /** Same-origin download link (GET with the session cookie). The server answers 403 to a STAFF account. */
  exportHref: (q: ActivityQuery) => `/api/staff/activity/export.csv${toSearch(q, null)}`,
};
