import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { markHoursCollected, nextBookableStart } from './support/clinic-schedule.js';
import { uploadPrescription } from './support/visit-requests.js';

/**
 * What a visit was charged, and how it was paid (D-031).
 *
 * THE INTERESTING TESTS ARE ABOUT WHO DECIDES AN AMOUNT. A fixed price is the server's, so a
 * browser cannot charge another one; an amount is taken only for a service priced at the visit.
 * And a bill is the clinic's own: a doctor reads it, records none, and no other clinic sees it.
 */

vi.mock(import('../src/storage/object-storage.js'), async (importOriginal) => {
  const { storageStub } = await import('./support/storage-stub.js');
  return { ...(await importOriginal()), createObjectStorage: () => storageStub };
});

const PASSWORD = 'correct-horse-battery-staple';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let other: OrganisationGraph;
const services = { ecg: '', medicine: '', otherClinic: '' };
const emails = new Map<string, string>();

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Charges');
    other = await createOrganisationGraph(tx, 'ChargesOther');
    await markHoursCollected(tx, clinic.organisationId);

    // The booked service at ₹500, an extra at a fixed ₹300, and medicines priced at the visit.
    await tx.service.update({
      where: { id: clinic.ids.services ?? '' },
      data: { priceMinor: 50_000 },
    });
    services.ecg = uuidV7();
    services.medicine = uuidV7();
    services.otherClinic = other.ids.services ?? '';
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
      ['other-owner', 'CLINIC_OWNER', other.organisationId],
    ] as const;

    for (const [label, role, organisationId] of users) {
      const id = uuidV7();
      const email = `charges.${label}.${id.slice(-8)}@test.invalid`;
      await tx.user.create({
        data: {
          id,
          organisationId,
          email,
          passwordHash,
          fullName: `Charges ${label}`,
          role,
          status: 'ACTIVE',
        },
      });
      emails.set(label, email);

      if (role === 'DOCTOR') {
        // The fixture's doctor, so `own` covers the visits booked below.
        await tx.doctor.update({ where: { id: clinic.ids.doctors ?? '' }, data: { userId: id } });
      }
    }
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

const book = async (serviceId = clinic.ids.services): Promise<request.Response> =>
  request(app)
    .post('/api/v1/appointments')
    .set('Authorization', `Bearer ${await tokenFor('owner')}`)
    .send({
      patientId: clinic.ids.patients,
      doctorId: clinic.ids.doctors,
      serviceId,
      startAt: nextBookableStart(),
    });

const booked = async (): Promise<string> => {
  const response = await book();
  expect(response.status).toBe(201);
  return jsonBody<{ appointmentId: string }>(response).appointmentId;
};

/** Uploads the prescription and closes the visit with `extra` in the body. */
const closeVisit = async (token: string, appointmentId: string, extra: object) => {
  const uploaded = await uploadPrescription(app, token, appointmentId);
  expect(uploaded.status).toBe(201);
  const { prescriptionId } = jsonBody<{ prescriptionId: string }>(uploaded);

  return request(app)
    .post(`/api/v1/appointments/${appointmentId}/visit`)
    .set('Authorization', `Bearer ${token}`)
    .send({ prescriptionId, ...extra });
};

type Billing = {
  readonly totalMinor: number;
  readonly paymentMode: string | null;
  readonly charges: readonly { readonly name: string; readonly amountMinor: number }[];
};

const read = async (token: string, appointmentId: string) =>
  jsonBody<{ readonly status: string; readonly billing: Billing | null }>(
    await request(app)
      .get(`/api/v1/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${token}`),
  );

const correct = async (token: string, appointmentId: string, body: object) =>
  request(app)
    .put(`/api/v1/appointments/${appointmentId}/charges`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);

describe('billing a visit as it is closed', () => {
  it('charges the booked and fixed services at their prices, and an amount for medicines', async () => {
    const token = await tokenFor('staff');
    const id = await booked();

    const done = await closeVisit(token, id, {
      charges: [
        { serviceId: clinic.ids.services },
        { serviceId: services.ecg },
        { serviceId: services.medicine, amountMinor: 12_345 },
      ],
      paymentMode: 'UPI',
    });
    expect(done.status).toBe(204);

    const view = await read(token, id);
    expect(view.status).toBe('COMPLETED');
    expect(view.billing).toMatchObject({
      totalMinor: 50_000 + 30_000 + 12_345,
      paymentMode: 'UPI',
      charges: [
        { name: 'Consultation', amountMinor: 50_000 },
        { name: 'ECG', amountMinor: 30_000 },
        { name: 'Medicine', amountMinor: 12_345 },
      ],
    });
  }, 120_000);

  it('refuses another amount for a fixed price, and leaves the visit open', async () => {
    const token = await tokenFor('staff');
    const id = await booked();

    const done = await closeVisit(token, id, {
      charges: [{ serviceId: services.ecg, amountMinor: 1 }],
      paymentMode: 'CASH',
    });

    expect(done.status).toBe(400);
    expect(problemBody(done).detail).toContain('fixed price');
    expect((await read(token, id)).status).not.toBe('COMPLETED');
  }, 120_000);

  it('asks for the amount of a service priced at the visit', async () => {
    const token = await tokenFor('staff');
    const id = await booked();

    const done = await closeVisit(token, id, {
      charges: [{ serviceId: services.medicine }],
      paymentMode: 'CASH',
    });

    expect(done.status).toBe(400);
    expect(problemBody(done).detail).toContain('Enter the amount for Medicine');
  }, 120_000);

  it('refuses charges with no payment mode, and a service from another clinic', async () => {
    const token = await tokenFor('staff');
    const id = await booked();

    expect((await closeVisit(token, id, { charges: [{ serviceId: services.ecg }] })).status).toBe(
      400,
    );
    expect(
      (
        await closeVisit(token, id, {
          charges: [{ serviceId: services.otherClinic }],
          paymentMode: 'CASH',
        })
      ).status,
    ).toBe(400);
  }, 120_000);

  it('still closes a visit with no bill, as before', async () => {
    const token = await tokenFor('doctor');
    const id = await booked();

    expect((await closeVisit(token, id, {})).status).toBe(204);
    expect((await read(token, id)).billing).toBeNull();
  }, 120_000);
});

