import {
  DASHBOARD_PATHS,
  PLATFORM_PATHS,
  toQueryString,
  type AppointmentListPage,
  type CallListPage,
  type ClinicFigures,
  type FigureRange,
  type PatientListPage,
} from '@clinicai/api-client';
import { api } from './api';

/**
 * A clinic's own records, read by the platform team.
 *
 * READ ONLY, AND WITHOUT NAMES. These are the clinic dashboard's endpoints with the clinic named.
 * The permission matrix gives a platform role patients and appointments `masked` and calls as
 * `metadata`, so the API answers every name, number and note as null.
 *
 * NEVER POLLED: each read of a list is written to the audit trail.
 */

const PAGE_SIZE = 25;

export const APPOINTMENT_PERIODS = ['all', 'upcoming', 'past'] as const;

export type AppointmentPeriod = (typeof APPOINTMENT_PERIODS)[number];

/** The next visit first when they are to come, and otherwise the latest first. */
const PERIOD_FILTERS: Readonly<
  Record<AppointmentPeriod, (asOf: string) => Readonly<Record<string, string>>>
> = {
  all: () => ({ sort: 'start_desc' }),
  upcoming: (asOf) => ({ from: asOf, sort: 'start_asc' }),
  past: (asOf) => ({ to: asOf, sort: 'start_desc' }),
};

type PageRequest = { readonly clinicId: string; readonly cursor?: string | undefined };

const listOf = ({ clinicId, cursor }: PageRequest) => ({
  organisationId: clinicId,
  cursor,
  limit: PAGE_SIZE,
});

const recordEndpoints = api.injectEndpoints({
  endpoints: (build) => ({
    clinicAppointments: build.query<
      AppointmentListPage,
      /** `asOf` is when the list was opened, so its pages keep to one idea of "upcoming". */
      PageRequest & { readonly period: AppointmentPeriod; readonly asOf: string }
    >({
      query: ({ period, asOf, ...page }) => ({
        path: `${DASHBOARD_PATHS.appointments}${toQueryString({
          ...listOf(page),
          ...PERIOD_FILTERS[period](asOf),
        })}`,
      }),
    }),
    clinicPatients: build.query<PatientListPage, PageRequest>({
      query: (page) => ({ path: `${DASHBOARD_PATHS.patients}${toQueryString(listOf(page))}` }),
    }),
    clinicCalls: build.query<CallListPage, PageRequest>({
      query: (page) => ({ path: `${DASHBOARD_PATHS.calls}${toQueryString(listOf(page))}` }),
    }),
    clinicFigures: build.query<
      ClinicFigures,
      { readonly clinicId: string; readonly range: FigureRange }
    >({
      query: ({ clinicId, range }) => ({
        path: `${PLATFORM_PATHS.figures}${toQueryString({ organisationId: clinicId, range })}`,
      }),
    }),
  }),
});

export const {
  useClinicAppointmentsQuery,
  useClinicPatientsQuery,
  useClinicCallsQuery,
  useClinicFiguresQuery,
} = recordEndpoints;
