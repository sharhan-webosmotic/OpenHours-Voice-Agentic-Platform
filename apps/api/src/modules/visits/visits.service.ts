import {
  canTransition,
  clinicDayOf,
  PRESCRIPTION_FILE_MAX_BYTES,
  startOfClinicDay,
  type CompleteVisitInput,
  type VisitChargeInput,
  type VisitChargesInput,
} from '@clinicai/shared';
import { config } from '../../config.js';
import { ConflictError, NotFoundError, ValidationError } from '../../common/errors.js';
import { organisationInScope } from '../../common/organisation-scope.js';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { uuidV7 } from '../../common/uuid.js';
import { lockVisitCharges } from '../../db/advisory-lock.js';
import { withOrganisationScope } from '../../db/principal-scope.js';
import type { TenantDb } from '../../db/tenant-client.js';
import { sniffedFileType } from '../../storage/file-type.js';
import { createObjectStorage, type StorageClient } from '../../storage/object-storage.js';
import { record } from '../audit/audit.service.js';
import * as appointmentRepository from '../appointments/appointments.repository.js';
import {
  bookFirstFreeWithin,
  changeStatusWithin,
  retierPendingFollowUpsWithin,
  doctorScope,
} from '../appointments/appointments.service.js';
import type { ChargesHistoryResponse } from './visits.schemas.js';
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

  const contentType = sniffedFileType(bytes);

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

type PricedCharge = {
  readonly serviceId: string;
  readonly name: string;
  readonly amountMinor: number;
};

/**
 * The price the server charges for a service on this visit, or null when the desk must enter
 * it: a price decided at the visit, or one nobody recorded. The service the visit was booked
 * for is charged at the price quoted when it was booked, as the patient was told that one.
 */
const fixedPriceFor = (
  service: repository.ChargeableService,
  appointment: appointmentRepository.AppointmentListRow,
): number | null => {
  if (service.priceAtVisit) {
    return null;
  }
  if (service.id === appointment.serviceId && appointment.priceMinor !== null) {
    return appointment.priceMinor;
  }
  return service.priceMinor;
};

const chargeError = (index: number, message: string, field: string): ValidationError =>
  new ValidationError(`visit charge ${String(index)}: ${field}`, message, [
    { field: `body.charges.${String(index)}.${field}`, message },
  ]);

/**
 * Each line priced BY THE SERVER (D-031). A fixed price is the service's, so a browser cannot
 * charge another amount by sending one; an amount is taken only where the desk must enter it.
 */
const pricedCharges = async (
  db: TenantDb,
  organisationId: string,
  appointment: appointmentRepository.AppointmentListRow,
  charges: readonly VisitChargeInput[],
): Promise<readonly PricedCharge[]> => {
  if (charges.length === 0) {
    return [];
  }

  const services = await repository.chargeableServices(
    db,
    organisationId,
    [...new Set(charges.map((charge) => charge.serviceId))],
    appointment.serviceId,
  );
  const byId = new Map(services.map((service) => [service.id, service]));

  return charges.map((charge, index) => {
    const service = byId.get(charge.serviceId);

    if (service === undefined) {
      throw chargeError(index, 'Choose one of the clinic’s services for each charge.', 'serviceId');
    }

    const fixed = fixedPriceFor(service, appointment);

    if (fixed === null) {
      if (charge.amountMinor === null) {
        throw chargeError(index, `Enter the amount for ${service.name}.`, 'amountMinor');
      }
      return { serviceId: service.id, name: service.name, amountMinor: charge.amountMinor };
    }

    if (charge.amountMinor !== null && charge.amountMinor !== fixed) {
      throw chargeError(
        index,
        `${service.name} has a fixed price. Change it in Services if it is wrong.`,
        'amountMinor',
      );
    }

    return { serviceId: service.id, name: service.name, amountMinor: fixed };
  });
};

/** The follow-up appointment a closed visit booked, or null when the desk must choose a time. */
export type CompletedVisit = {
  readonly followUpAppointment: { readonly id: string; readonly startAt: string } | null;
};

