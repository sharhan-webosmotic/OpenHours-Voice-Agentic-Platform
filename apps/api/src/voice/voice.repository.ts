import type { VisitRule } from '@clinicai/shared';
import type { TenantDb } from '../db/tenant-client.js';

/**
 * The only place in the voice module that touches Prisma (apps/api/CLAUDE.md).
 *
 * Everything here is read on the hot path of a live telephone call, so each function is one
 * query with an explicit `select` and an index behind it.
 */

export type AgentCredentialRow = {
  readonly id: string;
  readonly organisationId: string;
  readonly toolSecretHash: string | null;
  readonly appId: string | null;
  readonly deploymentId: string | null;
  readonly status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  readonly organisationStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  readonly sarvamAppId: string | null;
};

/**
 * The agent whose tool secret hashes to `hash`, or null.
 *
 * Reads ACROSS tenants by necessity: this is the query that decides which tenant the caller
 * is, so it cannot be filtered by one. It is therefore deliberately narrow. It selects the
 * credential and the two status fields and nothing else, matches on a unique index, and is
 * the single call site of `asAuthenticator`.
 *
 * The organisation's status is joined rather than read in a second query, because a
 * deactivated clinic must not be served and a second round trip would be spent on every
 * call to learn it.
 */
export const findAgentBySecretHash = async (
  db: TenantDb,
  hash: string,
): Promise<AgentCredentialRow | null> => {
  const row = await db.voiceAgent.findUnique({
    where: { toolSecretHash: hash },
    select: {
      id: true,
      organisationId: true,
      toolSecretHash: true,
      status: true,
      sarvamAppId: true,
      sarvamDeploymentId: true,
      organisation: { select: { status: true } },
    },
  });

  return row === null
    ? null
    : {
        id: row.id,
        organisationId: row.organisationId,
        toolSecretHash: row.toolSecretHash,
        status: row.status,
        organisationStatus: row.organisation.status,
        sarvamAppId: row.sarvamAppId,
        appId: row.sarvamAppId,
        deploymentId: row.sarvamDeploymentId,
      };
};

export type ResolvableTargets = {
  readonly doctors: readonly {
    readonly id: string;
    readonly fullName: string;
    readonly serviceIds: readonly string[] | null;
    /** The doctor's own working week, so a reply can say when they see patients at all. */
    readonly workingHours: readonly {
      readonly weekday: string;
      readonly startAtMinute: number;
      readonly endAtMinute: number;
    }[];
  }[];
  readonly services: readonly {
    readonly id: string;
    readonly name: string;
    readonly durationMinutes: number;
    readonly priceMinor: number | null;
    readonly priceAtVisit: boolean;
    /** Set on a consultation: the server picks a caller's consultation by it (consultation.ts). */
    readonly visitRule: VisitRule | null;
    readonly followUpWithinMonths: number | null;
    readonly advanceMinor: number | null;
  }[];
};

const SERVICE_FIELDS = {
  id: true,
  name: true,
  durationMinutes: true,
  priceMinor: true,
  priceAtVisit: true,
  visitRule: true,
  followUpWithinMonths: true,
  advanceMinor: true,
} as const;

/** The clinic's active doctors, each with the services they are linked to. Bounded. */
const activeDoctors = (db: TenantDb, organisationId: string) =>
  db.doctor.findMany({
    where: { organisationId, active: true, deletedAt: null },
    select: {
      id: true,
      fullName: true,
      services: { where: { organisationId }, select: { serviceId: true } },
      // At most a few rows a weekday, read in the same query: no extra round trip.
      workingHours: {
        where: { organisationId },
        select: { weekday: true, startAtMinute: true, endAtMinute: true },
        orderBy: [{ weekday: 'asc' }, { startAtMinute: 'asc' }],
        take: 50,
      },
    },
    orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    take: 50,
  });

/** A doctor linked to no service offers them all, so their list is `null`, never empty. */
const withServiceIds = (
  doctors: Awaited<ReturnType<typeof activeDoctors>>,
): ResolvableTargets['doctors'] =>
  doctors.map(({ services: links, ...doctor }) => ({
    ...doctor,
    serviceIds: links.length === 0 ? null : links.map(({ serviceId }) => serviceId),
  }));

/**
 * The clinic's active doctors and services, for resolving what a patient said into an id.
 *
 * TWO READS IN ONE ROUND TRIP, and both bounded. A clinic with more than fifty active
 * services is not a clinic the agent can read a list from anyway, and an unbounded query on
 * a 400 ms path is the thing `performance-optimisation` forbids.
 */