describe('correcting a closed visit’s charges', () => {
  it('replaces the bill, and audits the change without an amount', async () => {
    const token = await tokenFor('owner');
    const id = await booked();
    await closeVisit(token, id, {
      charges: [{ serviceId: clinic.ids.services }],
      paymentMode: 'CASH',
    });

    const corrected = await correct(token, id, {
      charges: [
        { serviceId: clinic.ids.services },
        { serviceId: services.medicine, amountMinor: 9_900 },
      ],
      paymentMode: 'CARD',
    });
    expect(corrected.status).toBe(204);

    const view = await read(token, id);
    expect(view.billing).toMatchObject({ totalMinor: 59_900, paymentMode: 'CARD' });
    expect(view.billing?.charges).toHaveLength(2);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'visit.charges_updated', entityId: id },
        select: { metadata: true },
      }),
    );
    expect(audited?.metadata).toMatchObject({ chargeLines: 2, paymentMode: 'CARD' });
    expect(JSON.stringify(audited?.metadata)).not.toContain('9900');
  }, 120_000);

  it('bills only a closed visit', async () => {
    const id = await booked();
    const response = await correct(await tokenFor('owner'), id, {
      charges: [{ serviceId: services.ecg }],
      paymentMode: 'CASH',
    });

    expect(response.status).toBe(409);
  }, 120_000);
});

describe('who sees and records a bill', () => {
  it('shows a doctor the bill on their own patient’s visit, and lets them change none', async () => {
    const id = await booked();
    await closeVisit(await tokenFor('staff'), id, {
      charges: [{ serviceId: services.ecg }],
      paymentMode: 'UPI',
    });
    const doctor = await tokenFor('doctor');

    expect((await read(doctor, id)).billing?.totalMinor).toBe(30_000);
    expect(
      (await correct(doctor, id, { charges: [{ serviceId: services.ecg }], paymentMode: 'CASH' }))
        .status,
    ).toBe(403);
  }, 120_000);

  it('answers another clinic as if the visit did not exist', async () => {
    const id = await booked();
    await closeVisit(await tokenFor('staff'), id, {
      charges: [{ serviceId: services.ecg }],
      paymentMode: 'UPI',
    });

    const response = await correct(await tokenFor('other-owner'), id, {
      charges: [],
      paymentMode: null,
    });

    expect(response.status).toBe(404);
  }, 120_000);
});

describe('a service that cannot be booked', () => {
  it('is refused at booking, while it can still be charged', async () => {
    const response = await book(services.medicine);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  }, 120_000);
});

describe('pricing a service at the visit', () => {
  const servicePath = () => `/api/v1/organisations/${clinic.organisationId}/services`;

  it('clears the fixed price when a service switches to a price at the visit', async () => {
    const token = await tokenFor('owner');
    const created = await request(app)
      .post(servicePath())
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Dressing', durationMinutes: 20, priceMinor: 20_000, active: true });
    expect(created.status).toBe(201);
    const { serviceId } = jsonBody<{ serviceId: string }>(created);

    const switched = await request(app)
      .patch(`${servicePath()}/${serviceId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ priceAtVisit: true });
    expect(switched.status).toBeLessThan(300);

    const row = await asPlatform(ownerClient(), (tx) =>
      tx.service.findUnique({
        where: { id: serviceId },
        select: { priceMinor: true, priceAtVisit: true, bookable: true },
      }),
    );
    expect(row).toEqual({ priceMinor: null, priceAtVisit: true, bookable: true });
  }, 120_000);

  it('refuses a fixed price and a price at the visit together', async () => {
    const response = await request(app)
      .post(servicePath())
      .set('Authorization', `Bearer ${await tokenFor('owner')}`)
      .send({
        name: 'Both',
        durationMinutes: 20,
        priceMinor: 100,
        active: true,
        priceAtVisit: true,
      });

    expect(response.status).toBe(400);
  }, 120_000);
});
