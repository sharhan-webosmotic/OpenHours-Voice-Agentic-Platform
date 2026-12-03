import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { markHoursCollected, nextBookableStart } from './support/clinic-schedule.js';
import { uploadPrescription } from './support/visit-requests.js';

/**
 * The history of corrections to a visit's charges (D-033).
 *
 * THE INTERESTING TESTS ARE ABOUT WHAT A CORRECTION LEAVES BEHIND: the bill as it was and as it
 * became, who saved it and why, written in the same transaction as the bill itself. A save that
 * changes nothing leaves nothing, and the reason, being free text, never reaches an audit row.
 */

vi.mock(import('../src/storage/object-storage.js'), async (importOriginal) => {
  const { storageStub } = await import('./support/storage-stub.js');
  return { ...(await importOriginal()), createObjectStorage: () => storageStub };
});

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let other: OrganisationGraph;
const services = { ecg: '', medicine: '' };
const emails = new Map<string, string>();
const userIds = new Map<string, string>();

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'History');
    other = await createOrganisationGraph(tx, 'HistoryOther');
    await markHoursCollected(tx, clinic.organisationId);

    // The booked service at ₹500, an extra at a fixed ₹300, and medicines priced at the visit.
    await tx.service.update({
      where: { id: clinic.ids.services ?? '' },
      data: { priceMinor: 50_000 },
    });
    services.ecg = uuidV7();
    services.medicine = uuidV7();
    await tx.service.createMany({
      data: [
        {
          id: services.ecg,
          organisationId: clinic.organisationId,
          name: 'ECG',
          durationMinutes: 15,
          priceMinor: 30_000,
        },
        {
          id: services.medicine,
          organisationId: clinic.organisationId,
          name: 'Medicine',
          durationMinutes: 15,
          priceMinor: null,
          priceAtVisit: true,
          bookable: false,
        },
      ],
    });

    const users = [
      ['owner', 'CLINIC_OWNER', clinic.organisationId],
      ['staff', 'STAFF', clinic.organisationId],
      ['doctor', 'DOCTOR', clinic.organisationId],
      ['other-doctor', 'DOCTOR', clinic.organisationId],
      ['other-owner', 'CLINIC_OWNER', other.organisationId],
    ] as const;

    for (const [label, role, organisationId] of users) {
      const id = uuidV7();
      const email = `history.${label}.${id.slice(-8)}@test.invalid`;
      await tx.user.create({
        data: {
          id,
          organisationId,
          email,
          passwordHash,
          fullName: `History ${label}`,
          role,
          status: 'ACTIVE',
        },
      });
      emails.set(label, email);
      userIds.set(label, id);
    }

    // The fixture's doctor sees the visits booked below; the other doctor sees none of them.
    await tx.doctor.update({
      where: { id: clinic.ids.doctors ?? '' },
      data: { userId: userIds.get('doctor') ?? '' },
    });
    await tx.doctor.create({
      data: {
        id: uuidV7(),
        organisationId: clinic.organisationId,
        fullName: 'Doctor Elsewhere',
        userId: userIds.get('other-doctor') ?? '',
      },
    });
  });
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

const tokenFor = async (label: string): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: emails.get(label), password: PASSWORD });
  expect(response.status).toBe(200);
  return jsonBody<{ accessToken: string }>(response).accessToken;
};

/** A visit closed by the desk with the booked consultation, paid in cash: ₹500. */
const closedVisit = async (): Promise<string> => {
  const token = await tokenFor('staff');
  const booked = await request(app)
    .post('/api/v1/appointments')
    .set('Authorization', `Bearer ${token}`)
    .send({
      patientId: clinic.ids.patients,
      doctorId: clinic.ids.doctors,
      serviceId: clinic.ids.services,
      startAt: nextBookableStart(),
    });
  expect(booked.status).toBe(201);
  const { appointmentId } = jsonBody<{ appointmentId: string }>(booked);

  const uploaded = await uploadPrescription(app, token, appointmentId);
  expect(uploaded.status).toBe(201);
  const { prescriptionId } = jsonBody<{ prescriptionId: string }>(uploaded);

  const closed = await request(app)
    .post(`/api/v1/appointments/${appointmentId}/visit`)
    .set('Authorization', `Bearer ${token}`)
    .send({
      prescriptionId,
      charges: [{ serviceId: clinic.ids.services }],
      paymentMode: 'CASH',
    });
  expect(closed.status).toBe(200);

  return appointmentId;
};

