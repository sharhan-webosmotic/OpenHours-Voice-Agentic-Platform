import {
  REPORT_MAX_ROWS,
  clinicDayOf,
  endOfClinicDay,
  startOfClinicDay,
  type ReportBookedBy,
  type ReportQuery,
  type ReportType,
} from '@clinicai/shared';
import { config } from '../../config.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { ValidationError } from '../../common/errors.js';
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
import { renderReportXlsx } from './reports.xlsx.js';
import * as repository from './reports.repository.js';
import type { ReportDocument, ReportFileResponse } from './reports.schemas.js';

/**
 * Reports (D-029): patients, appointments or calls over a range of clinic-local days, for the
 * clinic owner only, as a preview, a PDF and an Excel workbook.
 *
 * ONE DOCUMENT FOR ALL THREE. The preview, the PDF and the workbook are drawn from the same
 * `ReportDocument`, formatted here in the clinic's time zone, so a file never says something
 * the screen did not.
 *
 * EVERY REPORT IS AUDITED, the preview and the export separately: which report, which period
 * and how many rows, never a value from one. Exporting is the act that takes patient data off
 * the platform, so it has its own action, and records which format left.
 */

/** The rows, written out, for one report type. */
const build = async (
  db: TenantDb,
  organisationId: string,
  type: ReportType,
  window: repository.Window,
  timeZone: string,
  today: string,
  bookedBy: ReportBookedBy | undefined,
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
    const appointments = await repository.appointmentsInWindow(
      db,
      organisationId,
      window,
      bookedBy,
    );
    const kept = appointments.slice(0, REPORT_MAX_ROWS);
    const firsts = await repository.firstVisits(db, organisationId, [
      ...new Set(kept.map((appointment) => appointment.patientId)),
    ]);
    return { ...buildAppointments(kept, firsts, timeZone, bookedBy), fetched: appointments.length };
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
  range: ReportQuery,
  action: 'report.generated' | 'report.exported',
  now: Date,
  format?: ExportFormat,
): Promise<{ readonly document: ReportDocument; readonly organisationId: string }> => {
  requirePermission('reports', 'read', principal);

  // Refused rather than ignored: the file would look filtered to whoever asked for it.
  if (range.bookedBy !== undefined && type !== 'appointments') {
    throw new ValidationError(
      `the ${type} report cannot be filtered by who booked`,
      'Only the appointments report can be filtered by who booked.',
    );
  }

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
        build(
          db,
          organisationId,
          type,
          window,
          timeZone,
          clinicDayOf(now, timeZone),
          range.bookedBy,
        ),
      ]);

      await record(db, {
        action,
        entityType: 'report',
        // The report's kind and period, and how many rows: never a value from one.
        metadata: {
          reportType: type,
          from: range.from,
          to: range.to,
          rowCount: built.rows.length,
          ...(range.bookedBy === undefined ? {} : { bookedBy: range.bookedBy }),
          ...(format === undefined ? {} : { format }),
        },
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
  range: ReportQuery,
  now: Date = new Date(),
): Promise<ReportDocument> =>
  (await generate(principal, type, range, 'report.generated', now)).document;

type ExportFormat = 'pdf' | 'xlsx';

const CONTENT_TYPES: Readonly<Record<ExportFormat, string>> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** So a filtered file is told apart from the full one beside it in a downloads folder. */
const FILE_NAME_PARTS: Readonly<Record<ReportBookedBy, string>> = {
  VOICE_AGENT: 'ai-receptionist-',
  DASHBOARD: 'clinic-desk-',
};

/** Each PDF appointment row links to that appointment in the dashboard, by its id alone. */
const rowLink = (id: string): string => appointmentLink(config.CLINIC_WEB_URL, id);

/**
 * Exports the report in one format.
 *
 * With `REPORT_PDF_DELIVERY=storage` the file goes to the recordings bucket and a short-lived
 * presigned URL comes back, which is how D-007 wants large files served. Without storage it is
 * returned in the response, so reports work on a machine with no object storage at all. The
 * key is ids only and the file is private either way. The setting is named for the PDF, the
 * first export, and governs the workbook the same way.
 */
const exportReport = async (
  principal: Principal,
  type: ReportType,
  range: ReportQuery,
  format: ExportFormat,
  now: Date,
  storage: StorageClient,
): Promise<ReportFileResponse> => {
  const { document, organisationId } = await generate(
    principal,
    type,
    range,
    'report.exported',
    now,
    format,
  );

  // Rendered after the transaction, never inside it: drawing a long report must not hold a
  // database connection.
  const file =
    format === 'pdf' ? await renderReportPdf(document, rowLink) : await renderReportXlsx(document);
  const only = range.bookedBy === undefined ? '' : FILE_NAME_PARTS[range.bookedBy];
  const fileName = `${type}-report-${only}${range.from}-to-${range.to}.${format}`;

  if (config.REPORT_PDF_DELIVERY === 'inline') {
    return { delivery: 'inline', fileName, contentBase64: file.toString('base64') };
  }

  const key = `reports/${organisationId}/${uuidV7()}.${format}`;
  await storage.put({
    bucket: config.RECORDINGS_BUCKET,
    key,
    body: new Uint8Array(file),
    contentType: CONTENT_TYPES[format],
  });
  const url = await storage.presignGet({
    bucket: config.RECORDINGS_BUCKET,
    key,
    expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS,
  });

  return { delivery: 'url', fileName, url, expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS };
};

/** The report as a PDF, laid out as the preview shows it. */
export const exportReportPdf = async (
  principal: Principal,
  type: ReportType,
  range: ReportQuery,
  now: Date = new Date(),
  storage: StorageClient = createObjectStorage(),
): Promise<ReportFileResponse> => exportReport(principal, type, range, 'pdf', now, storage);

/** The report as an Excel workbook, one value per column. */
export const exportReportXlsx = async (
  principal: Principal,
  type: ReportType,
  range: ReportQuery,
  now: Date = new Date(),
  storage: StorageClient = createObjectStorage(),
): Promise<ReportFileResponse> => exportReport(principal, type, range, 'xlsx', now, storage);
