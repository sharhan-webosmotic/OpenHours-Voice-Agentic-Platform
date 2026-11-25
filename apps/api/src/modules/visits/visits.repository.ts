import type { PrescriptionFileType } from '@clinicai/shared';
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
