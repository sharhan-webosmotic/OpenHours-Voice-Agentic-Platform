import { createApi } from '@reduxjs/toolkit/query/react';
import { createApiBaseQuery } from './baseQuery';

/**
 * The one RTK Query service. Features inject their endpoints into it.
 *
 * ONE service rather than one per feature, because cache invalidation crosses features:
 * booking an appointment changes the agenda, the patient's history and the overview counts,
 * and tags only invalidate within the service that owns them. Two services would mean a
 * mutation in one silently leaving the other showing yesterday's data.
 *
 * Endpoints are INJECTED (`injectEndpoints` in each feature) rather than declared here, so
 * a feature folder stays self-contained and this file does not grow a dependency on every
 * screen in the application.
 */

export const api = createApi({
  reducerPath: 'api',
  baseQuery: createApiBaseQuery(),

  /**
   * Every cache tag the application uses, declared once.
   *
   * RTK Query requires the full list up front: a tag a mutation invalidates but which was
   * never declared is silently ignored, so a missing entry here is a stale screen with no
   * error anywhere.
   *
   * `Clinic` covers the list, the clinic page and who can sign in to it: every write is a part
   * of one clinic, so a save re-reads all of it. A doctor's week is read apart, one per doctor.
   * `Team` is the people who sign in to this console.
   */
  tagTypes: ['Clinic', 'DoctorHours', 'Team'],

  endpoints: () => ({}),

  /**
   * Thirty seconds, matching what the TanStack Query configuration used.
   *
   * Short enough that a screen left open is not meaningfully wrong, long enough that moving
   * between the list and a clinic does not refetch everything.
   */
  keepUnusedDataFor: 30,

  /**
   * Read again when a screen opens on something older than five seconds, and when the window
   * regains focus (2026-12-31).
   *
   * A clinic is not edited by one person at a time: its owner changes the same hours, services and
   * doctors on the clinic dashboard, and the AI receptionist books into it. Both used to stay
   * hidden here until the page was reloaded, and saving the old week put it back over the new one.
   * The focus half works only because `app/store.ts` calls `setupListeners`.
   */
  refetchOnMountOrArgChange: 5,
  refetchOnFocus: true,
  refetchOnReconnect: true,
});
