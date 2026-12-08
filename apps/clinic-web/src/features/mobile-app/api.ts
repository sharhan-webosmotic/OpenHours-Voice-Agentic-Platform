import { DASHBOARD_PATHS, type AndroidApkUrl } from '@clinicai/api-client';
import { api } from '../../lib/api';

/**
 * The Android app's download link, injected into the one RTK Query service (D-015).
 *
 * A MUTATION, NOT A QUERY, for the reason the recording link is one (features/calls/api.ts):
 * it mints a presigned URL that dies in five minutes, so it is asked for when the button is
 * pressed, never cached, and never fetched just because the page rendered.
 */
export const mobileAppApi = api.injectEndpoints({
  endpoints: (build) => ({
    androidApkUrl: build.mutation<AndroidApkUrl, void>({
      query: () => ({ path: DASHBOARD_PATHS.androidApkUrl }),
      // Invalidates nothing: minting a link changes no data.
    }),
  }),
});

export const { useAndroidApkUrlMutation } = mobileAppApi;
