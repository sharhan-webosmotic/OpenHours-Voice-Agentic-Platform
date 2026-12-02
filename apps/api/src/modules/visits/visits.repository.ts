import type { PaymentMode, PrescriptionFileType } from '@clinicai/shared';
import { uuidV7 } from '../../common/uuid.js';
import type { TenantDb } from '../../db/tenant-client.js';

/**
 * Prescriptions and follow-ups, as a visit creates them. Prisma lives here and nowhere else in
 * the module (root CLAUDE.md rule 1).
 */

export type PrescriptionRow = {
  readonly id: string;
  readonly appointmentId: string | null;
  readonly doctorId: string;
  readonly status: 'DRAFT' | 'ISSUED';
  readonly fileKey: string | null;
};

const PRESCRIPTION_SELECT = {
  id: true,
  appointmentId: true,
  doctorId: true,
  status: true,
  fileKey: true,
} as const;

export const createPrescription = async (
  db: TenantDb,
  organisationId: string,
  input: {
    readonly id: string;
    readonly patientId: string;
    readonly doctorId: string;
    readonly appointmentId: string;
    readonly fileKey: string;
    readonly fileContentType: PrescriptionFileType;
    readonly fileSizeBytes: number;
  },
): Promise<void> => {
  await db.prescription.create({
    data: { ...input, organisationId, status: 'DRAFT' },
    select: { id: true },
  });
};

export const findPrescription = async (
  db: TenantDb,
  organisationId: string,
  id: string,
): Promise<PrescriptionRow | null> =>
  db.prescription.findFirst({ where: { id, organisationId }, select: PRESCRIPTION_SELECT });

/** DRAFT to ISSUED, guarded on the status so two submissions cannot both issue it. */
export const issuePrescription = async (
  db: TenantDb,
  organisationId: string,
  id: string,
  issuedAt: Date,
): Promise<number> =>
  (
    await db.prescription.updateMany({
      where: { id, organisationId, status: 'DRAFT' },
      data: { status: 'ISSUED', issuedAt },
    })
  ).count;

export const createFollowUp = async (
  db: TenantDb,
  organisationId: string,
  input: {
    readonly id: string;
    readonly patientId: string;
    readonly doctorId: string;
    readonly appointmentId: string;
    readonly assignedUserId: string;
    readonly dueAt: Date;
    readonly notes: string | null;
  },
): Promise<void> => {
  await db.followUp.create({ data: { ...input, organisationId }, select: { id: true } });
};

export type ChargeableService = {
  readonly id: string;
  readonly name: string;
  readonly priceMinor: number | null;
  readonly priceAtVisit: boolean;
};

/**
 * The services a visit may be charged for (D-031): the clinic's active ones, and the one the
 * visit was booked for even if it has since been switched off, as the patient still had it.
 * Bookable or not: a charge such as medicines is exactly the kind that is never booked.
 */
export const chargeableServices = async (
  db: TenantDb,
  organisationId: string,
  ids: readonly string[],
  bookedServiceId: string | null,
): Promise<readonly ChargeableService[]> =>
  db.service.findMany({
    where: {
      organisationId,
      id: { in: [...ids] },
      deletedAt: null,
      OR: [{ active: true }, ...(bookedServiceId === null ? [] : [{ id: bookedServiceId }])],
    },
    select: { id: true, name: true, priceMinor: true, priceAtVisit: true },
  });

/**
 * A visit's charges, replaced whole: the desk sends the bill as it now stands, so a correction
 * is the same write as the first one and no line can be left behind by a partial edit.
 */
export const replaceCharges = async (
  db: TenantDb,
  organisationId: string,
  appointmentId: string,
  charges: readonly {
    readonly serviceId: string;
    readonly name: string;
    readonly amountMinor: number;
  }[],
  addedByUserId: string,
): Promise<void> => {
  await db.visitCharge.deleteMany({ where: { organisationId, appointmentId } });

  if (charges.length > 0) {
    await db.visitCharge.createMany({
      data: charges.map((charge) => ({
        id: uuidV7(),
        organisationId,
        appointmentId,
        addedByUserId,
        ...charge,
      })),
    });
  }
};

export const setPaymentMode = async (
  db: TenantDb,
  organisationId: string,
  appointmentId: string,
  paymentMode: PaymentMode | null,
): Promise<void> => {
  await db.appointment.updateMany({
    where: { id: appointmentId, organisationId },
    data: { paymentMode },
  });
};
