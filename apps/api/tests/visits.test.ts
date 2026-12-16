import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { clinicDayOf, addDays } from '@clinicai/shared';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/common/passwords.js';
import { uuidV7 } from '../src/common/uuid.js';
import { jsonBody, problemBody } from '../src/test-support/http.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';
import { bookableLocal, markHoursCollected, nextBookableStart } from './support/clinic-schedule.js';
import { JPEG_BYTES, PDF_BYTES, stored } from './support/storage-stub.js';
import { recordVisit, uploadPrescription } from './support/visit-requests.js';
import { catchUpPendingFollowUpTiers } from '../src/modules/appointments/appointments.service.js';

/**
 * Closing a visit (D-024): the prescription photo or PDF, required, and a follow-up date,
 * optional, recorded by any clinic role.
 */

// No S3 server in this suite: storage is stubbed, and the real client has its own test.
vi.mock(import('../src/storage/object-storage.js'), async (importOriginal) => {
  const { storageStub } = await import('./support/storage-stub.js');
  return { ...(await importOriginal()), createObjectStorage: () => storageStub };
});

const PASSWORD = 'correct-horse-battery-staple';
const TIME_ZONE = 'Asia/Kolkata';
const app = createApp({ readiness: () => Promise.resolve() });

let clinic: OrganisationGraph;
let other: OrganisationGraph;
const emails = new Map<string, string>();
const userIds = new Map<string, string>();

