import { PLATFORM_PATHS, toQueryString, type ActivityPage } from '@clinicai/api-client';
import { api } from './api';

export type ActivityFilters = {
  readonly clinicId?: string | undefined;
  readonly cursor?: string | undefined;
};

const activityEndpoints = api.injectEndpoints({
  endpoints: (build) => ({
    /** Every section saves through another endpoint, so this is read again each time it opens. */
    activity: build.query<ActivityPage, ActivityFilters>({
      query: ({ clinicId, cursor }) => ({
        path: `${PLATFORM_PATHS.activity}${toQueryString({ organisationId: clinicId, cursor })}`,
      }),
    }),
  }),
});

export const { useActivityQuery } = activityEndpoints;
