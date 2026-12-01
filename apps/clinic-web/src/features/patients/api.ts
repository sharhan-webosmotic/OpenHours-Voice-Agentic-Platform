import {
  DASHBOARD_PATHS,
  toQueryString,
  type PatientDetail,
  type PatientDirectorySummary,
  type PatientListPage,
  type PatientImportSummary,
  type PatientImportTemplate,
  type PatientListQuery,
  type PatientReportFileUrl,
  type PatientReportList,
  type PatientReportUploadResult,
} from '@clinicai/api-client';
import type { PatientInput, UpdatePatientInput } from '@clinicai/shared';
import { api } from '../../lib/api';

/**
 * Patient endpoints, injected into the one RTK Query service (D-015).
 *
 * ─── WHAT THE TAGS ARE DOING ────────────────────────────────────────────────────
 *
 * A list provides a tag per row AND a `LIST` tag. The per-row tags let an edit invalidate
 * exactly the row that changed; the `LIST` tag is what a create invalidates, because a new
 * patient has server-assigned fields and belongs at a position the client cannot work out.
 *
 * A create also invalidates `Appointment`'s list, which is less obvious and is the bug it
 * prevents: the booking form reads patients, and a patient created from inside it has to
 * appear in the picker that is still open.
 */

export const patientsApi = api.injectEndpoints({
  endpoints: (build) => ({
    patients: build.query<PatientListPage, PatientListQuery>({
      query: (filters) => ({ path: `${DASHBOARD_PATHS.patients}${toQueryString(filters)}` }),
      providesTags: (result) => [
        { type: 'Patient' as const, id: 'LIST' },
        ...(result?.items ?? []).map((item) => ({ type: 'Patient' as const, id: item.id })),
      ],
    }),

    /**
     * The directory header's counts. Tagged by both lists, because a new patient changes the
     * first count and any booking or cancellation changes the second.
     */
    patientSummary: build.query<PatientDirectorySummary, void>({
      query: () => ({ path: DASHBOARD_PATHS.patientSummary }),
      providesTags: [
        { type: 'Patient' as const, id: 'LIST' },
        { type: 'Appointment' as const, id: 'LIST' },
      ],
    }),

    patient: build.query<PatientDetail, string>({
      query: (patientId) => ({ path: DASHBOARD_PATHS.patient(patientId) }),
      providesTags: (_result, _error, patientId) => [{ type: 'Patient' as const, id: patientId }],
    }),

    createPatient: build.mutation<{ readonly patientId: string }, PatientInput>({
      query: (body) => ({ path: DASHBOARD_PATHS.patients, method: 'POST', body }),
      invalidatesTags: [
        { type: 'Patient', id: 'LIST' },
        // The booking form's patient picker is a patient list too.
        { type: 'Appointment', id: 'LIST' },
      ],
    }),

    updatePatient: build.mutation<
      void,
      { readonly patientId: string; readonly changes: UpdatePatientInput }
    >({
      query: ({ patientId, changes }) => ({
        path: DASHBOARD_PATHS.patient(patientId),
        method: 'PATCH',
        body: changes,
      }),
      invalidatesTags: (_result, _error, { patientId }) => [
        { type: 'Patient', id: patientId },
        { type: 'Patient', id: 'LIST' },
        /**
         * An appointment row shows the patient's name, so renaming a patient makes every
         * appointment list on screen wrong until it refetches.
         */
        { type: 'Appointment', id: 'LIST' },
      ],
    }),

    /**
     * Importing patients from Excel (D-030). One endpoint, twice: a dry run that checks the
     * file and writes nothing, then the import itself. Only the real import changes the list.
     */
    importPatients: build.mutation<
      PatientImportSummary,
      { readonly file: Blob; readonly dryRun: boolean }
    >({
      query: ({ file, dryRun }) => ({
        path: `${DASHBOARD_PATHS.patientImport}${toQueryString({ dryRun: String(dryRun) })}`,
        method: 'POST',
        body: file,
      }),
      invalidatesTags: (_result, _error, { dryRun }) =>
        dryRun
          ? []
          : [
              { type: 'Patient', id: 'LIST' },
              // The booking form's patient picker is a patient list too.
              { type: 'Appointment', id: 'LIST' },
            ],
    }),

    /** The template, fetched at the click and never cached, as a report's PDF is. */
    patientImportTemplate: build.mutation<PatientImportTemplate, void>({
      query: () => ({ path: DASHBOARD_PATHS.patientImportTemplate }),
    }),

    /** A patient's previous medical reports (D-028), newest first. */
    patientReports: build.query<PatientReportList, string>({
      query: (patientId) => ({ path: DASHBOARD_PATHS.patientReports(patientId) }),
      providesTags: (_result, _error, patientId) => [
        { type: 'PatientReport' as const, id: patientId },
      ],
    }),

    /**
     * One report file, sent as the file itself, exactly as a prescription is (D-024). One
     * request per file, so a selection of several reports each succeeds or fails on its own.
     */
    uploadPatientReport: build.mutation<
      PatientReportUploadResult,
      { readonly patientId: string; readonly file: File }
    >({
      query: ({ patientId, file }) => ({
        path: DASHBOARD_PATHS.patientReports(patientId),
        method: 'POST',
        body: file,
      }),
      invalidatesTags: (_result, _error, { patientId }) => [
        { type: 'PatientReport', id: patientId },
      ],
    }),

    /**
     * A short-lived link to a report's file. A mutation, not a query: the URL expires in
     * minutes, so it is fetched at the click that opens it and never cached.
     */
    patientReportFileUrl: build.mutation<PatientReportFileUrl, string>({
      query: (reportId) => ({ path: DASHBOARD_PATHS.patientReportFileUrl(reportId) }),
    }),
  }),
});

export const {
  usePatientsQuery,
  usePatientSummaryQuery,
  usePatientQuery,
  useCreatePatientMutation,
  useUpdatePatientMutation,
  usePatientReportsQuery,
  useUploadPatientReportMutation,
  usePatientReportFileUrlMutation,
  useImportPatientsMutation,
  usePatientImportTemplateMutation,
} = patientsApi;
