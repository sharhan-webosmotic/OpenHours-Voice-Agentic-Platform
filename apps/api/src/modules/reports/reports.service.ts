import {
  REPORT_MAX_ROWS,
  clinicDayOf,
  endOfClinicDay,
  startOfClinicDay,
  type ReportRange,
  type ReportType,
} from '@clinicai/shared';
import { config } from '../../config.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { uuidV7 } from '../../common/uuid.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import type { TenantDb } from '../../db/tenant-client.js';
import { createObjectStorage, type StorageClient } from '../../storage/object-storage.js';
import { record } from '../audit/audit.service.js';
import { knownCallersOf } from '../calls/calls.service.js';
import { organisationTimeZone } from '../appointments/appointments.repository.js';
import { buildAppointments, buildCalls, buildPatients, type Built } from './reports.documents.js';
import { formatClinicDay, formatDayTime } from './reports.format.js';
import { appointmentLink, renderReportPdf } from './reports.pdf.js';
import * as repository from './reports.repository.js';
import type { ReportDocument, ReportPdfResponse } from './reports.schemas.js';

/**
 * Reports (D-029): patients, appointments or calls over a range of clinic-local days, for the
 * clinic owner only, as a preview and as a PDF.
 *
 * ONE DOCUMENT FOR BOTH. The preview and the PDF are drawn from the same `ReportDocument`,
 * formatted here in the clinic's time zone, so the file never says something the screen did
 * not.
 *
 * EVERY REPORT IS AUDITED, the preview and the export separately: which report, which period
 * and how many rows, never a value from one. Exporting is the act that takes patient data off
 * the platform, so it has its own action.
 */

/** The rows, written out, for one report type. */
const build = async (
  db: TenantDb,
  organisationId: string,
  type: ReportType,
  window: repository.Window,
  timeZone: string,
  today: string,
): Promise<Built & { readonly fetched: number }> => {
  if (type === 'patients') {
    const patients = await repository.patientsRegistered(db, organisationId, window);
    const kept = patients.slice(0, REPORT_MAX_ROWS);
    const history = await repository.visitHistory(
      db,
      organisationId,
      kept.map((patient) => patient.id),
    );
    return { ...buildPatients(kept, history, timeZone, today), fetched: patients.length };
  }

  if (type === 'appointments') {
    const appointments = await repository.appointmentsInWindow(db, organisationId, window);
    const kept = appointments.slice(0, REPORT_MAX_ROWS);
    const firsts = await repository.firstVisits(db, organisationId, [
      ...new Set(kept.map((appointment) => appointment.patientId)),
    ]);
    return { ...buildAppointments(kept, firsts, timeZone), fetched: appointments.length };
  }

  const calls = await repository.callsInWindow(db, organisationId, window);
  const kept = calls.slice(0, REPORT_MAX_ROWS);
  // Whether each line was a patient's before its call, by the same rule Call History uses.
  const registered = await knownCallersOf(db, organisationId, kept);
  return { ...buildCalls(kept, registered, timeZone), fetched: calls.length };
};

const generate = async (
  principal: Principal,
  type: ReportType,
  range: ReportRange,
  action: 'report.generated' | 'report.exported',
  now: Date,
): Promise<{ readonly document: ReportDocument; readonly organisationId: string }> => {
  requirePermission('reports', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  const document = await withOrganisationScope(
    principal,
    organisationId,
    `reports.${type}`,
    async (db) => {
      const timeZone = await organisationTimeZone(db, organisationId);
      const window = {
        start: startOfClinicDay(range.from, timeZone),
        end: endOfClinicDay(range.to, timeZone),
        // One more than a report holds, to know whether it was cut short.
        take: REPORT_MAX_ROWS + 1,
      };
      const [clinicName, built] = await Promise.all([
        repository.clinicName(db, organisationId),
        build(db, organisationId, type, window, timeZone, clinicDayOf(now, timeZone)),
      ]);

      await record(db, {
        action,
        entityType: 'report',
        // The report's kind and period, and how many rows: never a value from one.
        metadata: { reportType: type, from: range.from, to: range.to, rowCount: built.rows.length },
      });

      return {
        type,
        title: built.title,
        clinicName,
        from: range.from,
        to: range.to,
        rangeLabel: `${formatClinicDay(range.from)} to ${formatClinicDay(range.to)}`,
        timeZone,
        generatedAt: now.toISOString(),
        generatedAtLabel: formatDayTime(now, timeZone),
        summary: [...built.summary],
        columns: [...built.columns],
        rows: built.rows.map((row) => ({ ...row })),
        ...(built.rowIds === undefined ? {} : { rowIds: [...built.rowIds] }),
        ...(built.groups === undefined
          ? {}
          : { groups: built.groups.map((group) => ({ ...group })) }),
        rowCount: built.rows.length,
        truncated: built.fetched > REPORT_MAX_ROWS,
      };
    },
  );

  return { document, organisationId };
};

/** The report as data, for the preview. */
export const previewReport = async (
  principal: Principal,
  type: ReportType,
  range: ReportRange,
  now: Date = new Date(),
): Promise<ReportDocument> =>
  (await generate(principal, type, range, 'report.generated', now)).document;

/**
 * The report as a PDF.
 *
 * With `REPORT_PDF_DELIVERY=storage` the file goes to the recordings bucket and a short-lived
 * presigned URL comes back, which is how D-007 wants large files served. Without storage it is
 * returned in the response, so reports work on a machine with no object storage at all. The
 * key is ids only and the file is private either way.
 */
export const exportReportPdf = async (
  principal: Principal,
  type: ReportType,
  range: ReportRange,
  now: Date = new Date(),
  storage: StorageClient = createObjectStorage(),
): Promise<ReportPdfResponse> => {
  const { document, organisationId } = await generate(
    principal,
    type,
    range,
    'report.exported',
    now,
  );

  // Rendered after the transaction, never inside it: drawing a long report must not hold a
  // database connection.
  // Each appointment row links to that appointment in the dashboard, by its id alone.
  const pdf = await renderReportPdf(document, (id) => appointmentLink(config.CLINIC_WEB_URL, id));
  const fileName = `${type}-report-${range.from}-to-${range.to}.pdf`;

  if (config.REPORT_PDF_DELIVERY === 'inline') {
    return { delivery: 'inline', fileName, contentBase64: pdf.toString('base64') };
  }

  const key = `reports/${organisationId}/${uuidV7()}.pdf`;
  await storage.put({
    bucket: config.RECORDINGS_BUCKET,
    key,
    body: new Uint8Array(pdf),
    contentType: 'application/pdf',
  });
  const url = await storage.presignGet({
    bucket: config.RECORDINGS_BUCKET,
    key,
    expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS,
  });

  return { delivery: 'url', fileName, url, expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS };
};
