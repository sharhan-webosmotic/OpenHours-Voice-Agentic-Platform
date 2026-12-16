import {
  DASHBOARD_PATHS,
  toQueryString,
  type AiHoursList,
  type AiHoursView,
  type CreateAiHoursInput,
  type UpdateAiHoursInput,
} from '@clinicai/api-client';
import { toProblemDetails } from '../../lib/problem';
import { api } from '../../lib/api';

/**
 * The clinic's AI hours (D-042), injected into the one RTK Query service (D-015). One list,
 * followed by every SIM of every signed-in CallFlow phone, and set only here.
 *
 * Every edit and delete sends the version it was made against, and the server refuses one made
 * against an older version with a 409. A 404 or a 409 therefore also re-reads the list, so the
 * next attempt starts from what is really there.
 */

/** Whether a failed write means the screen is showing something that has since changed. */
const showsStaleData = (error: unknown): boolean => {
  const status = toProblemDetails(error)?.status;
  return status === 404 || status === 409;
};

const TAG = [{ type: 'AiHours' as const, id: 'LIST' }];

/**
 * A change re-reads the hours, and the clinic too: the dashboard's Live or Offline badge reads
 * the AI hours from the clinic, so without it the badge stayed wrong until the next re-read.
 */
const afterWrite = (_result: unknown, error: unknown) =>
  error === undefined || showsStaleData(error) ? [...TAG, 'Clinic' as const] : [];

export const aiHoursApi = api.injectEndpoints({
  endpoints: (build) => ({
    aiHours: build.query<AiHoursList, void>({
      query: () => ({ path: DASHBOARD_PATHS.aiHours }),
      providesTags: TAG,
    }),

    createAiHours: build.mutation<AiHoursView, CreateAiHoursInput>({
      query: (input) => ({ path: DASHBOARD_PATHS.aiHours, method: 'POST', body: input }),
      invalidatesTags: afterWrite,
    }),

    updateAiHours: build.mutation<
      AiHoursView,
      { readonly aiHoursId: string; readonly input: UpdateAiHoursInput }
    >({
      query: ({ aiHoursId, input }) => ({
        path: DASHBOARD_PATHS.aiHoursItem(aiHoursId),
        method: 'PATCH',
        body: input,
      }),
      invalidatesTags: afterWrite,
    }),

    deleteAiHours: build.mutation<void, { readonly aiHoursId: string; readonly version: number }>({
      query: ({ aiHoursId, version }) => ({
        path: `${DASHBOARD_PATHS.aiHoursItem(aiHoursId)}${toQueryString({ version })}`,
        method: 'DELETE',
      }),
      invalidatesTags: afterWrite,
    }),

    /** Stops these hours on one SIM. They stay on the list and on the phone's other SIMs. */
    removeAiHoursFromSim: build.mutation<
      AiHoursView,
      { readonly aiHoursId: string; readonly simId: string }
    >({
      query: ({ aiHoursId, simId }) => ({
        path: DASHBOARD_PATHS.aiHoursRemovedSim(aiHoursId, simId),
        method: 'PUT',
      }),
      invalidatesTags: afterWrite,
    }),

    /** Puts these hours back on one SIM. */
    restoreAiHoursToSim: build.mutation<
      AiHoursView,
      { readonly aiHoursId: string; readonly simId: string }
    >({
      query: ({ aiHoursId, simId }) => ({
        path: DASHBOARD_PATHS.aiHoursRemovedSim(aiHoursId, simId),
        method: 'DELETE',
      }),
      invalidatesTags: afterWrite,
    }),
  }),
});

export const {
  useAiHoursQuery,
  useCreateAiHoursMutation,
  useUpdateAiHoursMutation,
  useDeleteAiHoursMutation,
  useRemoveAiHoursFromSimMutation,
  useRestoreAiHoursToSimMutation,
} = aiHoursApi;