const correct = async (label: string, appointmentId: string, body: object) =>
  request(app)
    .put(`/api/v1/appointments/${appointmentId}/charges`)
    .set('Authorization', `Bearer ${await tokenFor(label)}`)
    .send(body);

/** The revisions as stored, oldest first, with their lines in bill order. */
const storedRevisions = async (appointmentId: string) =>
  asPlatform(ownerClient(), (tx) =>
    tx.visitChargeRevision.findMany({
      where: { appointmentId },
      orderBy: { createdAt: 'asc' },
      include: {
        lines: {
          select: { side: true, position: true, name: true, amountMinor: true },
          orderBy: [{ side: 'asc' }, { position: 'asc' }],
        },
      },
    }),
  );

/** The consultation and an ECG by UPI: ₹800. Built when called, once the ids are known. */
const ecgByUpi = () => ({
  charges: [{ serviceId: clinic.ids.services }, { serviceId: services.ecg }],
  paymentMode: 'UPI',
});

describe('recording a correction', () => {
  it('keeps the bill before and after, who saved it, and the reason', async () => {
    const id = await closedVisit();

    const response = await correct('staff', id, {
      charges: [{ serviceId: clinic.ids.services }, { serviceId: services.ecg }],
      paymentMode: 'UPI',
      reason: '  ECG was done at the visit  ',
    });
    expect(response.status).toBe(204);

    const [revision, ...rest] = await storedRevisions(id);
    expect(rest).toHaveLength(0);
    expect(revision).toMatchObject({
      organisationId: clinic.organisationId,
      changedByUserId: userIds.get('staff'),
      reason: 'ECG was done at the visit',
      beforePaymentMode: 'CASH',
      afterPaymentMode: 'UPI',
      beforeTotalMinor: 50_000,
      afterTotalMinor: 80_000,
    });
    expect(revision?.lines).toEqual([
      { side: 'BEFORE', position: 0, name: 'Consultation', amountMinor: 50_000 },
      { side: 'AFTER', position: 0, name: 'Consultation', amountMinor: 50_000 },
      { side: 'AFTER', position: 1, name: 'ECG', amountMinor: 30_000 },
    ]);
  }, 120_000);

  it('records a blank reason as none, and each later correction from the bill it replaced', async () => {
    const id = await closedVisit();

    expect((await correct('owner', id, { ...ecgByUpi(), reason: '   ' })).status).toBe(204);
    expect(
      (
        await correct('owner', id, {
          charges: [{ serviceId: services.medicine, amountMinor: 12_345 }],
          paymentMode: 'CARD',
        })
      ).status,
    ).toBe(204);

    const [first, second] = await storedRevisions(id);
    expect(first?.reason).toBeNull();
    expect(second).toMatchObject({
      reason: null,
      beforePaymentMode: 'UPI',
      afterPaymentMode: 'CARD',
      beforeTotalMinor: 80_000,
      afterTotalMinor: 12_345,
    });
  }, 120_000);

  it('records nothing for a save that changes nothing', async () => {
    const id = await closedVisit();

    const response = await correct('staff', id, {
      charges: [{ serviceId: clinic.ids.services }],
      paymentMode: 'CASH',
      reason: 'Checked it',
    });

    expect(response.status).toBe(204);
    expect(await storedRevisions(id)).toHaveLength(0);

    // Still audited, as every save is, and marked as having changed nothing.
    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'visit.charges_updated', entityId: id },
        select: { metadata: true },
      }),
    );
    expect(audited?.metadata).toMatchObject({ changed: false, hasReason: true });
  }, 120_000);

  it('refuses a reason longer than 500 characters, and changes nothing', async () => {
    const id = await closedVisit();

    const response = await correct('staff', id, { ...ecgByUpi(), reason: 'a'.repeat(501) });

    expect(response.status).toBe(400);
    expect(await storedRevisions(id)).toHaveLength(0);
  }, 120_000);

  it('audits that a reason was given, never its text or an amount', async () => {
    const id = await closedVisit();
    const reason = 'Patient asked to split the bill';

    expect((await correct('staff', id, { ...ecgByUpi(), reason })).status).toBe(204);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'visit.charges_updated', entityId: id },
        select: { metadata: true },
      }),
    );
    expect(audited?.metadata).toMatchObject({
      chargeLines: 2,
      paymentMode: 'UPI',
      hasReason: true,
      changed: true,
    });
    expect(JSON.stringify(audited?.metadata)).not.toContain(reason);
    expect(JSON.stringify(audited?.metadata)).not.toContain('80000');
  }, 120_000);
});