beforeAll(async () => {
  const passwordHash = await hashPassword(PASSWORD);

  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Visits');
    other = await createOrganisationGraph(tx, 'VisitsOther');
    await markHoursCollected(tx, clinic.organisationId);
    await markHoursCollected(tx, other.organisationId);

    const users = [
      ['owner', 'CLINIC_OWNER', clinic.organisationId],
      ['staff', 'STAFF', clinic.organisationId],
      ['admin', 'SUPER_ADMIN', null],
      ['other-owner', 'CLINIC_OWNER', other.organisationId],
    ] as const;

    for (const [label, role, organisationId] of users) {
      const id = uuidV7();
      const email = `visits.${label}.${id.slice(-8)}@test.invalid`;
      await tx.user.create({
        data: {
          id,
          organisationId,
          email,
          passwordHash,
          fullName: `Visits ${label}`,
          role,
          status: 'ACTIVE',
        },
      });
      emails.set(label, email);
      userIds.set(label, id);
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

const book = async (): Promise<string> => {
  const response = await request(app)
    .post('/api/v1/appointments')
    .set('Authorization', `Bearer ${await tokenFor('owner')}`)
    .send({
      patientId: clinic.ids.patients,
      doctorId: clinic.ids.doctors,
      serviceId: clinic.ids.services,
      startAt: nextBookableStart(),
    });
  expect(response.status).toBe(201);
  return jsonBody<{ appointmentId: string }>(response).appointmentId;
};

const visit = async (token: string, appointmentId: string, body: Record<string, unknown>) =>
  request(app)
    .post(`/api/v1/appointments/${appointmentId}/visit`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);

const appointment = async (token: string, appointmentId: string) =>
  jsonBody<{
    readonly status: string;
    readonly prescription: { readonly id: string; readonly contentType: string } | null;
    readonly followUp: { readonly dueAt: string; readonly notes: string | null } | null;
  }>(
    await request(app)
      .get(`/api/v1/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${token}`),
  );

const today = (): string => clinicDayOf(new Date(), TIME_ZONE);

describe('closing a visit', () => {
  it('lets the front desk upload the prescription, mark the visit and set a follow-up', async () => {
    const token = await tokenFor('staff');
    const id = await book();

    const uploaded = await uploadPrescription(app, token, id);
    expect(uploaded.status).toBe(201);
    const { prescriptionId } = jsonBody<{ prescriptionId: string }>(uploaded);
    // Ids only in the key, organisation first: never a name.
    expect(stored.at(-1)).toEqual({
      key: `prescriptions/${clinic.organisationId}/${prescriptionId}`,
      contentType: 'image/jpeg',
      size: JPEG_BYTES.length,
    });

    const dueOn = addDays(today(), 7);
    const done = await visit(token, id, {
      prescriptionId,
      followUp: { dueOn, notes: 'Review the ECG.' },
    });
    expect(done.status).toBe(200);

    const view = await appointment(token, id);
    expect(view.status).toBe('COMPLETED');
    expect(view.prescription).toMatchObject({ id: prescriptionId, contentType: 'image/jpeg' });
    expect(view.followUp?.notes).toBe('Review the ECG.');
    expect(clinicDayOf(new Date(view.followUp?.dueAt ?? ''), TIME_ZONE)).toBe(dueOn);

    // Whoever closed the visit owns the follow-up, which is what a STAFF grant reads.
    const followUp = await asPlatform(ownerClient(), (tx) =>
      tx.followUp.findFirstOrThrow({
        where: { appointmentId: id },
        select: { assignedUserId: true },
      }),
    );
    expect(followUp.assignedUserId).toBe(userIds.get('staff'));
  }, 120_000);

  it('takes a PDF, and no follow-up at all', async () => {
    const token = await tokenFor('owner');
    const id = await book();
    const uploaded = await request(app)
      .post(`/api/v1/appointments/${id}/prescription`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/pdf')
      .send(PDF_BYTES);
    expect(uploaded.status).toBe(201);

    const { prescriptionId } = jsonBody<{ prescriptionId: string }>(uploaded);
    expect((await visit(token, id, { prescriptionId })).status).toBe(200);
    expect((await appointment(token, id)).followUp).toBeNull();
  }, 120_000);

  it('refuses a file that only claims to be a photo', async () => {
    const response = await request(app)
      .post(`/api/v1/appointments/${await book()}/prescription`)
      .set('Authorization', `Bearer ${await tokenFor('owner')}`)
      .set('Content-Type', 'image/jpeg')
      .send(Buffer.from('<html>not a photo</html>'));

    expect(response.status).toBe(400);
    expect(problemBody(response).detail).toBe(
      'The prescription must be a photo (JPEG or PNG) or a PDF.',
    );
  });

  it('refuses a type it does not take before reading it', async () => {
    const response = await request(app)
      .post(`/api/v1/appointments/${await book()}/prescription`)
      .set('Authorization', `Bearer ${await tokenFor('owner')}`)
      .set('Content-Type', 'text/plain')
      .send('a note');

    expect(response.status).toBe(400);
  });

  it('never completes a visit without its own uploaded prescription', async () => {
    const token = await tokenFor('owner');
    const id = await book();
    const elsewhere = await book();
    const theirs = jsonBody<{ prescriptionId: string }>(
      await uploadPrescription(app, token, elsewhere),
    ).prescriptionId;

    const response = await visit(token, id, { prescriptionId: theirs });

    expect(response.status).toBe(400);
    expect(problemBody(response).detail).toBe('Upload the prescription for this visit first.');
    // Left open: a desk booking is confirmed as it is made (D-027).
    expect((await appointment(token, id)).status).toBe('CONFIRMED');
  }, 120_000);

  it('refuses a follow-up in the past, and leaves the visit open', async () => {
    const token = await tokenFor('owner');
    const id = await book();
    const { prescriptionId } = jsonBody<{ prescriptionId: string }>(
      await uploadPrescription(app, token, id),
    );

    const response = await visit(token, id, {
      prescriptionId,
      followUp: { dueOn: addDays(today(), -1) },
    });

    expect(response.status).toBe(400);
    // Left open: a desk booking is confirmed as it is made (D-027).
    expect((await appointment(token, id)).status).toBe('CONFIRMED');
  }, 120_000);

  it('records a visit once, however often it is submitted', async () => {
    const token = await tokenFor('owner');
    const id = await book();
    const prescriptionId = await recordVisit(app, token, id);

    expect((await visit(token, id, { prescriptionId })).status).not.toBe(200);
  }, 120_000);

  it('takes no prescription for a cancelled appointment', async () => {
    const token = await tokenFor('owner');
    const id = await book();
    await request(app)
      .post(`/api/v1/appointments/${id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: null });

    expect((await uploadPrescription(app, token, id)).status).toBe(409);
  }, 120_000);
});

describe('reading a prescription back', () => {
  it('serves the file as a short-lived signed URL, and audits the access', async () => {
    const token = await tokenFor('staff');
    const prescriptionId = await recordVisit(app, token, await book());

    const response = await request(app)
      .get(`/api/v1/prescriptions/${prescriptionId}/file-url`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(jsonBody<{ url: string }>(response).url).toContain(prescriptionId);

    const audited = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'prescription.file_accessed', entityId: prescriptionId },
        select: { metadata: true },
      }),
    );
    // Never the key or the URL: a signed URL is a credential while it lasts.
    expect(JSON.stringify(audited?.metadata)).not.toContain('prescriptions/');
  }, 120_000);
});

describe('who may close a visit', () => {
  it('refuses a platform role outright', async () => {
    const response = await uploadPrescription(app, await tokenFor('admin'), await book());
    expect(response.status).toBe(403);
  });

  it('answers another clinic as if the appointment did not exist', async () => {
    const owner = await tokenFor('owner');
    const id = await book();
    const prescriptionId = await recordVisit(app, owner, await book());
    const stranger = await tokenFor('other-owner');

    expect((await uploadPrescription(app, stranger, id)).status).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/v1/prescriptions/${prescriptionId}/file-url`)
          .set('Authorization', `Bearer ${stranger}`)
      ).status,
    ).toBe(404);
  }, 120_000);
});

describe('a follow-up date books the follow-up (2026-12-01)', () => {
  const closeWithFollowUp = async (dueOn: string) => {
    const token = await tokenFor('staff');
    const id = await book();
    const uploaded = await uploadPrescription(app, token, id);
    const { prescriptionId } = jsonBody<{ prescriptionId: string }>(uploaded);
    const done = await visit(token, id, { prescriptionId, followUp: { dueOn, notes: null } });
    expect(done.status).toBe(200);
    return {
      token,
      booked: jsonBody<{ followUpAppointment: { id: string; startAt: string } | null }>(done)
        .followUpAppointment,
    };
  };

  it('books the first free time that day, with the same patient, doctor and service', async () => {
    // A Monday four weeks out, which no other test books: its first free time is opening.
    const { date } = bookableLocal(16 * 4);
    const { token, booked } = await closeWithFollowUp(date);

    expect(booked).not.toBeNull();
    const followUp = jsonBody<{
      readonly status: string;
      readonly startAt: string;
      readonly patient: { readonly id: string };
      readonly doctor: { readonly id: string };
      readonly service: { readonly id: string } | null;
    }>(
      await request(app)
        .get(`/api/v1/appointments/${booked?.id ?? ''}`)
        .set('Authorization', `Bearer ${token}`),
    );
    expect(followUp).toMatchObject({
      status: 'CONFIRMED',
      startAt: booked?.startAt,
      patient: { id: clinic.ids.patients },
      doctor: { id: clinic.ids.doctors },
      service: { id: clinic.ids.services },
    });
    expect(clinicDayOf(new Date(followUp.startAt), TIME_ZONE)).toBe(date);
    // 09:00 in the clinic, the day's first time.
    expect(new Date(followUp.startAt).toISOString()).toBe(
      new Date(`${date}T03:30:00.000Z`).toISOString(),
    );
  }, 120_000);

  it('books nothing when the day offers no time, and leaves it to the desk', async () => {
    // Past the fixture's 60 days of advance booking: no time can be offered.
    const { booked } = await closeWithFollowUp(addDays(today(), 90));

    expect(booked).toBeNull();
  }, 120_000);
});

/**
 * A FOLLOW-UP BOOKED BY PHONE BEFORE THE VISIT HAPPENED (D-035, amended 2026-12-11). On the
 * test call the first visit was still only booked, so the agent's follow-up three days later
 * went in as the open-ended tier with its fee left to reception. Marking the visit done now
 * tiers it again, but only while it still awaits reception.
 */
describe('marking a visit done re-tiers the phone bookings still awaiting reception', () => {
  const HOUR_MS = 3_600_000;
  const DAY_MS = 24 * HOUR_MS;

  it('moves a pending agent follow-up to the tier its gap now falls in, and nothing else', async () => {
    const organisationId = clinic.organisationId;
    /**
     * A doctor of its own, with no time off. The fixture doctor is off from 24 to 26 December
     * 2026, so on the days when one of these bookings fell inside that, the doctor was not
     * free and the booking rightly stayed for reception: the test failed on the calendar.
     */
    const doctorId = uuidV7();
    const ids = {
      patient: uuidV7(),
      within18: uuidV7(),
      within48: uuidV7(),
      open: uuidV7(),
      visit: uuidV7(),
      pending: uuidV7(),
      confirmed: uuidV7(),
      desk: uuidV7(),
      blocked: uuidV7(),
      blocker: uuidV7(),
      longerFree: uuidV7(),
    };
    const visitAt = new Date(Date.now() - 2 * HOUR_MS);
    const at = (days: number): Date => new Date(visitAt.getTime() + days * DAY_MS);

    await asPlatform(ownerClient(), async (tx) => {
      await tx.doctor.create({
        data: { id: doctorId, organisationId, fullName: 'Retier Doctor' },
      });
      await tx.patient.create({
        data: {
          id: ids.patient,
          organisationId,
          fullName: 'Retier Patient',
          phone: '+919812377001',
        },
      });
      const service = (id: string, months: number | null, minutes: number, rupees: number) =>
        tx.service.create({
          data: {
            id,
            organisationId,
            name: `Follow-up ${String(months ?? 'open')}`,
            durationMinutes: minutes,
            priceMinor: rupees * 100,
            visitRule: 'FOLLOW_UP',
            followUpWithinMonths: months,
          },
        });
      await service(ids.within18, 18, 15, 3700);
      await service(ids.within48, 48, 10, 4500);
      await service(ids.open, null, 30, 6000);

      const booking = (
        id: string,
        startAt: Date,
        serviceId: string,
        minutes: number,
        status: 'SCHEDULED' | 'CONFIRMED',
        source: 'VOICE_AGENT' | 'DASHBOARD',
      ) =>
        tx.appointment.create({
          data: {
            id,
            organisationId,
            patientId: ids.patient,
            doctorId,
            serviceId,
            startAt,
            endAt: new Date(startAt.getTime() + minutes * 60_000),
            status,
            source,
            priceMinor: 600000,
          },
        });
      await booking(ids.visit, visitAt, clinic.ids.services ?? '', 30, 'CONFIRMED', 'DASHBOARD');
      await booking(ids.pending, at(3), ids.open, 30, 'SCHEDULED', 'VOICE_AGENT');
      await booking(ids.confirmed, at(4), ids.open, 30, 'CONFIRMED', 'VOICE_AGENT');
      await booking(ids.desk, at(5), ids.open, 30, 'SCHEDULED', 'DASHBOARD');
      // Its tier is the 15-minute one, longer than the 10 minutes it holds, and the next five
      // minutes are another booking's: it stays for reception.
      await booking(ids.blocked, at(6), ids.within48, 10, 'SCHEDULED', 'VOICE_AGENT');
      await booking(
        ids.blocker,
        new Date(at(6).getTime() + 10 * 60_000),
        clinic.ids.services ?? '',
        30,
        'CONFIRMED',
        'DASHBOARD',
      );
      // The same, with the doctor free after it: it moves, and takes the longer time.
      await booking(ids.longerFree, at(8), ids.within48, 10, 'SCHEDULED', 'VOICE_AGENT');
    });

    await recordVisit(app, await tokenFor('owner'), ids.visit);

    const rows = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findMany({
        where: {
          id: { in: [ids.pending, ids.confirmed, ids.desk, ids.blocked, ids.longerFree] },
        },
        select: { id: true, serviceId: true, startAt: true, endAt: true, priceMinor: true },
      }),
    );
    const row = (id: string) => rows.find((candidate) => candidate.id === id);

    expect(row(ids.pending)).toMatchObject({ serviceId: ids.within18, priceMinor: 370000 });
    const pending = row(ids.pending);
    expect((pending?.endAt.getTime() ?? 0) - (pending?.startAt.getTime() ?? 0)).toBe(15 * 60_000);
    expect(row(ids.confirmed)?.serviceId).toBe(ids.open);
    expect(row(ids.desk)?.serviceId).toBe(ids.open);
    expect(row(ids.blocked)?.serviceId).toBe(ids.within48);
    const longer = row(ids.longerFree);
    expect(longer?.serviceId).toBe(ids.within18);
    expect((longer?.endAt.getTime() ?? 0) - (longer?.startAt.getTime() ?? 0)).toBe(15 * 60_000);

    const audits = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findMany({
        where: { organisationId, action: 'appointment.service_retiered' },
        select: { entityId: true, metadata: true },
      }),
    );
    expect(audits).toHaveLength(2);
    expect(audits).toEqual(
      expect.arrayContaining([
        { entityId: ids.pending, metadata: { fromServiceId: ids.open, toServiceId: ids.within18 } },
        {
          entityId: ids.longerFree,
          metadata: { fromServiceId: ids.within48, toServiceId: ids.within18 },
        },
      ]),
    );
  });
});