export const completeVisit = async (
  principal: Principal,
  appointmentId: string,
  input: CompleteVisitInput,
  now: Date = new Date(),
): Promise<CompletedVisit> => {
  const scope = requirePermission('prescriptions', 'write', principal);
  requirePermission('appointments', 'write', principal);
  if (input.followUp !== null) {
    requirePermission('follow_ups', 'write', principal);
  }
  // Only when there is a bill: a doctor, who reads charges but records none, still closes visits.
  if (input.charges.length > 0) {
    requirePermission('visit_charges', 'write', principal);
  }
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(principal, organisationId, 'visits.complete', async (db) => {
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

    // Priced before anything is written, so a wrong charge leaves the visit open.
    const charges = await pricedCharges(db, organisationId, appointment, input.charges);

    // Status first: it carries the concurrency guard, so a second submission stops here.
    await changeStatusWithin(db, principal, organisationId, appointmentId, 'COMPLETED', now);

    // This visit is now the one a later phone booking's follow-up gap is measured from.
    const retiered = await retierPendingFollowUpsWithin(db, organisationId, appointment.patientId);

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

    /**
     * A FOLLOW-UP DATE IS A BOOKING (2026-12-01): the first free time that day, with this
     * visit's doctor and service. When there is none, the screen opens the booking sheet on that
     * day instead, so the desk still books it.
     */
    const booked =
      input.followUp === null || appointment.serviceId === null
        ? null
        : await bookFirstFreeWithin(
            db,
            principal,
            organisationId,
            {
              patientId: appointment.patientId,
              doctorId: appointment.doctorId,
              serviceId: appointment.serviceId,
              day: input.followUp.dueOn,
            },
            now,
          );

    if (charges.length > 0) {
      await repository.replaceCharges(db, organisationId, appointmentId, charges, principal.userId);
      await repository.setPaymentMode(db, organisationId, appointmentId, input.paymentMode);
    }

    await record(db, {
      action: 'appointment.visit_completed',
      entityType: 'appointment',
      entityId: appointmentId,
      // Whether there is a follow-up, never what its note says (rule 5). The bill as a count
      // and a mode: no amount sits in an audit row beside a patient's visit.
      metadata: {
        prescriptionId: prescription.id,
        hasFollowUp: input.followUp !== null,
        chargeLines: charges.length,
        paymentMode: input.paymentMode,
        followUpAppointmentId: booked?.appointmentId ?? null,
        retieredBookings: retiered,
      },
    });

    return {
      followUpAppointment:
        booked === null ? null : { id: booked.appointmentId, startAt: booked.startAt },
    };
  });
};

const lineKey = (line: repository.BillLine): string =>
  `${line.serviceId}:${String(line.amountMinor)}:${line.name}`;

/** The same payment mode and the same lines, in any order. */
const sameBill = (before: repository.Bill, after: repository.Bill): boolean => {
  if (before.paymentMode !== after.paymentMode || before.lines.length !== after.lines.length) {
    return false;
  }
  const sorted = (bill: repository.Bill): string[] => bill.lines.map(lineKey).sort();
  const left = sorted(before);
  const right = sorted(after);

  return left.every((key, index) => key === right[index]);
};

/**
 * Corrects a closed visit's charges (D-031): the bill as it now stands, replacing the last one.
 * Only a COMPLETED visit has a bill; an open one is billed when it is marked as visited.
 *
 * Each correction is kept in the visit's history (D-033): the bill before and after, who saved
 * it, and the optional reason. A save that changes nothing records nothing.
 */