type Snapshot = {
  readonly paymentMode: string | null;
  readonly totalMinor: number;
  readonly lines: readonly { readonly name: string; readonly amountMinor: number }[];
};

type History = {
  readonly revisions: readonly {
    readonly changedAt: string;
    readonly changedBy: { readonly id: string; readonly name: string } | null;
    readonly reason: string | null;
    readonly before: Snapshot;
    readonly after: Snapshot;
  }[];
};

const history = async (label: string, appointmentId: string) =>
  request(app)
    .get(`/api/v1/appointments/${appointmentId}/charges/history`)
    .set('Authorization', `Bearer ${await tokenFor(label)}`);

describe('reading the history', () => {
  it('lists each correction newest first, with who, when, why, and both sides', async () => {
    const id = await closedVisit();
    await correct('staff', id, { ...ecgByUpi(), reason: 'ECG was done at the visit' });
    await correct('owner', id, {
      charges: [{ serviceId: services.medicine, amountMinor: 12_345 }],
      paymentMode: 'CARD',
    });

    const response = await history('staff', id);
    expect(response.status).toBe(200);
    const { revisions } = jsonBody<History>(response);

    expect(revisions).toHaveLength(2);
    expect(revisions[0]).toMatchObject({
      changedBy: { id: userIds.get('owner'), name: 'History owner' },
      reason: null,
      before: { paymentMode: 'UPI', totalMinor: 80_000 },
      after: {
        paymentMode: 'CARD',
        totalMinor: 12_345,
        lines: [{ name: 'Medicine', amountMinor: 12_345 }],
      },
    });
    expect(revisions[1]).toMatchObject({
      changedBy: { id: userIds.get('staff'), name: 'History staff' },
      reason: 'ECG was done at the visit',
      before: {
        paymentMode: 'CASH',
        totalMinor: 50_000,
        lines: [{ name: 'Consultation', amountMinor: 50_000 }],
      },
      after: {
        paymentMode: 'UPI',
        totalMinor: 80_000,
        lines: [
          { name: 'Consultation', amountMinor: 50_000 },
          { name: 'ECG', amountMinor: 30_000 },
        ],
      },
    });
    // UTC ISO-8601, for the dashboard to show in the clinic's time zone.
    expect(revisions[0]?.changedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  }, 120_000);

  it('answers an empty list for a bill never corrected', async () => {
    const id = await closedVisit();

    const response = await history('owner', id);

    expect(response.status).toBe(200);
    expect(jsonBody<History>(response).revisions).toEqual([]);
  }, 120_000);

  it('shows a doctor their own patient’s history, and no other doctor’s', async () => {
    const id = await closedVisit();
    await correct('staff', id, ecgByUpi());

    const own = await history('doctor', id);
    expect(own.status).toBe(200);
    expect(jsonBody<History>(own).revisions).toHaveLength(1);

    expect((await history('other-doctor', id)).status).toBe(404);
  }, 120_000);

  it('answers another clinic as if the visit did not exist', async () => {
    const id = await closedVisit();
    await correct('staff', id, ecgByUpi());

    expect((await history('other-owner', id)).status).toBe(404);
  }, 120_000);

  it('audits a read with the count only, never a reason or an amount', async () => {
    const id = await closedVisit();
    const reason = 'Wrong service picked at the desk';
    await correct('staff', id, { ...ecgByUpi(), reason });

    expect((await history('owner', id)).status).toBe(200);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'visit.charges_history_read', entityId: id },
        select: { metadata: true, actorUserId: true },
      }),
    );
    expect(audited).toMatchObject({
      actorUserId: userIds.get('owner'),
      metadata: { revisions: 1 },
    });
    expect(JSON.stringify(audited?.metadata)).not.toContain(reason);
    expect(JSON.stringify(audited?.metadata)).not.toContain('80000');
  }, 120_000);
});
