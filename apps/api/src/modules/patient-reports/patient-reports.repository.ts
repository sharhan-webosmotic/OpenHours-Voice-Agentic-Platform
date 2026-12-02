import type { PrescriptionFileType } from '@clinicai/shared';
import type { TenantDb } from '../../db/tenant-client.js';

/**
 * Patient reports (D-028). The only place their rows are read or written.
 *
 * Every query names the organisation as well as the id, as a second layer under row-level
 * security and the tenant extension, never as the control.
 */

/** A patient's report list is bounded: a profile is not a paged list. */
const LIST_LIMIT = 100;

const REPORT_SELECT = {
  id: true,
  patientId: true,
  fileKey: true,
  fileContentType: true,
  fileSizeBytes: true,
  createdAt: true,
  uploadedBy: { select: { fullName: true } },
} as const;

export type ReportRow = {
  readonly id: string;
  readonly patientId: string;
  readonly fileKey: string;
  readonly fileContentType: string;
  readonly fileSizeBytes: number;
  readonly createdAt: Date;
  readonly uploadedBy: { readonly fullName: string } | null;
};

export const createReport = async (
  db: TenantDb,
  organisationId: string,
  input: {
    readonly id: string;
    readonly patientId: string;
    readonly fileKey: string;
    readonly fileContentType: PrescriptionFileType;
    readonly fileSizeBytes: number;
    readonly uploadedByUserId: string;
  },
): Promise<void> => {
  await db.patientReport.create({ data: { ...input, organisationId }, select: { id: true } });
};

/** Newest first, with the id as the tiebreaker so the order is total. */
export const listForPatient = async (
  db: TenantDb,
  organisationId: string,
  patientId: string,
): Promise<readonly ReportRow[]> =>
  db.patientReport.findMany({
    where: { organisationId, patientId },
    select: REPORT_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: LIST_LIMIT,
  });

export const findReport = async (
  db: TenantDb,
  organisationId: string,
  id: string,
): Promise<ReportRow | null> =>
  db.patientReport.findFirst({ where: { id, organisationId }, select: REPORT_SELECT });
