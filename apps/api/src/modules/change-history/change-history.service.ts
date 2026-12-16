import { endOfClinicDay, startOfClinicDay } from '@clinicai/shared';
import { requirePermission, type Principal } from '../../common/permissions.js';
import { withPrincipalScope } from '../../db/principal-scope.js';
import type { TenantDb } from '../../db/tenant-client.js';
import { recordRead } from '../audit/audit.service.js';
import { organisationTimeZone } from '../appointments/appointments.repository.js';
import * as repository from './change-history.repository.js';
import type {
  ChangeEntry,
  ChangeListResponse,
  ListChangesQuery,
} from './change-history.schemas.js';

/**
 * The Activity log (D-042): who changed what in the clinic, when, from where, and what it was
 * before. The clinic owner only, their own clinic only.
 */

/**
 * Records added and records edited. Deletions are kept in the history but left off the
 * Activity log, at the clinic owner's request (2026-12-16).
 */
const SHOWN_OPERATIONS = ['INSERT', 'UPDATE'] as const;

/** Columns that say nothing to a person reading the log: keys and bookkeeping. */
const NOT_SHOWN = new Set(['id', 'organisation_id', 'created_at', 'updated_at', 'version']);

/** References shown by name rather than by id. */
const NAMED_REFERENCES = ['patient_id', 'doctor_id', 'service_id'] as const;
type NamedReference = (typeof NAMED_REFERENCES)[number];

/** Sections whose rows are named by the record itself, or by the patient they belong to. */
const RECORD_NAMES: Readonly<
  Record<string, 'patient' | 'doctor' | 'service' | 'user' | 'appointment'>
> = {
  patients: 'patient',
  doctors: 'doctor',
  services: 'service',
  users: 'user',
  appointments: 'appointment',
};

type Change = ChangeEntry['changes'][number];

/** The changed fields, before and after. An insert or delete lists what the row held. */
const changesOf = (row: repository.ChangeRow): Change[] => {
  if (row.operation === 'UPDATE') {
    return row.changed_fields
      .filter((field) => !NOT_SHOWN.has(field))
      .map((field) => ({
        field,
        before: row.old_values?.[field] ?? null,
        after: row.new_values?.[field] ?? null,
      }));
  }

  const values = (row.operation === 'INSERT' ? row.new_values : row.old_values) ?? {};
  return Object.entries(values)
    .filter(([field, value]) => !NOT_SHOWN.has(field) && value !== null && value !== '')
    .map(([field, value]) =>
      row.operation === 'INSERT'
        ? { field, before: null, after: value }
        : { field, before: value, after: null },
    );
};

const stringValue = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Every id worth naming on this page, fetched in one read per kind rather than per row. */
const namesFor = async (db: TenantDb, rows: readonly repository.ChangeRow[]) => {
  const wanted = {
    patient: new Set<string>(),
    doctor: new Set<string>(),
    service: new Set<string>(),
    user: new Set<string>(),
    appointment: new Set<string>(),
    device: new Set<string>(),
  };

  for (const row of rows) {
    if (row.actor_user_id !== null) wanted.user.add(row.actor_user_id);
    if (row.actor_device_id !== null) wanted.device.add(row.actor_device_id);

    const kind = RECORD_NAMES[row.table_name];
    if (kind !== undefined && row.row_id !== null) wanted[kind].add(row.row_id);

    for (const values of [row.old_values, row.new_values]) {
      for (const reference of NAMED_REFERENCES) {
        const id = stringValue(values?.[reference]);
        if (id !== null)
          wanted[reference.replace('_id', '') as 'patient' | 'doctor' | 'service'].add(id);
      }
    }
  }

  const [users, devices, patients, doctors, services, appointments] = await Promise.all([
    repository.usersByIds(db, [...wanted.user]),
    repository.deviceLabels(db, [...wanted.device]),
    repository.patientNames(db, [...wanted.patient]),
    repository.doctorNames(db, [...wanted.doctor]),
    repository.serviceNames(db, [...wanted.service]),
    repository.appointmentPatients(db, [...wanted.appointment]),
  ]);

  const byId = (list: readonly { id: string; name: string }[]) =>
    new Map(list.map((entry) => [entry.id, entry.name]));

  return {
    users: new Map(users.map((user) => [user.id, user])),
    devices: byId(devices),
    patient: byId(patients),
    doctor: byId(doctors),
    service: byId(services),
    user: new Map(users.map((user) => [user.id, user.fullName])),
    appointment: byId(appointments),
  };
};

type Names = Awaited<ReturnType<typeof namesFor>>;

/** A reference shown by its name when the clinic still has the record, by its id otherwise. */
const named = (field: string, value: unknown, names: Names): unknown => {
  const id = stringValue(value);
  if (id === null || !(NAMED_REFERENCES as readonly string[]).includes(field)) {
    return value;
  }
  const kind = (field as NamedReference).replace('_id', '') as 'patient' | 'doctor' | 'service';
  return names[kind].get(id) ?? id;
};

const entryOf = (row: repository.ChangeRow, names: Names): ChangeEntry => {
  const user = row.actor_user_id === null ? undefined : names.users.get(row.actor_user_id);
  const recordKind = RECORD_NAMES[row.table_name];

  return {
    id: row.id.toString(),
    changedAt: row.changed_at.toISOString(),
    section: row.table_name,
    recordId: row.row_id,
    recordLabel:
      recordKind === undefined || row.row_id === null
        ? null
        : (names[recordKind].get(row.row_id) ?? null),
    operation: row.operation,
    changes: changesOf(row).map((change) => ({
      field: change.field,
      before: named(change.field, change.before, names),
      after: named(change.field, change.after, names),
    })),
    actor: {
      kind: row.actor_kind,
      userId: row.actor_user_id,
      name: user?.fullName ?? null,
      email: user?.email ?? null,
      role: row.actor_role,
      deviceLabel:
        row.actor_device_id === null ? null : (names.devices.get(row.actor_device_id) ?? null),
    },
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
  };
};

export const list = async (
  principal: Principal,
  query: ListChangesQuery,
): Promise<ChangeListResponse> => {
  requirePermission('change_history', 'read', principal);

  return withPrincipalScope(principal, 'change_history.list', async (db) => {
    // Only a clinic owner reaches here, and a clinic role always has an organisation.
    const zone =
      principal.organisationId === undefined
        ? 'UTC'
        : await organisationTimeZone(db, principal.organisationId);

    const rows = await repository.listChanges(db, {
      beforeId: query.cursor === undefined ? null : BigInt(query.cursor),
      take: query.limit + 1,
      section: query.section ?? null,
      actorUserId: query.actorUserId ?? null,
      from: query.from === undefined ? null : startOfClinicDay(query.from, zone),
      to: query.to === undefined ? null : endOfClinicDay(query.to, zone),
      operations: SHOWN_OPERATIONS,
    });

    const page = rows.slice(0, query.limit);
    const names = await namesFor(db, page);

    // Counts and whether a filter ran, never what it named: the log describes patient data.
    await recordRead(db, 'change_history', undefined, {
      count: page.length,
      filtered:
        query.section !== undefined ||
        query.actorUserId !== undefined ||
        query.from !== undefined ||
        query.to !== undefined,
    });

    return {
      items: page.map((row) => entryOf(row, names)),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id.toString() ?? null) : null,
    };
  });
};
