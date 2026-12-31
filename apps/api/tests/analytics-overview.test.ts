import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidV7 } from '../src/common/uuid.js';
import { figures, overview, windowFor } from '../src/modules/analytics/analytics.service.js';
import type { Principal } from '../src/common/permissions.js';
import { asPlatform, disconnectAll, ownerClient } from './support/db.js';
import { createOrganisationGraph, type OrganisationGraph } from './support/fixtures.js';

/**
 * The overview's figures against rows written for the purpose.
 *
 * WORKED EXAMPLES, NOT READ-BACKS. Every expected number below is stated with the arithmetic
 * that produces it, from rows this file writes. A test that asserted whatever the service
 * returned on its first run would pass for a service that counted wrongly forever.
 *
 * "Now" is fixed at 2026-11-03T06:30Z, which is 12:00 on Tuesday 3 November in Kolkata, so
 * "the last 7 days" is 28 Oct to 3 Nov inclusive and the previous 7 are 21 to 27 Oct.
 */

const NOW = new Date('2026-11-03T06:30:00.000Z');

let clinic: OrganisationGraph;
let other: OrganisationGraph;
let owner: Principal;

/** Kolkata 10:00 on `day`, as UTC. */
const at = (day: string, hour = 10): Date =>
  new Date(`${day}T${String(hour - 5).padStart(2, '0')}:30:00.000Z`);

beforeAll(async () => {
  await asPlatform(ownerClient(), async (tx) => {
    clinic = await createOrganisationGraph(tx, 'Overview');
    other = await createOrganisationGraph(tx, 'OverviewOther');

    /**
     * The fixture's own appointment (created now, by the dashboard) and call (completed,
     * created now) are moved well outside both windows, so every figure below comes only
     * from rows this file writes.
     */
    await tx.appointment.updateMany({
      where: { organisationId: clinic.organisationId },
      data: { createdAt: new Date('2025-01-01T00:00:00.000Z') },
    });
    await tx.call.updateMany({
      where: { organisationId: clinic.organisationId },
      data: { startedAt: new Date('2025-01-01T00:00:00.000Z') },
    });

    // A ₹500 service (50,000 paise), a realistic price on the rows below.
    await tx.service.update({
      where: { id: clinic.ids.services ?? '' },
      data: { priceMinor: 50_000, durationMinutes: 30 },
    });

    const appointment = (
      createdAt: Date,
      source: 'VOICE_AGENT' | 'DASHBOARD',
      status: 'SCHEDULED' | 'CONFIRMED',
      startAt: Date,
    ) =>
      tx.appointment.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          patientId: clinic.ids.patients ?? '',
          doctorId: clinic.ids.doctors ?? '',
          serviceId: clinic.ids.services ?? '',
          startAt,
          endAt: new Date(startAt.getTime() + 30 * 60_000),
          status,
          source,
          createdAt,
        },
      });

    // Distinct start times, spaced, so the exclusion constraint never sees an overlap.
    const slot = (index: number): Date => new Date(Date.UTC(2026, 11, 1 + index, 4, 0));

    // THIS WEEK: three AI bookings (28 Oct, 1 Nov, 3 Nov) and one dashboard booking.
    const moved = await appointment(at('2026-10-28'), 'VOICE_AGENT', 'CONFIRMED', slot(0));
    await appointment(at('2026-11-01'), 'VOICE_AGENT', 'SCHEDULED', slot(1));
    await appointment(at('2026-11-03', 9), 'VOICE_AGENT', 'SCHEDULED', slot(2));
    await appointment(at('2026-11-02'), 'DASHBOARD', 'CONFIRMED', slot(3));
    // LAST WEEK: one AI booking (22 Oct).
    await appointment(at('2026-10-22'), 'VOICE_AGENT', 'CONFIRMED', slot(4));

    /**
     * The 28 Oct AI booking, moved by a receptionist on 2 Nov, as the reschedule path writes it:
     * the original cancelled, and a new row that inherits the agent as its source and points
     * back at it. Counting by source alone made this a fourth AI booking.
     */
    await tx.appointment.update({
      where: { id: moved.id },
      data: { status: 'CANCELLED', cancelledAt: at('2026-11-02') },
    });
    await tx.appointment.create({
      data: {
        id: uuidV7(),
        organisationId: clinic.organisationId,
        patientId: clinic.ids.patients ?? '',
        doctorId: clinic.ids.doctors ?? '',
        serviceId: clinic.ids.services ?? '',
        startAt: slot(5),
        endAt: new Date(slot(5).getTime() + 30 * 60_000),
        status: 'CONFIRMED',
        source: 'VOICE_AGENT',
        rescheduledFromId: moved.id,
        createdAt: at('2026-11-02'),
      },
    });

    const call = (
      startedAt: Date,
      status: 'COMPLETED' | 'MISSED' | 'FAILED',
      outcome: 'NONE' | 'BOOKED' = 'NONE',
      needsAttention = false,
    ) =>
      tx.call.create({
        data: {
          id: uuidV7(),
          organisationId: clinic.organisationId,
          externalCallId: `20261103/overview_${uuidV7()}`,
          direction: 'INBOUND',
          status,
          outcome,
          fromE164: '+919812300001',
          toE164: '+918000000001',
          startedAt,
          needsAttention,
        },
      });

    // THIS WEEK: four answered (two on 3 Nov, one the agent flagged), one missed, one failed.
    await call(at('2026-10-29'), 'COMPLETED', 'BOOKED');
    await call(at('2026-11-02'), 'COMPLETED', 'NONE', true);
    await call(at('2026-11-03', 9), 'COMPLETED');
    await call(at('2026-11-03', 11), 'COMPLETED', 'BOOKED');
    await call(at('2026-10-30'), 'MISSED');
    await call(at('2026-11-01'), 'FAILED');
    // LAST WEEK: two answered, three missed.
    await call(at('2026-10-23'), 'COMPLETED');
    await call(at('2026-10-24'), 'COMPLETED');
    await call(at('2026-10-25'), 'MISSED');
    await call(at('2026-10-25', 12), 'MISSED');
    await call(at('2026-10-26'), 'MISSED');

    // Another clinic's busy week, which must contribute nothing to ours.
    for (let index = 0; index < 5; index += 1) {
      await tx.call.create({
        data: {
          id: uuidV7(),
          organisationId: other.organisationId,
          externalCallId: `20261103/other_${uuidV7()}`,
          direction: 'INBOUND',
          status: 'COMPLETED',
          fromE164: '+919812300002',
          toE164: '+918000000002',
          startedAt: at('2026-11-02'),
        },
      });
    }

    const ownerRow = await tx.user.create({
      data: {
        id: uuidV7(),
        organisationId: clinic.organisationId,
        email: `overview.owner.${Date.now()}@test.invalid`,
        passwordHash: 'x',
        fullName: 'Overview Owner',
        role: 'CLINIC_OWNER',
        status: 'ACTIVE',
      },
    });

    owner = { userId: ownerRow.id, role: 'CLINIC_OWNER', organisationId: clinic.organisationId };
  });
}, 180_000);

