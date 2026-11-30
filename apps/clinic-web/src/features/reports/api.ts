import {
  DASHBOARD_PATHS,
  toQueryString,
  type ReportDocument,
  type ReportKind,
  type ReportPdf,
  type ReportQuery,
} from '@clinicai/api-client';
import { api } from '../../lib/api';

/**
 * Reports (D-029), injected into the one RTK Query service (D-015).
 *
 * The preview is a query, cached per type and period like any read. The PDF is a mutation,
 * fetched at the click that asks for it and never cached: it may come back as a link that
 * expires in minutes, and a cached one would be a dead link.
 */

export type ReportRequest = { readonly type: ReportKind } & ReportQuery;

export const reportsApi = api.injectEndpoints({
  endpoints: (build) => ({
    report: build.query<ReportDocument, ReportRequest>({
      query: ({ type, from, to }) => ({
        path: `${DASHBOARD_PATHS.report(type)}${toQueryString({ from, to })}`,
      }),
      // Reports change whenever appointments, patients or calls do, so they keep no tag of
      // their own: each preview is asked for, and a fresh period is a fresh request.
      keepUnusedDataFor: 0,
    }),

    reportPdf: build.mutation<ReportPdf, ReportRequest>({
      query: ({ type, from, to }) => ({
        path: `${DASHBOARD_PATHS.reportPdf(type)}${toQueryString({ from, to })}`,
      }),
    }),
  }),
});

export const { useReportQuery, useReportPdfMutation } = reportsApi;
