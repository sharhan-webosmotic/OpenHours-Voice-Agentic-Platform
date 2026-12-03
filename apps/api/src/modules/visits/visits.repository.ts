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

/** One line of a bill as the history keeps it: the service, its name then, and its amount. */
export type BillLine = {
  readonly serviceId: string;
  readonly name: string;
  readonly amountMinor: number;
};

export type Bill = {
  readonly paymentMode: PaymentMode | null;
  readonly lines: readonly BillLine[];
};

/** A visit's bill as it stands, its lines in the order they were added (v7 ids sort by time). */
export const currentBill = async (
  db: TenantDb,
  organisationId: string,
  appointmentId: string,
): Promise<Bill> => {
  const [appointment, lines] = await Promise.all([
    db.appointment.findFirst({
      where: { id: appointmentId, organisationId },
      select: { paymentMode: true },
    }),
    db.visitCharge.findMany({
      where: { organisationId, appointmentId },
      select: { serviceId: true, name: true, amountMinor: true },
      orderBy: { id: 'asc' },
    }),
  ]);

  return { paymentMode: appointment?.paymentMode ?? null, lines };
};

const totalOf = (lines: readonly BillLine[]): number =>
  lines.reduce((sum, line) => sum + line.amountMinor, 0);

const revisionLines = (
  organisationId: string,
  revisionId: string,
  side: 'BEFORE' | 'AFTER',
  lines: readonly BillLine[],
) =>
  lines.map((line, position) => ({
    id: uuidV7(),
    organisationId,
    revisionId,
    side,
    position,
    ...line,
  }));

/**
 * One correction, with the bill on each side of it (D-033). Only ever inserted: nothing in the
 * application updates or deletes a revision, so the history stays as it happened.
 */
export const createChargeRevision = async (
  db: TenantDb,
  input: {
    readonly organisationId: string;
    readonly appointmentId: string;
    readonly changedByUserId: string;
    readonly reason: string | null;
    readonly before: Bill;
    readonly after: Bill;
  },
): Promise<void> => {
  const id = uuidV7();
  const { organisationId, before, after } = input;

  await db.visitChargeRevision.create({
    data: {
      id,
      organisationId,
      appointmentId: input.appointmentId,
      changedByUserId: input.changedByUserId,
      reason: input.reason,
      beforePaymentMode: before.paymentMode,
      afterPaymentMode: after.paymentMode,
      beforeTotalMinor: totalOf(before.lines),
      afterTotalMinor: totalOf(after.lines),
    },
  });

  const lines = [
    ...revisionLines(organisationId, id, 'BEFORE', before.lines),
    ...revisionLines(organisationId, id, 'AFTER', after.lines),
  ];

  if (lines.length > 0) {
    await db.visitChargeRevisionLine.createMany({ data: lines });
  }
};

/** The most corrections the history returns: far more than any visit has, and a bound on a read. */
export const CHARGE_REVISIONS_MAX = 100;

export type ChargeRevisionRow = {
  readonly id: string;
  readonly createdAt: Date;
  readonly reason: string | null;
  readonly changedBy: { readonly id: string; readonly fullName: string } | null;
  readonly beforePaymentMode: PaymentMode | null;
  readonly afterPaymentMode: PaymentMode | null;
  readonly beforeTotalMinor: number;
  readonly afterTotalMinor: number;
  readonly lines: readonly (BillLine & { readonly side: 'BEFORE' | 'AFTER' })[];
};

/** A visit's corrections, newest first, each with its lines in bill order. */
export const listChargeRevisions = async (
  db: TenantDb,
  organisationId: string,
  appointmentId: string,
): Promise<readonly ChargeRevisionRow[]> =>
  db.visitChargeRevision.findMany({
    where: { organisationId, appointmentId },
    // The id is a v7 uuid, so it breaks a tie between two saves in the same instant.
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: CHARGE_REVISIONS_MAX,
    select: {
      id: true,
      createdAt: true,
      reason: true,
      changedBy: { select: { id: true, fullName: true } },
      beforePaymentMode: true,
      afterPaymentMode: true,
      beforeTotalMinor: true,
      afterTotalMinor: true,
      lines: {
        select: { side: true, serviceId: true, name: true, amountMinor: true },
        orderBy: { position: 'asc' },
      },
    },
  });
