import {
  canTransition,
  clinicDayOf,
  PRESCRIPTION_FILE_MAX_BYTES,
  startOfClinicDay,
  type CompleteVisitInput,
  type PrescriptionFileType,
} from '@clinicai/shared';
import { config } from '../../config.js';
import { ConflictError, NotFoundError, ValidationError } from '../../common/errors.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { uuidV7 } from '../../common/uuid.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import type { TenantDb } from '../../db/tenant-client.js';
import { createObjectStorage, type StorageClient } from '../../storage/object-storage.js';
import { record } from '../audit/audit.service.js';
import * as appointmentRepository from '../appointments/appointments.repository.js';
import { changeStatusWithin, doctorScope } from '../appointments/appointments.service.js';
import * as repository from './visits.repository.js';

/**
 * Closing a visit (D-024): the prescription the doctor wrote, uploaded as a photo or PDF, and
 * an optional follow-up. Any clinic role may do it; a doctor only for their own patients.
 *
 * TWO STEPS, because one is a file. The upload stores the file and a DRAFT prescription for
 * the appointment; "Mark as visited" then issues that prescription, completes the appointment
 * and creates the follow-up in ONE transaction, so a visit is never completed without its
 * prescription or half-recorded. A draft whose visit was never marked is harmless: it is
 * shown nowhere and can be replaced by another upload.
 */

/**
 * The file's type, from its own first bytes, or undefined.
 *
 * NOT FROM THE HEADER ALONE. A label is whatever the sender wrote, and the file is later
 * opened in a browser from a URL this platform signed. Only the three formats a phone camera
 * or a scanner produces are accepted, and each must start the way that format starts.
 */
const sniffedType = (bytes: Uint8Array): PrescriptionFileType | undefined => {
  const starts = (...prefix: number[]): boolean => prefix.every((value, at) => bytes[at] === value);

  if (starts(0xff, 0xd8, 0xff)) {
    return 'image/jpeg';
  }

  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return 'image/png';
  }

  return starts(0x25, 0x50, 0x44, 0x46, 0x2d) ? 'application/pdf' : undefined;
};

/** Ids only, organisation first, as every object key (see `object-storage.ts`). */
const prescriptionKey = (organisationId: string, prescriptionId: string): string =>
  `prescriptions/${organisationId}/${prescriptionId}`;

const NOT_FOUND = 'That appointment was not found.';

/** The appointment, if this principal may record its visit, or a 404 (rule 7). */
const reachableAppointment = async (
  db: TenantDb,
  principal: Principal,
  organisationId: string,
  appointmentId: string,
  scope: ReturnType<typeof requirePermission>,
): Promise<appointmentRepository.AppointmentListRow> => {
  const ownDoctorId = await doctorScope(db, organisationId, principal, scope);
  const appointment = await appointmentRepository.findById(db, organisationId, appointmentId);

  if (appointment === null || (ownDoctorId !== undefined && appointment.doctorId !== ownDoctorId)) {
    throw new NotFoundError(`appointment ${appointmentId} not reachable`, NOT_FOUND);
  }

  return appointment;
};

export const uploadPrescription = async (
  principal: Principal,
  appointmentId: string,
  bytes: Uint8Array,
  storage: StorageClient = createObjectStorage(),
): Promise<{ readonly prescriptionId: string }> => {
  const scope = requirePermission('prescriptions', 'write', principal);
  const organisationId = organisationInScope(principal, undefined);

  if (bytes.length === 0 || bytes.length > PRESCRIPTION_FILE_MAX_BYTES) {
    throw new ValidationError(
      `prescription upload of ${String(bytes.length)} bytes`,
      'The prescription must be a file of up to 10 MB.',
      [{ field: 'body', message: 'must be between 1 byte and 10 MB' }],
    );
  }

  const contentType = sniffedType(bytes);

  if (contentType === undefined) {
    throw new ValidationError(
      'prescription upload is not a JPEG, PNG or PDF',
      'The prescription must be a photo (JPEG or PNG) or a PDF.',
      [{ field: 'body', message: 'must be a JPEG, PNG or PDF file' }],
    );
  }

  // First, outside any storage call: may this principal record this visit at all?
  const appointment = await withOrganisationScope(
    principal,
    organisationId,
    'visits.prescription.check',
    async (db) => {
      const found = await reachableAppointment(db, principal, organisationId, appointmentId, scope);

      if (!canTransition(found.status, 'COMPLETED')) {
        throw new ConflictError(
          `appointment ${appointmentId} is ${found.status}, not open for a visit`,
          'This appointment can no longer be marked as visited.',
        );
      }

      return found;
    },
  );

  const prescriptionId = uuidV7();
  const key = prescriptionKey(organisationId, prescriptionId);

  /**
   * BETWEEN TRANSACTIONS, never inside one (D-024): a slow upload must not hold a database
   * connection. If the row below then fails, the object is left without a row, which names
   * nobody and is removed with the clinic's prefix; the reverse, a row with no object, is
   * the failure that would matter, and this order cannot produce it.
   */
  await storage.put({ bucket: config.RECORDINGS_BUCKET, key, body: bytes, contentType });

  await withOrganisationScope(
    principal,
    organisationId,
    'visits.prescription.upload',
    async (db) => {
      await repository.createPrescription(db, organisationId, {
        id: prescriptionId,
        patientId: appointment.patientId,
        doctorId: appointment.doctorId,
        appointmentId,
        fileKey: key,
        fileContentType: contentType,
        fileSizeBytes: bytes.length,
      });

      await record(db, {
        action: 'prescription.uploaded',
        entityType: 'prescription',
        entityId: prescriptionId,
        // The format and size only. The file is the patient data, and it is not here.
        metadata: { appointmentId, contentType, sizeBytes: bytes.length },
      });
    },
  );

  return { prescriptionId };
};