export const resolvableTargets = async (
  db: TenantDb,
  organisationId: string,
): Promise<ResolvableTargets> => {
  const [doctors, services] = await db.$transaction([
    activeDoctors(db, organisationId),
    db.service.findMany({
      // Bookable only (D-031): the agent never offers or quotes a charge the desk adds.
      where: { organisationId, active: true, bookable: true, deletedAt: null },
      select: SERVICE_FIELDS,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 50,
    }),
  ]);

  return { doctors: withServiceIds(doctors), services };
};

export type ClinicInformation = {
  readonly name: string;
  readonly timezone: string;
  readonly profile: {
    readonly addressLine1: string | null;
    readonly addressLine2: string | null;
    readonly city: string | null;
    readonly state: string | null;
    readonly postalCode: string | null;
    readonly mapUrl: string | null;
  } | null;
  readonly hoursCollected: boolean;
  readonly hours: readonly {
    readonly weekday: string;
    readonly opensAtMinute: number;
    readonly closesAtMinute: number;
  }[];
  readonly faqs: readonly { readonly question: string; readonly answer: string }[];
  readonly services: ResolvableTargets['services'];
  /** Read so the services can be said with who offers each, when there is a choice. */
  readonly doctors: ResolvableTargets['doctors'];
};

/**
 * Everything the agent may say about the clinic itself.
 *
 * SIX READS IN ONE ROUND TRIP, for the same reason `slotInputs` batches six: this answers
 * "what are your timings" while a patient waits.
 *
 * `opening_hours_collected_at` is read as well as the rows, because D-013 turns on the
 * difference between a clinic that is closed on Sunday and a clinic nobody has asked. The
 * agent is told to state no hours at all in the second case rather than assert a closure.
 */
