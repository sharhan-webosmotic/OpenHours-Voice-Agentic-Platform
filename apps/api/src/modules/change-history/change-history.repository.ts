import type { TenantDb } from '../../db/tenant-client.js';

/**
 * The only place the change history is read (D-042).
 *
 * RAW SQL, AND THE ONE CALL IT MAKES IS SAFE BY CONSTRUCTION. `history.clinic_changes` is a
 * SECURITY DEFINER function (prisma/sql/011, replaced by 012) that returns rows only for the clinic named by
 * `app.org_id`, the transaction-local setting the tenant scope sets. It takes no organisation
 * argument, so nothing passed here can widen it, and app_user has no other way into the
 * history. The names around it are read through the tenant-scoped client as usual.
 */

export type ChangeRow = {
  readonly id: bigint;
  readonly changed_at: Date;
  /** The transaction that wrote it: one save. */
  readonly transaction_id: bigint;
  readonly table_name: string;
  readonly row_id: string | null;
  readonly operation: 'INSERT' | 'UPDATE' | 'DELETE';
  readonly changed_fields: string[];
  readonly old_values: Record<string, unknown> | null;
  readonly new_values: Record<string, unknown> | null;
  readonly actor_kind: 'USER' | 'DEVICE' | 'VOICE_AGENT' | 'SYSTEM';
  readonly actor_user_id: string | null;
  readonly actor_role: string | null;
  readonly actor_device_id: string | null;
  readonly ip_address: string | null;
  readonly user_agent: string | null;
};

export type ChangeFilters = {
  readonly beforeId: bigint | null;
  readonly take: number;
  readonly section: string | null;
  readonly actorUserId: string | null;
  readonly from: Date | null;
  readonly to: Date | null;
  readonly operations: readonly ChangeRow['operation'][];
};

export const listChanges = async (db: TenantDb, filters: ChangeFilters): Promise<ChangeRow[]> =>
  db.$queryRaw<ChangeRow[]>`
    SELECT * FROM history.clinic_changes(
      ${filters.beforeId}::bigint,
      ${filters.take}::integer,
      ${filters.section}::text,
      ${filters.actorUserId}::uuid,
      ${filters.from}::timestamptz,
      ${filters.to}::timestamptz,
      ${[...filters.operations]}::text[]
    )`;

type Named = { readonly id: string; readonly name: string };

/** The clinic's users among `ids`. A platform user is not the clinic's and is not found. */
export const usersByIds = async (
  db: TenantDb,
  ids: readonly string[],
): Promise<{ readonly id: string; readonly fullName: string; readonly email: string }[]> =>
  ids.length === 0
    ? []
    : db.user.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, fullName: true, email: true },
      });

export const deviceLabels = async (db: TenantDb, ids: readonly string[]): Promise<Named[]> =>
  ids.length === 0
    ? []
    : (
        await db.device.findMany({
          where: { id: { in: [...ids] } },
          select: { id: true, label: true },
        })
      ).map((device) => ({ id: device.id, name: device.label }));

export const patientNames = async (db: TenantDb, ids: readonly string[]): Promise<Named[]> =>
  ids.length === 0
    ? []
    : (
        await db.patient.findMany({
          where: { id: { in: [...ids] } },
          select: { id: true, fullName: true },
        })
      ).map((patient) => ({ id: patient.id, name: patient.fullName }));

export const doctorNames = async (db: TenantDb, ids: readonly string[]): Promise<Named[]> =>
  ids.length === 0
    ? []
    : (
        await db.doctor.findMany({
          where: { id: { in: [...ids] } },
          select: { id: true, fullName: true },
        })
      ).map((doctor) => ({ id: doctor.id, name: doctor.fullName }));

export const serviceNames = async (db: TenantDb, ids: readonly string[]): Promise<Named[]> =>
  ids.length === 0
    ? []
    : (
        await db.service.findMany({
          where: { id: { in: [...ids] } },
          select: { id: true, name: true },
        })
      ).map((service) => ({ id: service.id, name: service.name }));

/** Each appointment's patient, so an appointment reads as whose it is. */
export const appointmentPatients = async (
  db: TenantDb,
  ids: readonly string[],
): Promise<Named[]> =>
  ids.length === 0
    ? []
    : (
        await db.appointment.findMany({
          where: { id: { in: [...ids] } },
          select: { id: true, patient: { select: { fullName: true } } },
        })
      ).map((appointment) => ({ id: appointment.id, name: appointment.patient.fullName }));
