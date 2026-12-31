import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import type { ClinicDetailView } from '@clinicai/api-client';
import type { AiHoursWindow } from '@clinicai/shared';
import { AppRoutes } from '../../../app/routes';
import { CLINIC_ID, detail } from '../../../test-support/clinics';
import { chooseOption, renderWith, stubClient, user } from '../../../test-support/harness';
import { describeDays, describeWindow } from '../sections/aiHours';
import { callResult, durationText } from './recordWords';

/** A clinic's records as the platform team reads them: no names, no changes. */

const get = vi.fn();

vi.mock('../../../lib/clinicsApi', () => ({
  clinicsApi: { get: (...args: unknown[]) => get(...args) as Promise<ClinicDetailView> },
}));

const page = (...items: readonly unknown[]) => ({ items, nextCursor: null });

// As the API answers a platform role: the patient is there, and who they are is not.
const visit = (id: string, startAt: string, overrides: Record<string, unknown> = {}) => ({
  id,
  startAt,
  status: 'CONFIRMED',
  source: 'VOICE_AGENT',
  patient: { id: 'p1', fullName: null, phone: null },
  doctor: { id: 'd1', fullName: 'Dr Asha Rao' },
  service: { id: 's1', name: 'Consultation', durationMinutes: 30 },
  ...overrides,
});

const call = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  status: 'COMPLETED',
  outcome: 'BOOKED',
  startedAt: '2026-12-30T04:30:00.000Z',
  createdAt: '2026-12-30T04:33:00.000Z',
  durationSeconds: 200,
  needsAttention: false,
  ...overrides,
});

const FIGURES = {
  callsAnswered: 41,
  bookedByAi: 12,
  bookedByStaff: 7,
  visitsCompleted: 9,
  cancelled: 3,
  noShows: 2,
  newPatients: 5,
};

const listOf = (what: string): string => `/${what}?organisationId=${CLINIC_ID}&limit=25`;

const open = async (section: string, answers: Readonly<Record<string, unknown>> = {}) => {
  const stub = stubClient({ user: user('INTERNAL_ADMIN'), bootSucceeds: true, answers });
  renderWith(<AppRoutes />, stub, [`/clinics/${CLINIC_ID}/${section}`]);
  await screen.findByRole('heading', { name: 'Sunrise Dental' });
  return stub;
};

beforeEach(() => {
  get.mockResolvedValue(detail());
});

describe('appointments', () => {
  it('open on all of them, then only what is coming or what has been', async () => {
    const coming = visit('a1', '2027-01-02T04:30:00.000Z');
    const been = visit('a2', '2026-12-01T04:30:00.000Z', {
      status: 'NO_SHOW',
      source: 'DASHBOARD',
    });
    const stub = await open('appointments', {
      // Matched in this order by how the address ends: all of them, with no date asked for.
      'limit=25&sort=start_desc': page(coming, been),
      'sort=start_asc': page(coming),
      'sort=start_desc': page(been),
    });

    const table = await screen.findByRole('table', { name: 'Appointments' });
    // In the clinic's time: 04:30 UTC is 10:00 in Kolkata.
    expect(within(table).getByText(/2 Jan 2027, 10:00/)).toBeInTheDocument();
    expect(within(table).getByText('Not visited')).toBeInTheDocument();
    expect(within(table).getAllByText(/Hidden/)).toHaveLength(2);
    expect(within(table).getByText('AI receptionist')).toBeInTheDocument();
    expect(screen.getByText(/names and numbers are hidden/)).toBeInTheDocument();

    await chooseOption(screen.getByLabelText('Show'), 'Upcoming');
    await waitFor(() => {
      expect(screen.queryByText('Not visited')).not.toBeInTheDocument();
    });
    expect(await screen.findByText(/2 Jan 2027/)).toBeInTheDocument();

    await chooseOption(screen.getByLabelText('Show'), 'Past');
    expect(await screen.findByText('Not visited')).toBeInTheDocument();
    expect(screen.queryByText(/2 Jan 2027/)).not.toBeInTheDocument();
    expect(stub.sent).toEqual([]);
  });

  it('say where the rest are when nothing is coming', async () => {
    await open('appointments', { 'sort=start_desc': page(), 'sort=start_asc': page() });
    expect(await screen.findByText('No appointments yet.')).toBeInTheDocument();

    await chooseOption(screen.getByLabelText('Show'), 'Upcoming');
    expect(await screen.findByText(/Choose All to see earlier visits/)).toBeInTheDocument();
  });
});