export const clinicInformation = async (
  db: TenantDb,
  organisationId: string,
): Promise<ClinicInformation | null> => {
  const [organisation, profile, hours, faqs, services, doctors] = await db.$transaction([
    db.organisation.findUnique({
      where: { id: organisationId },
      select: { name: true, timezone: true, openingHoursCollectedAt: true },
    }),
    db.clinicProfile.findUnique({
      where: { organisationId },
      select: {
        addressLine1: true,
        addressLine2: true,
        city: true,
        state: true,
        postalCode: true,
        mapUrl: true,
      },
    }),
    db.clinicHours.findMany({
      where: { organisationId },
      select: { weekday: true, opensAtMinute: true, closesAtMinute: true },
      orderBy: [{ weekday: 'asc' }, { opensAtMinute: 'asc' }],
      take: 50,
    }),
    db.clinicFaq.findMany({
      // Active only, in the clinic's own order: an answer switched off must not be spoken.
      where: { organisationId, active: true },
      select: { question: true, answer: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      take: 50,
    }),
    db.service.findMany({
      // Bookable only (D-031): the agent never offers or quotes a charge the desk adds.
      where: { organisationId, active: true, bookable: true, deletedAt: null },
      select: SERVICE_FIELDS,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 50,
    }),
    activeDoctors(db, organisationId),
  ]);

  if (organisation === null) {
    return null;
  }

  return {
    name: organisation.name,
    timezone: organisation.timezone,
    profile,
    hoursCollected: organisation.openingHoursCollectedAt !== null,
    hours,
    faqs,
    services,
    doctors: withServiceIds(doctors),
  };
};

/**
 * The agent whose WEBHOOK secret hashes to `hash`, or null.
 *
 * A separate column and a separate function from the tool secret, because the two credentials
 * travel differently: this one is in a URL path (D-006), where proxies and access logs see
 * it, and the other is a header. Sharing one value would mean a leaked access log handed
 * somebody the credential for the tool endpoints as well.
 *
 * Cross-tenant by necessity and narrow by design, exactly as the tool lookup is: it is the
 * query that decides which clinic the event belongs to.
 */
export const findAgentByWebhookSecretHash = async (
  db: TenantDb,
  hash: string,
): Promise<AgentCredentialRow | null> => {
  const row = await db.voiceAgent.findUnique({
    where: { webhookSecretHash: hash },
    select: {
      id: true,
      organisationId: true,
      toolSecretHash: true,
      status: true,
      sarvamAppId: true,
      sarvamDeploymentId: true,
      organisation: { select: { status: true } },
    },
  });

  return row === null
    ? null
    : {
        id: row.id,
        organisationId: row.organisationId,
        toolSecretHash: row.toolSecretHash,
        status: row.status,
        organisationStatus: row.organisation.status,
        sarvamAppId: row.sarvamAppId,
        appId: row.sarvamAppId,
        deploymentId: row.sarvamDeploymentId,
      };
};

export type InboxInsert = {
  readonly id: string;
  readonly organisationId: string;
  readonly externalEventId: string;
  readonly eventType: string;
  readonly payload: object;
};

/**
 * Stores a webhook event, or reports that it was already stored.
 *
 * STORED BEFORE IT IS UNDERSTOOD, which is the inbox pattern and the reason the route can
 * answer in milliseconds. The unique index on `(provider, external_event_id)` is what makes a
 * repeat delivery a no-op rather than a second call row, so the deduplication is the
 * database's rather than a check-then-insert that two concurrent deliveries would both pass.
 */
export const insertInboxEvent = async (
  db: TenantDb,
  input: InboxInsert,
): Promise<{ readonly stored: boolean; readonly id: string }> => {
  const result = await db.webhookEvent.createMany({
    data: [
      {
        id: input.id,
        organisationId: input.organisationId,
        provider: 'SARVAM',
        externalEventId: input.externalEventId,
        eventType: input.eventType,
        payload: input.payload,
      },
    ],
    skipDuplicates: true,
  });

  if (result.count === 1) {
    return { stored: true, id: input.id };
  }

  const existing = await db.webhookEvent.findFirst({
    where: { provider: 'SARVAM', externalEventId: input.externalEventId },
    select: { id: true },
  });

  return { stored: false, id: existing?.id ?? input.id };
};

export type InboxEventRow = {
  readonly id: string;
  readonly organisationId: string | null;
  readonly externalEventId: string;
  readonly status: 'RECEIVED' | 'PROCESSED' | 'FAILED';
  readonly payload: unknown;
  readonly attempts: number;
};

/**
 * One stored webhook event.
 *
 * Read with `asSystem` by the job, because the row's own `organisation_id` is what says which
 * tenant to open: a tenant-scoped read would need the answer in order to ask the question.
 */
export const findInboxEvent = async (db: TenantDb, id: string): Promise<InboxEventRow | null> => {
  const row = await db.webhookEvent.findUnique({
    where: { id },
    select: {
      id: true,
      organisationId: true,
      externalEventId: true,
      status: true,
      payload: true,
      attempts: true,
    },
  });

  return row === null ? null : { ...row, payload: row.payload };
};

/**
 * Records what happened to an event.
 *
 * `attempts` is incremented on every call, including the successful one, so the row says how
 * many tries it took rather than only whether it eventually worked. `lastError` is a MESSAGE
 * and never a payload: the payload is in the same row and is full of patient data.
 */
export const markInboxEvent = async (
  db: TenantDb,
  id: string,
  status: 'PROCESSED' | 'FAILED',
  lastError: string | null,
  processedAt?: Date,
): Promise<void> => {
  await db.webhookEvent.update({
    where: { id },
    data: {
      status,
      lastError,
      attempts: { increment: 1 },
      ...(processedAt === undefined ? {} : { processedAt }),
    },
  });
};

export type AgentForIngestion = {
  readonly id: string;
  readonly organisationId: string;
  readonly appId: string | null;
};

/** The clinic's agent, for the app id the analytics API is addressed by. */
export const findAgentByOrganisation = async (
  db: TenantDb,
  organisationId: string,
): Promise<AgentForIngestion | null> => {
  const row = await db.voiceAgent.findFirst({
    where: { organisationId, provider: 'SARVAM' },
    select: { id: true, organisationId: true, sarvamAppId: true },
  });

  return row === null
    ? null
    : { id: row.id, organisationId: row.organisationId, appId: row.sarvamAppId };
};

/**
 * Every active agent that can be asked about its interactions, for the catch-up job.
 *
 * Cross-tenant by nature: the job runs for the platform rather than for a clinic, and it
 * opens each clinic's own scope to write. Bounded, because an unbounded read in a job that
 * then makes one HTTP call per row is how a nightly task becomes an outage.
 */
export const findActiveAgentsWithAppId = async (
  db: TenantDb,
): Promise<readonly { readonly organisationId: string; readonly appId: string }[]> => {
  const rows = await db.voiceAgent.findMany({
    where: {
      provider: 'SARVAM',
      status: 'ACTIVE',
      sarvamAppId: { not: null },
      organisation: { status: 'ACTIVE' },
    },
    select: { organisationId: true, sarvamAppId: true },
    orderBy: [{ organisationId: 'asc' }],
    take: 500,
  });

  return rows.flatMap((row) =>
    row.sarvamAppId === null
      ? []
      : [{ organisationId: row.organisationId, appId: row.sarvamAppId }],
  );
};

/**
 * Every processed call-finished event's clinic and payload, oldest first, for the one-off
 * backfill of the agent's output variables (2026-11-30). Read with `asSystem`, as the job reads
 * one event, because each row's own organisation is what says which tenant to write. Bounded,
 * so a large table is taken in passes rather than in one read.
 */
export const processedEventPayloads = async (
  db: TenantDb,
  take: number,
): Promise<readonly { readonly organisationId: string; readonly payload: unknown }[]> => {
  const rows = await db.webhookEvent.findMany({
    where: { provider: 'SARVAM', status: 'PROCESSED', organisationId: { not: null } },
    select: { organisationId: true, payload: true },
    orderBy: { receivedAt: 'asc' },
    take,
  });

  return rows.flatMap((row) =>
    row.organisationId === null
      ? []
      : [{ organisationId: row.organisationId, payload: row.payload }],
  );
};

export type UpcomingBookingRow = {
  readonly id: string;
  readonly patientId: string;
  readonly doctorId: string;
  readonly serviceId: string | null;
  readonly startAt: Date;
  readonly serviceName: string | null;
  /** For the caller's own summary only, so "my previous doctor" can be booked again. */
  readonly doctorName: string;
  /** Still SCHEDULED: made, but reception has not confirmed it yet. */
  readonly awaitingConfirmation: boolean;
  /** When it was first confirmed for (D-036), null for a row confirmed before the column. */
  readonly confirmedStartAt: Date | null;
};

/**
 * The upcoming bookings that still hold a slot for the patients on one line, soonest first.
 *
 * ITS OWN QUERY RATHER THAN THE DASHBOARD'S LIST, because the list's select loads each
 * visit's prescription, follow-up, charges, notes and the patient's phone, none of which a
 * call is told, and each of those relations cost a round trip before the greeting. This
 * reads the columns the tools act on and the service's name, on the
 * `(organisation_id, patient_id, start_at)` index.
 */
export const upcomingBookings = async (
  db: TenantDb,
  organisationId: string,
  patientIds: readonly string[],
  from: Date,
  take: number,
): Promise<readonly UpcomingBookingRow[]> => {
  const rows = await db.appointment.findMany({
    where: {
      organisationId,
      patientId: { in: [...patientIds] },
      startAt: { gte: from },
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
    },
    select: {
      id: true,
      patientId: true,
      doctorId: true,
      serviceId: true,
      startAt: true,
      confirmedStartAt: true,
      status: true,
      service: { select: { name: true } },
      doctor: { select: { fullName: true } },
    },
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    take,
  });

  return rows.map(({ service, doctor, status, ...row }) => ({
    ...row,
    serviceName: service?.name ?? null,
    doctorName: doctor.fullName,
    awaitingConfirmation: status === 'SCHEDULED',
  }));
};

export type VisitHistoryRow = {
  readonly completedVisits: number;
  readonly lastVisit: {
    readonly startAt: Date;
    readonly serviceName: string | null;
    readonly doctorName: string;
  } | null;
};

/**
 * How many visits one patient has completed and the latest of them, for the agent's summary
 * of a returning caller (D-025 amended 2026-12-07, second amendment).
 *
 * THE SELECT IS THE PRIVACY CONTROL. It reads a count, one date, one service name and the
 * doctor who saw them (D-025, third amendment), and nothing else: no notes, prescription,
 * report, charge or other contact, so the summary cannot carry them even by mistake.
 * COMPLETED is the only status that means the visit happened (D-024). One call, on the
 * `(organisation_id, patient_id, start_at)` index.
 */
export const visitHistory = async (
  db: TenantDb,
  organisationId: string,
  patientId: string,
): Promise<VisitHistoryRow> => {
  const row = await db.patient.findFirst({
    where: { id: patientId, organisationId },
    select: {
      _count: { select: { appointments: { where: { status: 'COMPLETED' } } } },
      appointments: {
        where: { status: 'COMPLETED' },
        select: {
          startAt: true,
          service: { select: { name: true } },
          doctor: { select: { fullName: true } },
        },
        orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
        take: 1,
      },
    },
  });
  const last = row?.appointments[0];

  return {
    completedVisits: row?._count.appointments ?? 0,
    lastVisit:
      last === undefined
        ? null
        : {
            startAt: last.startAt,
            serviceName: last.service?.name ?? null,
            doctorName: last.doctor.fullName,
          },
  };
};

/**
 * When this patient's last COMPLETED visit started, or null when they have none.
 *
 * Only a completed visit counts towards a follow-up's gap (client requirements, 2026-12-10): a
 * booking that was cancelled or missed was not a visit. One row, from the
 * `(organisation_id, patient_id, start_at)` index.
 */
export const lastCompletedVisit = async (
  db: TenantDb,
  organisationId: string,
  patientId: string,
): Promise<Date | null> => {
  const row = await db.appointment.findFirst({
    where: { organisationId, patientId, status: 'COMPLETED' },
    select: { startAt: true },
    orderBy: [{ startAt: 'desc' }, { id: 'desc' }],
  });

  return row?.startAt ?? null;
};
