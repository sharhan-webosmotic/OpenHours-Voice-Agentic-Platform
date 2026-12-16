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
   * error anywhere. They are listed in the order the features arrive.
   */
  tagTypes: [
    'Patient',
    'Appointment',
    'Availability',
    'Agenda',
    'Call',
    /**
     * The clinic's own configuration, which is one cache entry covering services, doctors,
     * hours, the booking policy and the agent's behaviour. The API returns them together and
     * four screens read them together, so a section save invalidates this one tag and every
     * screen showing any part of it re-reads. Separate `Doctor` and `Service` tags would be
     * two ways to invalidate one document.
     */
    'Clinic',
    /** One doctor's working week, keyed by doctor, read and replaced on its own endpoint. */
    'DoctorHours',
    /** A patient's previous medical reports (D-028), keyed by the patient. */
    'PatientReport',
    /**
     * The clinic's CallFlow phones (D-034): 'LIST' for the list, and one entry per phone that
     * holds its SIMs.
     */
    'Device',
    /** The clinic's AI hours, each for every phone or for chosen phones (D-042). */
    'AiHours',
  ],

  endpoints: () => ({}),

  /**
   * Thirty seconds, matching what the TanStack Query configuration used.
   *
   * Clinic data changes while someone is looking at it, because the voice agent books into
   * the same calendar. Thirty seconds is short enough that a screen left open is not
   * meaningfully wrong and long enough that moving between screens does not refetch
   * everything.
   */
  keepUnusedDataFor: 30,

  /**
   * Refetch when the window regains focus (decided with the product owner, 2026-12-16).
   *
   * Clinic data changes while a screen is open: the voice agent books, a phone changes its AI
   * hours, a colleague edits a patient. Coming back to the tab now shows what changed rather
   * than what was there when the screen was opened. It costs one request per mounted query on
   * each return to the tab, which these screens can afford. It works only because
   * `app/store.ts` calls `setupListeners`.
   */
  refetchOnFocus: true,
  refetchOnReconnect: true,
});