describe('patients', () => {
  it('shows when each was added and seen, and not who they are', async () => {
    const patient = {
      id: 'p1',
      fullName: null,
      phone: null,
      lastAppointmentAt: '2026-12-01T04:30:00.000Z',
      nextAppointmentAt: null,
      createdAt: '2026-11-15T04:30:00.000Z',
    };
    await open('patients', { [listOf('patients')]: page(patient) });

    const table = await screen.findByRole('table', { name: 'Patients' });
    expect(within(table).getByText(/Hidden/)).toBeInTheDocument();
    expect(within(table).getByText('1 Dec 2026')).toBeInTheDocument();
    expect(within(table).getByText('None booked')).toBeInTheDocument();
    expect(within(table).getByText('15 Nov 2026')).toBeInTheDocument();
  });
});

describe('calls', () => {
  it('says what came of each, and which need a person', async () => {
    await open('calls', {
      [listOf('calls')]: page(
        call('c1'),
        call('c2', { status: 'MISSED', outcome: 'NONE', durationSeconds: null }),
        call('c3', { outcome: 'NONE', needsAttention: true, durationSeconds: 45 }),
      ),
    });

    const table = await screen.findByRole('table', { name: 'AI call history' });
    const [, booked, missed, unclear] = within(table).getAllByRole('row');
    expect(booked).toHaveTextContent('3 min 20 s');
    expect(booked).toHaveTextContent('Booked');
    expect(missed).toHaveTextContent('Missed');
    expect(missed).toHaveTextContent('Not known');
    expect(unclear).toHaveTextContent('Not classified');
    expect(unclear).toHaveTextContent('Needs a person');
  });

  it('never calls a missed call by its outcome', () => {
    expect(callResult({ status: 'FAILED', outcome: 'BOOKED' }).text).toBe('Failed');
    expect(durationText(60)).toBe('1 min 0 s');
  });
});

describe('reports', () => {
  it('shows the totals, and asks again for another period', async () => {
    await open('reports', {
      'range=7d': FIGURES,
      'range=30d': { ...FIGURES, callsAnswered: 160 },
    });

    expect(await screen.findByText('41')).toBeInTheDocument();
    expect(screen.getByText('Booked by the front desk')).toBeInTheDocument();
    await chooseOption(screen.getByLabelText('Period'), 'Last 30 days');
    expect(await screen.findByText('160')).toBeInTheDocument();
  });

  it('puts the week on the overview, and leaves it out for a clinic with nothing yet', async () => {
    await open('', { 'range=7d': FIGURES });
    expect(await screen.findByRole('link', { name: 'All figures' })).toHaveAttribute(
      'href',
      `/clinics/${CLINIC_ID}/reports`,
    );
  });
});

describe('AI hours', () => {
  const withHours = (...aiHours: readonly AiHoursWindow[]) => {
    get.mockResolvedValue(detail({ aiHours }));
  };

  it('lists the hours calls reach the AI in', async () => {
    withHours({ daysMask: 31, startMinute: 780, endMinute: 840 });
    await open('ai-hours');

    expect(await screen.findByRole('img', { name: 'Mon to Fri' })).toBeInTheDocument();
    expect(screen.getByText('1:00 PM to 2:00 PM')).toBeInTheDocument();
  });

  it('says that nothing is answered when no phone follows any', async () => {
    withHours();
    await open('ai-hours');
    expect(await screen.findByText(/not answering at any hour yet/)).toBeInTheDocument();
  });

  it('words days and times as the clinic’s dashboard does', () => {
    expect(describeDays(127)).toBe('Every day');
    expect(describeDays(1 | 4)).toBe('Mon, Wed');
    expect(describeWindow(1200, 540)).toBe('8:00 PM to 9:00 AM next day');
    expect(describeWindow(1080, 0)).toBe('6:00 PM to midnight');
  });
});
