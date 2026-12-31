import { PLATFORM_PATHS, type PlatformAgents } from '@clinicai/api-client';
import { api } from './api';

const agentEndpoints = api.injectEndpoints({
  endpoints: (build) => ({
    /** Asks Sarvam every time. Never polled: each read is written to the audit trail. */
    agents: build.query<PlatformAgents, void>({
      query: () => ({ path: PLATFORM_PATHS.agents }),
      // Somebody has just changed one in another tab, so an earlier answer is never reused.
      keepUnusedDataFor: 0,
      providesTags: ['Clinic'],
    }),
  }),
});

export const { useAgentsQuery } = agentEndpoints;