afterAll(async () => {
  await disconnectAll();
});

describe('the window', () => {
  it('is seven clinic days ending today, and the seven before', () => {
    const window = windowFor('7d', NOW, 'Asia/Kolkata');

    expect(window.days).toEqual([
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
      '2026-11-03',
    ]);
    // Kolkata midnight on 28 Oct is 18:30 UTC on the 27th.
    expect(window.from.toISOString()).toBe('2026-10-27T18:30:00.000Z');
    expect(window.previousFrom.toISOString()).toBe('2026-10-20T18:30:00.000Z');
  });

  it('compares this month with the same number of days at the start of last month', () => {
    const window = windowFor('month', NOW, 'Asia/Kolkata');

    // Three days of November against three of October, not against all thirty-one: a
    // partial month against a whole one would make every month look like a collapse.
    expect(window.days).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);
    expect(window.previousFrom.toISOString()).toBe('2026-09-30T18:30:00.000Z');
    expect(window.previousTo.toISOString()).toBe('2026-10-03T18:30:00.000Z');
  });
});

describe('the totals the platform team reads', () => {
  const superAdmin: Principal = {
    userId: uuidV7(),
    role: 'SUPER_ADMIN',
    organisationId: undefined,
  };

  it('counts bookings by when they were made, and who made them', async () => {
    const result = await figures(superAdmin, clinic.organisationId, '7d', NOW);

    // The overview's own figures: four answered, and three AI bookings, the moved one once.
    expect(result.callsAnswered).toBe(4);
    expect(result.bookedByAi).toBe(3);
    // The dashboard booking of 2 Nov. The move on the same day is not a new booking.
    expect(result.bookedByStaff).toBe(1);
  });

  it('counts visits by the day of the visit, and patients by when they were added', async () => {
    await asPlatform(ownerClient(), async (tx) => {
      const visit = (day: string, hour: number, status: 'COMPLETED' | 'CANCELLED' | 'NO_SHOW') =>
        tx.appointment.create({
          data: {
            id: uuidV7(),
            organisationId: other.organisationId,
            patientId: other.ids.patients ?? '',
            doctorId: other.ids.doctors ?? '',
            serviceId: other.ids.services ?? '',
            startAt: at(day, hour),
            endAt: new Date(at(day, hour).getTime() + 30 * 60_000),
            status,
            source: 'DASHBOARD',
            createdAt: new Date('2025-01-01T00:00:00.000Z'),
            ...(status === 'CANCELLED' ? { cancelledAt: at(day, hour) } : {}),
          },
        });
      const patient = (createdAt: Date, deletedAt: Date | null = null) =>
        tx.patient.create({
          data: {
            id: uuidV7(),
            organisationId: other.organisationId,
            fullName: 'Figures Synthetic',
            phone: '+919812300003',
            createdAt,
            deletedAt,
          },
        });

      // In the week: two completed, one cancelled, one who did not come. Before it: one completed.
      await visit('2026-10-28', 10, 'COMPLETED');
      await visit('2026-11-03', 11, 'COMPLETED');
      await visit('2026-11-01', 10, 'CANCELLED');
      await visit('2026-11-02', 10, 'NO_SHOW');
      await visit('2026-10-27', 10, 'COMPLETED');
      // Two added in the week, one of them deleted since, and one added before it.
      await patient(at('2026-10-30'));
      await patient(at('2026-10-31'), at('2026-11-01'));
      await patient(at('2026-10-20'));
    });

    expect(await figures(superAdmin, other.organisationId, '7d', NOW)).toEqual({
      range: '7d',
      callsAnswered: 5,
      bookedByAi: 0,
      bookedByStaff: 0,
      visitsCompleted: 2,
      cancelled: 1,
      noShows: 1,
      newPatients: 1,
    });
    // Thirty days ending 3 Nov start on 5 Oct, so they take in the visit and the patient before.
    const month = await figures(superAdmin, other.organisationId, '30d', NOW);
    expect(month.visitsCompleted).toBe(3);
    expect(month.newPatients).toBe(2);
  });

  it('answers a clinic owner about their own clinic, and no other', async () => {
    expect((await figures(owner, undefined, '7d', NOW)).callsAnswered).toBe(4);
    await expect(figures(owner, other.organisationId, '7d', NOW)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('counts nothing for a doctor whose login is linked to no doctor', async () => {
    const doctor: Principal = {
      userId: uuidV7(),
      role: 'DOCTOR',
      organisationId: clinic.organisationId,
    };

    expect(await figures(doctor, undefined, '7d', NOW)).toMatchObject({
      callsAnswered: 0,
      bookedByAi: 0,
      bookedByStaff: 0,
      newPatients: 0,
    });
  });
});

describe('the overview, last 7 days', () => {
  it('counts calls answered against last week', async () => {
    const result = await overview(owner, undefined, '7d', NOW);

    // This week: 29 Oct, 2 Nov, 3 Nov at 09:00 and 11:00 = 4. Last week: 23 and 24 Oct = 2.
    // The other clinic's five are not here.
    expect(result.kpis.callsAnswered).toEqual({ value: 4, previous: 2 });
  });

  it('counts AI bookings by when they were made, and not dashboard ones', async () => {
    const result = await overview(owner, undefined, '7d', NOW);

    // 28 Oct, 1 Nov, 3 Nov = 3; the dashboard booking on 2 Nov is not the agent's. Last week:
    // 22 Oct = 1.
    expect(result.kpis.aiBookings).toEqual({ value: 3, previous: 1 });
  });

  // The same calls the Calls page's "Needs attention" filter lists (D-037, amended 2026-12-11).
  it('counts every call needing attention on any date, unanswered or flagged, and those today', async () => {
    const result = await overview(owner, undefined, '7d', NOW);

    // A total, not the range (2026-12-18). This week: missed 30 Oct, failed 1 Nov and the
    // answered call flagged on 2 Nov. Before it: three missed. 6, and none on 3 Nov.
    expect(result.kpis.needsAttention).toEqual({ value: 6, today: 0 });
    // The range changes the chart, never the total.
    expect((await overview(owner, undefined, 'today', NOW)).kpis.needsAttention.value).toBe(6);
  });

  it('counts only the calls of the clinic day it is as today, not later ones', async () => {
    // On 1 Nov the failed call is today. The flagged call of 2 Nov is later and is not.
    const onFirst = await overview(owner, undefined, '7d', at('2026-11-01', 20));

    expect(onFirst.kpis.needsAttention.today).toBe(1);
  });

  it('counts every request still awaiting confirmation, past ones too, and those today', async () => {
    const result = await overview(owner, undefined, '7d', NOW);

    // SCHEDULED on any date (2026-12-18): the 1 Nov and 3 Nov bookings and the fixture's own
    // past appointment = 3. Of those, the 3 Nov booking arrived today = 1.
    expect(result.kpis.bookingRequests).toEqual({ value: 3, today: 1 });
  });

  it('totals current bills for completed AI visits by clinic day, including rescheduled visits', async () => {
    await asPlatform(ownerClient(), async (tx) => {
      const visit = async (
        graph: OrganisationGraph,
        start: string,
        amounts: readonly number[],
        options: {
          source?: 'VOICE_AGENT' | 'DASHBOARD';
          status?: 'COMPLETED' | 'NO_SHOW' | 'CANCELLED';
          rescheduledFromId?: string;
        } = {},
      ) => {
        const startAt = new Date(start);
        const id = uuidV7();
        const serviceId = graph.ids.services ?? '';
        await tx.appointment.create({
          data: {
            id,
            organisationId: graph.organisationId,
            patientId: graph.ids.patients ?? '',
            doctorId: graph.ids.doctors ?? '',
            serviceId,
            startAt,
            endAt: new Date(startAt.getTime() + 30 * 60_000),
            status: options.status ?? 'COMPLETED',
            source: options.source ?? 'VOICE_AGENT',
            rescheduledFromId: options.rescheduledFromId ?? null,
            priceMinor: 50_000,
            paymentMode: amounts.length === 0 ? null : 'CASH',
            createdAt: new Date('2025-01-01T00:00:00Z'),
          },
        });
        await tx.visitCharge.createMany({
          data: amounts.map((amountMinor) => ({
            id: uuidV7(),
            organisationId: graph.organisationId,
            appointmentId: id,
            serviceId,
            name: 'Visit service',
            amountMinor,
          })),
        });
        return id;
      };

      const original = await visit(clinic, '2026-11-01T05:30:00Z', [], { status: 'CANCELLED' });
      // 19:00 UTC on 2 November is 00:30 on 3 November in Kolkata.
      await visit(clinic, '2026-11-02T19:00:00Z', [20_000, 5_050], { rescheduledFromId: original });
      await visit(clinic, '2026-11-02T05:30:00Z', [10_000]);
      await visit(clinic, '2026-11-01T05:30:00Z', [30_000]);
      await visit(clinic, '2026-10-01T05:30:00Z', [40_000]);
      await visit(clinic, '2026-11-03T03:30:00Z', [8_000], { source: 'DASHBOARD' });
      await visit(clinic, '2026-11-03T04:30:00Z', [], { status: 'NO_SHOW' });
      await visit(clinic, '2026-11-03T05:30:00Z', []);
      await visit(other, '2026-11-03T05:30:00Z', [9_000]);
    });

    const result = await overview(owner, undefined, 'today', NOW);
    expect(result.aiRevenue).toEqual({
      today: 25_050,
      week: 35_050,
      month: 65_050,
      total: 105_050,
    });
  });

  it('does not count a rescheduled AI booking as a second booking, whoever moved it', async () => {
    const result = await overview(owner, undefined, '7d', NOW);

    // Three AI bookings this week, one of which a receptionist then moved on 2 Nov. The move
    // wrote a new row carrying the agent as its source; it is not a fourth booking.
    expect(result.kpis.aiBookings).toEqual({ value: 3, previous: 1 });
    expect(result.daily.find((row) => row.day === '2026-11-02')?.aiBookings).toBe(0);
  });

  it('draws each day in the clinic’s calendar', async () => {
    const result = await overview(owner, undefined, '7d', NOW);
    const today = result.daily.find((row) => row.day === '2026-11-03');

    expect(result.daily).toHaveLength(7);
    // Two answered calls today (09:00 and 11:00 IST) and one AI booking.
    expect(today).toMatchObject({ callsAnswered: 2, aiBookings: 1 });
  });

  it('reports outcomes as recorded, including the ones nobody classified', async () => {
    const result = await overview(owner, undefined, '7d', NOW);

    // This week's six calls: two BOOKED, four with no outcome recorded.
    expect(result.outcomes.BOOKED).toBe(2);
    expect(result.outcomes.NONE).toBe(4);
  });

  it('reports when the clinic last took a call, and not the agent state', async () => {
    const result = await overview(owner, undefined, '7d', NOW);

    // The state is the clinic's `voiceAgent`, computed from every part; a second, partial
    // answer here is what let an unconfigured agent read as live.
    expect('status' in result.agent).toBe(false);
    expect(result.agent.lastCallAt).not.toBeNull();
    expect(result.currency).toBe('INR');
  });
});

describe('a doctor reads only their own', () => {
  it('sees nothing when their account is not linked to a doctor', async () => {
    const doctor: Principal = {
      userId: uuidV7(),
      role: 'DOCTOR',
      organisationId: clinic.organisationId,
    };

    const result = await overview(doctor, undefined, '7d', NOW);

    /**
     * NOTHING, rather than the clinic. `own` with no doctor row behind it would otherwise be
     * an undefined filter, which is a widening to `all` by accident.
     */
    expect(result.kpis.callsAnswered.value).toBe(0);
    expect(result.kpis.aiBookings.value).toBe(0);
    expect(result.aiRevenue).toEqual({ today: 0, week: 0, month: 0, total: 0 });
  });
});
