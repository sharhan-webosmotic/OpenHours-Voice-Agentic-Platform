import {
  DASHBOARD_PATHS,
  toQueryString,
  type AiHoursView,
  type CreateAiHoursInput,
  type DeviceDetail,
  type DeviceListPage,
  type UpdateAiHoursInput,
} from '@clinicai/api-client';
import { toProblemDetails } from '../../lib/problem';
import { api } from '../../lib/api';

/**
 * The clinic's CallFlow phones and the AI hours on each SIM (D-034), injected into the one
 * RTK Query service (D-015).
 *
 * The phone and this dashboard edit the same rows. Every edit sends the version it was made
 * against, and the server refuses one made against an older version with a 409. A 404 or a
 * 409 therefore also re-reads the phone, so the next attempt starts from what is really there.
 */

/** Whether a failed write means the screen is showing something that has since changed. */
const showsStaleData = (error: unknown): boolean => {
  const status = toProblemDetails(error)?.status;
  return status === 404 || status === 409;
};

const phoneTag = (deviceId: string) => [{ type: 'Device' as const, id: deviceId }];

const afterWrite =
  <TArgs extends { readonly deviceId: string }>() =>
  (_result: unknown, error: unknown, { deviceId }: TArgs) =>
    error === undefined || showsStaleData(error)
      ? [
          ...phoneTag(deviceId),
          { type: 'Device' as const, id: 'LIST' },
          // The clinic carries the AI hours the dashboard's Live or Offline badge reads, so a
          // change here must re-read it too, or the badge stays wrong until a reload.
          'Clinic' as const,
        ]
      : [];

export const phonesApi = api.injectEndpoints({
  endpoints: (build) => ({
    devices: build.query<DeviceListPage, { readonly cursor?: string }>({
      query: ({ cursor }) => ({
        path: `${DASHBOARD_PATHS.devices}${toQueryString({ limit: 100, cursor })}`,
      }),
      providesTags: (result) => [
        { type: 'Device' as const, id: 'LIST' },
        ...(result?.items ?? []).map((item) => ({ type: 'Device' as const, id: item.id })),
      ],
    }),

    device: build.query<DeviceDetail, string>({
      query: (deviceId) => ({ path: DASHBOARD_PATHS.device(deviceId) }),
      providesTags: (_result, _error, deviceId) => phoneTag(deviceId),
    }),

    signOutDevice: build.mutation<void, { readonly deviceId: string }>({
      query: ({ deviceId }) => ({ path: DASHBOARD_PATHS.deviceSignOut(deviceId), method: 'POST' }),
      invalidatesTags: afterWrite(),
    }),

    createAiHours: build.mutation<
      AiHoursView,
      { readonly deviceId: string; readonly input: CreateAiHoursInput }
    >({
      query: ({ deviceId, input }) => ({
        path: DASHBOARD_PATHS.deviceAiHours(deviceId),
        method: 'POST',
        body: input,
      }),
      invalidatesTags: afterWrite(),
    }),

    updateAiHours: build.mutation<
      AiHoursView,
      {
        readonly deviceId: string;
        readonly aiHoursId: string;
        readonly input: UpdateAiHoursInput;
      }
    >({
      query: ({ deviceId, aiHoursId, input }) => ({
        path: DASHBOARD_PATHS.deviceAiHoursItem(deviceId, aiHoursId),
        method: 'PATCH',
        body: input,
      }),
      invalidatesTags: afterWrite(),
    }),

    deleteAiHours: build.mutation<
      void,
      { readonly deviceId: string; readonly aiHoursId: string; readonly version: number }
    >({
      query: ({ deviceId, aiHoursId, version }) => ({
        path: `${DASHBOARD_PATHS.deviceAiHoursItem(deviceId, aiHoursId)}${toQueryString({ version })}`,
        method: 'DELETE',
      }),
      invalidatesTags: afterWrite(),
    }),
  }),
});

export const {
  useDevicesQuery,
  useDeviceQuery,
  useSignOutDeviceMutation,
  useCreateAiHoursMutation,
  useUpdateAiHoursMutation,
  useDeleteAiHoursMutation,
} = phonesApi;
