import {
  PATIENT_REPORT_FILE_MAX_BYTES,
  PATIENT_REPORT_FILE_TYPES,
  type PrescriptionFileType,
} from '@clinicai/shared';
import { config } from '../../config.js';
import { NotFoundError, ValidationError } from '../../common/errors.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { uuidV7 } from '../../common/uuid.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import type { TenantDb } from '../../db/tenant-client.js';
import { sniffedFileType } from '../../storage/file-type.js';
import { createObjectStorage, type StorageClient } from '../../storage/object-storage.js';
import { record, recordRead } from '../audit/audit.service.js';
import { doctorScope } from '../appointments/appointments.service.js';
import * as patientRepository from '../patients/patients.repository.js';
import * as repository from './patient-reports.repository.js';
import type { ReportView } from './patient-reports.schemas.js';

/**
 * Previous medical reports a patient brings (D-028), handled exactly as a prescription file
 * is (D-024): the same permission, the same file checks, the same storage and the same
 * short-lived link to read one back.
 *
 * GOVERNED BY `prescriptions`, not a new row in the matrix: every clinic role may upload and
 * read, a Doctor only for patients they have an appointment with, and no platform role or the
 * voice agent at all. A report records what another clinic wrote; uploading one is not a
 * clinical act, so rule 9 is unchanged.
 *
 * NOTHING ABOUT THE FILE IS LOGGED OR AUDITED beyond its format and size. The original file
 * name is never read, because it often carries the patient's name.
 */

const NOT_FOUND = 'That patient was not found.';

/** Ids only, organisation first, as every object key (see `object-storage.ts`). */
const reportKey = (organisationId: string, reportId: string): string =>
  `patient-reports/${organisationId}/${reportId}`;

/**
 * Whether this principal may reach this patient's reports. A patient in another clinic, a
 * removed patient and, for a Doctor, a patient they have never seen all answer the same 404
 * (rule 7), so the error cannot be used to probe who is registered.
 */
const patientReachable = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  patientId: string,
  scope: ReturnType<typeof requirePermission>,
): Promise<boolean> => {
  // MATCHES_NO_DOCTOR for a DOCTOR login with no doctor row, which has seen nobody.
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);
  const patient = await patientRepository.findById(db, organisationId, patientId);

  return (
    patient !== null &&
    (ownDoctorId === undefined ||
      (await patientRepository.doctorHasSeenPatient(db, organisationId, ownDoctorId, patientId)))
  );
};

const assertPatientReachable = async (
  ...args: Parameters<typeof patientReachable>
): Promise<void> => {
  if (!(await patientReachable(...args))) {
    throw new NotFoundError(`patient ${args[3]} not reachable`, NOT_FOUND);
  }
};

/** The stored type, narrowed. The database's CHECK holds the same three, so this never throws. */
const storedFileType = (value: string): PrescriptionFileType => {
  const known = PATIENT_REPORT_FILE_TYPES.find((type) => type === value);

  if (known === undefined) {
    throw new Error(`patient report has an unexpected stored content type`);
  }

  return known;
};

const checkedFile = (bytes: Uint8Array): PrescriptionFileType => {
  if (bytes.length === 0 || bytes.length > PATIENT_REPORT_FILE_MAX_BYTES) {
    throw new ValidationError(
      `patient report upload of ${String(bytes.length)} bytes`,
      'A report must be a file of up to 10 MB.',
      [{ field: 'body', message: 'must be between 1 byte and 10 MB' }],
    );
  }

  const contentType = sniffedFileType(bytes);

  if (contentType === undefined) {
    throw new ValidationError(
      'patient report upload is not a JPEG, PNG or PDF',
      'A report must be a photo (JPEG or PNG) or a PDF.',
      [{ field: 'body', message: 'must be a JPEG, PNG or PDF file' }],
    );
  }

  return contentType;
};

export const uploadReport = async (
  principal: Principal,
  patientId: string,
  bytes: Uint8Array,
  storage: StorageClient = createObjectStorage(),
): Promise<{ readonly reportId: string }> => {
  const scope = requirePermission('prescriptions', 'write', principal);
  const organisationId = organisationInScope(principal, undefined);
  const contentType = checkedFile(bytes);

  // First, outside any storage call: may this principal add to this patient's record at all?
  await withOrganisationScope(principal, organisationId, 'patient_reports.check', async (db) => {
    await assertPatientReachable(db, principal, organisationId, patientId, scope);
  });

  const reportId = uuidV7();
  const key = reportKey(organisationId, reportId);

  /**
   * BETWEEN TRANSACTIONS, never inside one (D-024): a slow upload must not hold a database
   * connection. If the row below then fails, the object is left without a row, which names
   * nobody and is removed with the clinic's prefix; the reverse, a row with no object, is
   * the failure that would matter, and this order cannot produce it.
   */
  await storage.put({ bucket: config.RECORDINGS_BUCKET, key, body: bytes, contentType });

  await withOrganisationScope(principal, organisationId, 'patient_reports.upload', async (db) => {
    await repository.createReport(db, organisationId, {
      id: reportId,
      patientId,
      fileKey: key,
      fileContentType: contentType,
      fileSizeBytes: bytes.length,
      uploadedByUserId: principal.userId,
    });

    await record(db, {
      action: 'patient_report.uploaded',
      entityType: 'patient_report',
      entityId: reportId,
      // The format and size only. The file is the patient data, and it is not here.
      metadata: { patientId, contentType, sizeBytes: bytes.length },
    });
  });

  return { reportId };
};

export const listReports = async (
  principal: Principal,
  patientId: string,
): Promise<readonly ReportView[]> => {
  const scope = requirePermission('prescriptions', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(principal, organisationId, 'patient_reports.list', async (db) => {
    await assertPatientReachable(db, principal, organisationId, patientId, scope);
    const rows = await repository.listForPatient(db, organisationId, patientId);

    // Which patient's reports were listed, and how many, never what they are.
    await recordRead(db, 'patient_report', undefined, { patientId, count: rows.length });

    return rows.map((row) => ({
      id: row.id,
      contentType: storedFileType(row.fileContentType),
      sizeBytes: row.fileSizeBytes,
      uploadedBy: row.uploadedBy?.fullName ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  });
};

export const reportFileUrl = async (
  principal: Principal,
  reportId: string,
  storage: StorageClient = createObjectStorage(),
): Promise<{ readonly url: string; readonly expiresInSeconds: number }> => {
  const scope = requirePermission('prescriptions', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  const key = await withOrganisationScope(
    principal,
    organisationId,
    'patient_reports.file',
    async (db) => {
      const report = await repository.findReport(db, organisationId, reportId);

      // One 404 for both, so a Doctor cannot tell "not your patient" from "does not exist".
      if (
        report === null ||
        !(await patientReachable(db, principal, organisationId, report.patientId, scope))
      ) {
        throw new NotFoundError(
          `patient report ${reportId} not reachable`,
          'That report was not found.',
        );
      }

      await record(db, {
        action: 'patient_report.file_accessed',
        entityType: 'patient_report',
        entityId: reportId,
        // No key and no URL: a signed URL is a credential for its lifetime.
        metadata: { ttlSeconds: config.PRESIGNED_URL_TTL_SECONDS },
      });

      return report.fileKey;
    },
  );
  // Storage selection may perform a HEAD request during migration. Keep network I/O
  // outside the permission/audit transaction, and issue no link until it commits.
  const url = await storage.presignGet({
    bucket: config.RECORDINGS_BUCKET,
    key,
    expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS,
  });
  return { url, expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS };
};