/**
 * THE CATCH-UP (2026-12-11). On the test call the visit was marked done while the API still ran
 * the code without the rule, so the phone booking after it kept the open-ended tier. The one-off
 * script applies the rule to every such booking, and changes nothing the second time.
 */
describe('the one-off catch-up of phone follow-ups booked before their visit was marked done', () => {
  it('moves them to their tier once, and leaves confirmed bookings alone', async () => {
    const HOUR_MS = 3_600_000;
    let catchUp: OrganisationGraph | undefined;
    const ids = {
      patient: uuidV7(),
      within18: uuidV7(),
      open: uuidV7(),
      visit: uuidV7(),
      pending: uuidV7(),
      confirmed: uuidV7(),
    };
    const visitAt = new Date(Date.now() - 2 * HOUR_MS);
    const later = (days: number): Date => new Date(visitAt.getTime() + days * 24 * HOUR_MS);

    await asPlatform(ownerClient(), async (tx) => {
      catchUp = await createOrganisationGraph(tx, 'VisitsCatchUp');
      const organisationId = catchUp.organisationId;
      await tx.patient.create({
        data: { id: ids.patient, organisationId, fullName: 'Catch Up', phone: '+919812377011' },
      });
      for (const [id, months, minutes] of [
        [ids.within18, 18, 15],
        [ids.open, null, 30],
      ] as const) {
        await tx.service.create({
          data: {
            id,
            organisationId,
            name: `Follow-up ${String(months ?? 'open')}`,
            durationMinutes: minutes,
            priceMinor: 100_000,
            visitRule: 'FOLLOW_UP',
            followUpWithinMonths: months,
          },
        });
      }
      const row = (
        id: string,
        startAt: Date,
        serviceId: string,
        status: 'COMPLETED' | 'SCHEDULED' | 'CONFIRMED',
        source: 'DASHBOARD' | 'VOICE_AGENT',
      ) =>
        tx.appointment.create({
          data: {
            id,
            organisationId,
            patientId: ids.patient,
            doctorId: catchUp?.ids.doctors ?? '',
            serviceId,
            startAt,
            endAt: new Date(startAt.getTime() + 30 * 60_000),
            status,
            source,
          },
        });
      // Marked done already, as the old code left it: nothing re-tiered the booking after it.
      await row(ids.visit, visitAt, catchUp.ids.services ?? '', 'COMPLETED', 'DASHBOARD');
      await row(ids.pending, later(3), ids.open, 'SCHEDULED', 'VOICE_AGENT');
      await row(ids.confirmed, later(4), ids.open, 'CONFIRMED', 'VOICE_AGENT');
    });

    const first = await catchUpPendingFollowUpTiers();
    const second = await catchUpPendingFollowUpTiers();

    const rows = await asPlatform(ownerClient(), (tx) =>
      tx.appointment.findMany({
        where: { id: { in: [ids.pending, ids.confirmed] } },
        select: { id: true, serviceId: true },
      }),
    );
    expect(rows.find((row) => row.id === ids.pending)?.serviceId).toBe(ids.within18);
    expect(rows.find((row) => row.id === ids.confirmed)?.serviceId).toBe(ids.open);
    expect(first.moved).toBeGreaterThanOrEqual(1);
    expect(second.patients).toBeGreaterThanOrEqual(1);

    const audits = await asPlatform(ownerClient(), (tx) =>
      tx.auditLog.findMany({
        where: { entityId: ids.pending, action: 'appointment.service_retiered' },
        select: { organisationId: true },
      }),
    );
    // Moved once: the second run found it already on its tier. The counts are every clinic's,
    // since other suites run alongside, so the audit trail is what proves it for this booking.
    expect(audits).toEqual([{ organisationId: catchUp?.organisationId }]);
  });
});