export const updateCharges = async (
  principal: Principal,
  appointmentId: string,
  input: VisitChargesInput,
): Promise<void> => {
  const scope = requirePermission('visit_charges', 'write', principal);
  const organisationId = organisationInScope(principal, undefined);

  await withOrganisationScope(principal, organisationId, 'visits.charges.update', async (db) => {
    const appointment = await reachableAppointment(
      db,
      principal,
      organisationId,
      appointmentId,
      scope,
    );

    if (appointment.status !== 'COMPLETED') {
      throw new ConflictError(
        `appointment ${appointmentId} is ${appointment.status}, not a closed visit`,
        'Charges are recorded when the visit is marked as visited.',
      );
    }

    const charges = await pricedCharges(db, organisationId, appointment, input.charges);

    await lockVisitCharges(db, organisationId, appointmentId);
    const before = await repository.currentBill(db, organisationId, appointmentId);
    const after: repository.Bill = { paymentMode: input.paymentMode, lines: charges };

    const changed = !sameBill(before, after);

    // A save that changes nothing writes nothing and gains no history entry (D-033). It is still
    // audited, as every write attempt is.
    if (changed) {
      await repository.replaceCharges(db, organisationId, appointmentId, charges, principal.userId);
      await repository.setPaymentMode(db, organisationId, appointmentId, input.paymentMode);
      await repository.createChargeRevision(db, {
        organisationId,
        appointmentId,
        changedByUserId: principal.userId,
        reason: input.reason,
        before,
        after,
      });
    }

    await record(db, {
      action: 'visit.charges_updated',
      entityType: 'appointment',
      entityId: appointmentId,
      // Never the reason's text (it is free text) and never an amount (D-031).
      metadata: {
        chargeLines: charges.length,
        paymentMode: input.paymentMode,
        hasReason: input.reason !== null,
        changed,
      },
    });
  });
};

const snapshot = (
  row: repository.ChargeRevisionRow,
  side: 'BEFORE' | 'AFTER',
): ChargesHistoryResponse['revisions'][number]['before'] => ({
  paymentMode: side === 'BEFORE' ? row.beforePaymentMode : row.afterPaymentMode,
  totalMinor: side === 'BEFORE' ? row.beforeTotalMinor : row.afterTotalMinor,
  lines: row.lines
    .filter((line) => line.side === side)
    .map(({ serviceId, name, amountMinor }) => ({ serviceId, name, amountMinor })),
});

/**
 * Every correction of a visit's charges, newest first (D-033). Whoever may read the bill may read
 * its history, so a doctor sees it only for their own patients, and another clinic gets a 404.
 */
export const chargesHistory = async (
  principal: Principal,
  appointmentId: string,
): Promise<ChargesHistoryResponse> => {
  const scope = requirePermission('visit_charges', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  return withOrganisationScope(principal, organisationId, 'visits.charges.history', async (db) => {
    await reachableAppointment(db, principal, organisationId, appointmentId, scope);
    const rows = await repository.listChargeRevisions(db, organisationId, appointmentId);

    await record(db, {
      action: 'visit.charges_history_read',
      entityType: 'appointment',
      entityId: appointmentId,
      metadata: { revisions: rows.length },
    });

    return {
      revisions: rows.map((row) => ({
        id: row.id,
        changedAt: row.createdAt.toISOString(),
        changedBy:
          row.changedBy === null ? null : { id: row.changedBy.id, name: row.changedBy.fullName },
        reason: row.reason,
        before: snapshot(row, 'BEFORE'),
        after: snapshot(row, 'AFTER'),
      })),
    };
  });
};

export const prescriptionFileUrl = async (
  principal: Principal,
  prescriptionId: string,
  storage: StorageClient = createObjectStorage(),
): Promise<{ readonly url: string; readonly expiresInSeconds: number }> => {
  const scope = requirePermission('prescriptions', 'read', principal);
  const organisationId = organisationInScope(principal, undefined);

  const key = await withOrganisationScope(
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

      await record(db, {
        action: 'prescription.file_accessed',
        entityType: 'prescription',
        entityId: prescriptionId,
        // No key and no URL: a signed URL is a credential for its lifetime.
        metadata: { ttlSeconds: config.PRESIGNED_URL_TTL_SECONDS },
      });

      return prescription.fileKey;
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
