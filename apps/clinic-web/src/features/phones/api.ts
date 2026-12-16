import {
  DASHBOARD_PATHS,
  toQueryString,
  type DeviceDetail,
  type DeviceListPage,
  type DeviceSummary,
} from '@clinicai/api-client';
import type { CallRouting } from '@clinicai/shared';
import { toProblemDetails } from '../../lib/problem';
import { api } from '../../lib/api';

/**
 * The clinic's CallFlow phones (D-034), injected into the one RTK Query service (D-015). The
 * AI hours they follow are the clinic's, in `features/ai-hours/api.ts` (D-042).
 *
 * A failed sign-out that means the screen is out of date (a 404 or a 409) also re-reads the
 * phone, so the next attempt starts from what is really there.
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

    /** How the phone routes calls (D-043). The phone reads it and follows it. */
    setCallRouting: build.mutation<
      DeviceSummary,
      { readonly deviceId: string; readonly callRouting: CallRouting }
    >({
      query: ({ deviceId, callRouting }) => ({
        path: DASHBOARD_PATHS.deviceCallRouting(deviceId),
        method: 'PUT',
        body: { callRouting },
      }),
      invalidatesTags: afterWrite(),
    }),
  }),
});

export const {
  useDevicesQuery,
  useDeviceQuery,
  useSignOutDeviceMutation,
  useSetCallRoutingMutation,
} = phonesApi;