export const completeVisit = async (
  principal: Principal,
  appointmentId: string,
  input: CompleteVisitInput,
  now: Date = new Date(),
): Promise<void> => {
  const scope = requirePermission('prescriptions', 'write', principal);
  requirePermission('appointments', 'write', principal);
  if (input.followUp !== null) {
    requirePermission('follow_ups', 'write', principal);
  }
  const organisationId = organisationInScope(principal, undefined);

  await withOrganisationScope(principal, organisationId, 'visits.complete', async (db) => {
    const appointment = await reachableAppointment(
      db,
      principal,
      organisationId,
      appointmentId,
      scope,
    );
    const prescription = await repository.findPrescription(
      db,
      organisationId,
      input.prescriptionId,
    );

    if (
      prescription === null ||
      prescription.appointmentId !== appointmentId ||
      prescription.status !== 'DRAFT' ||
      prescription.fileKey === null
    ) {
      throw new ValidationError(
        `prescription ${input.prescriptionId} is not an open upload for ${appointmentId}`,
        'Upload the prescription for this visit first.',
        [{ field: 'body.prescriptionId', message: 'must be this visit’s uploaded prescription' }],
      );
    }

    const timeZone = await appointmentRepository.organisationTimeZone(db, organisationId);
    const followUpDue =
      input.followUp === null ? null : startOfClinicDay(input.followUp.dueOn, timeZone);

    if (input.followUp !== null && input.followUp.dueOn < clinicDayOf(now, timeZone)) {
      throw new ValidationError(
        `follow-up due ${input.followUp.dueOn} is in the past`,
        'The follow-up date cannot be in the past.',
        [{ field: 'body.followUp.dueOn', message: 'must be today or later' }],
      );
    }

    // Status first: it carries the concurrency guard, so a second submission stops here.
    await changeStatusWithin(db, principal, organisationId, appointmentId, 'COMPLETED', now);

    if ((await repository.issuePrescription(db, organisationId, prescription.id, now)) === 0) {
      throw new ConflictError(
        `prescription ${prescription.id} issued concurrently`,
        'This visit was just recorded by someone else. Reload to see it.',
      );
    }

    if (input.followUp !== null && followUpDue !== null) {
      await repository.createFollowUp(db, organisationId, {
        id: uuidV7(),
        patientId: appointment.patientId,
        doctorId: appointment.doctorId,
        appointmentId,
        // Whoever closed the visit owns the follow-up, which is what a STAFF grant reads.
        assignedUserId: principal.userId,
        dueAt: followUpDue,
        notes: input.followUp.notes,
      });
    }

    await record(db, {
      action: 'appointment.visit_completed',
      entityType: 'appointment',
      entityId: appointmentId,
      // Whether there is a follow-up, never what its note says (rule 5).
      metadata: { prescriptionId: prescription.id, hasFollowUp: input.followUp !== null },
    });
  });
};

export const prescriptionFileUrl = async (
  principal: Principal,
  prescriptionId: string,
  storage: StorageClient = createObjectStorage(),
): Promise<{ readonly url: string; readonly expiresInSeconds: number }> => {
  const scope = requirePermission('prescriptions', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(
    principal,
    organisationId,
    'visits.prescription.file',
    async (db) => {
      const ownDoctorId = await doctorScope(db, organisationId, principal, scope);
      const prescription = await repository.findPrescription(db, organisationId, prescriptionId);

      if (
        prescription === null ||
        prescription.fileKey === null ||
        (ownDoctorId !== undefined && prescription.doctorId !== ownDoctorId)
      ) {
        throw new NotFoundError(
          `prescription ${prescriptionId} not reachable`,
          'That prescription was not found.',
        );
      }

      const url = await storage.presignGet({
        bucket: config.RECORDINGS_BUCKET,
        key: prescription.fileKey,
        expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS,
      });

      await record(db, {
        action: 'prescription.file_accessed',
        entityType: 'prescription',
        entityId: prescriptionId,
        // No key and no URL: a signed URL is a credential for its lifetime.
        metadata: { ttlSeconds: config.PRESIGNED_URL_TTL_SECONDS },
      });

      return { url, expiresInSeconds: config.PRESIGNED_URL_TTL_SECONDS };
    },
  );
};
