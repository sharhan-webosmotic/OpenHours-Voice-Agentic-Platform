import {
  DASHBOARD_PATHS,
  toQueryString,
  type ChangeListPage,
  type ChangeListQuery,
} from '@clinicai/api-client';
import { api } from '../../lib/api';

/**
 * The Activity log's one endpoint, injected into the one RTK Query service (D-015).
 *
 * No tags: the log only grows, and nothing on this page writes. The service's thirty-second
 * cache is enough, and a filter change is a new query anyway.
 */
export const activityLogApi = api.injectEndpoints({
  endpoints: (build) => ({
    changeHistory: build.query<ChangeListPage, ChangeListQuery>({
      query: (filters) => ({ path: `${DASHBOARD_PATHS.changeHistory}${toQueryString(filters)}` }),
    }),
  }),
});

export const { useChangeHistoryQuery } = activityLogApi;
