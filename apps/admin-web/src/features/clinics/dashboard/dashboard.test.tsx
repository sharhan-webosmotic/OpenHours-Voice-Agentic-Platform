import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WEEKDAYS, type UserRole } from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import { AppRoutes } from '../../../app/routes';
import { renderWith, stubClient, user, type SentRequest } from '../../../test-support/harness';

/** The screens carried over from the clinic dashboard: what each one sends, and to whom. */

const get = vi.fn();

vi.mock('../../../lib/clinicsApi', () => ({
  clinicsApi: {
    get: (...args: unknown[]) => get(...args) as Promise<ClinicDetailView>,
    users: () => Promise.resolve({ items: [] }),
  },
}));

const ID = '0193f0a0-0000-7000-8000-000000000001';
const WEEK = WEEKDAYS.map((weekday) => ({ weekday, segments: [] }));
const DOCTOR = {
  id: 'd-1',
  fullName: 'Dr Asha Rao',
  specialty: null,
  bufferMinutes: 5,
  active: true,
  serviceIds: null,
};
const SERVICE = {
  id: 's-1',
  name: 'Consultation',
  durationMinutes: 30,
  priceMinor: 50000,
  active: true,
  bookable: true,
  priceAtVisit: false,
  visitRule: null,
  followUpWithinMonths: null,
  advanceMinor: null,
};
const clinic = {
  organisation: {
    id: ID,
    name: 'Sunrise Dental',
    timezone: 'Asia/Kolkata',
    status: 'ACTIVE',
    clinicPhone: '+919876543210',
    openingHoursCollectedAt: null,
  },
  profile: null,
  hours: WEEK,
  bookingPolicy: null,
  services: [SERVICE],
  doctors: [DOCTOR, { ...DOCTOR, id: 'd-2', fullName: 'Dr Neel Shah' }],
  readiness: { ready: false, satisfiedCount: 0, totalCount: 0, missing: [] },
};

const open = async (
  section: string,
  role: UserRole = 'SUPER_ADMIN',
): Promise<readonly SentRequest[]> => {
  const stub = stubClient({
    user: user(role),
    bootSucceeds: true,
    answers: { '/hours': { days: WEEK } },
  });
  renderWith(<AppRoutes />, stub, [`/clinics/${ID}/${section}`]);
  await screen.findByRole('heading', { name: 'Sunrise Dental' });
  return stub.sent ?? [];
};

const click = async (name: string | RegExp): Promise<void> => {
  await userEvent.click(await screen.findByRole('button', { name }));
};

beforeEach(() => {
  get.mockResolvedValue(clinic);
});

describe('the clinic profile', () => {
  it('sends the name only when it changed, and the number in full', async () => {
    const sent = await open('profile');
    await userEvent.type(await screen.findByLabelText('City'), 'Pune');
    await userEvent.clear(screen.getByLabelText('Mobile number'));
    await userEvent.type(screen.getByLabelText('Mobile number'), '098765 43211');
    await click('Save clinic profile');

    expect(await screen.findByText('Clinic profile saved')).toBeVisible();
    expect(sent).toEqual([
      expect.objectContaining({
        path: `/api/v1/organisations/${ID}/profile`,
        method: 'PUT',
        body: expect.objectContaining({ city: 'Pune', contactPhone: '+919876543211' }) as unknown,
      }),
    ]);
    expect(sent[0]?.body).not.toHaveProperty('name');
  });

  it('is not saved without a name', async () => {
    const sent = await open('profile');
    await userEvent.clear(await screen.findByLabelText('Clinic name'));
    await click('Save clinic profile');
    expect(await screen.findByText('Enter a clinic name.')).toBeVisible();
    expect(sent).toHaveLength(0);
  });
});

describe('the opening hours', () => {
  it('say when nobody has confirmed them, and are sent as a whole week', async () => {
    const sent = await open('hours');
    expect(await screen.findByText(/Nobody has confirmed/)).toBeVisible();
    await userEvent.click(screen.getByRole('switch', { name: 'Monday open' }));
    await click('Add hours');
    await click('Save weekly schedule');

    expect(await screen.findByText('Opening hours saved')).toBeVisible();
    const { days } = sent[0]?.body as { days: { weekday: string; segments: unknown[] }[] };
    expect(days.map(({ weekday }) => weekday)).toEqual([...WEEKDAYS]);
    expect(days[0]?.segments).toHaveLength(2);
  });

  it('are asked about before unsaved changes are lost', async () => {
    await open('hours');
    await userEvent.click(await screen.findByRole('switch', { name: 'Monday open' }));
    await userEvent.click(screen.getByRole('link', { name: 'Overview' }));
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeVisible();
  });
});

describe('the booking preferences', () => {
  it('leave a question nobody was asked unanswered, never "no"', async () => {
    const sent = await open('booking');
    await userEvent.type(await screen.findByLabelText('Slot grid, in minutes'), '15');
    await click('Save booking preferences');

    expect(await screen.findByText('Booking preferences saved')).toBeVisible();
    expect(sent[0]?.body).toMatchObject({ slotGranularityMinutes: 15, acceptsNewPatients: null });
  });

  it('name the field that is wrong', async () => {
    const sent = await open('booking');
    await userEvent.type(await screen.findByLabelText('Patients per slot'), '99');
    await click('Save booking preferences');
    expect(await screen.findByText(/^Patients per slot /)).toBeVisible();
    expect(sent).toHaveLength(0);
  });
});

describe('the doctors', () => {
  it('are added, and deactivated only after a question', async () => {
    const sent = await open('doctors');
    await click('Deactivate');
    expect(await screen.findByText(/upcoming appointments stay booked/)).toBeVisible();
    expect(sent).toHaveLength(0);
    await userEvent.click(screen.getAllByRole('button', { name: 'Deactivate' }).at(-1)!);
    await waitFor(() => {
      expect(sent).toEqual([
        {
          path: `/api/v1/organisations/${ID}/doctors/d-1`,
          method: 'PATCH',
          body: { active: false },
        },
      ]);
    });
  });

  it('have a week of their own', async () => {
    const sent = await open('doctors');
    await click(/Dr Neel Shah/);
    await userEvent.click(await screen.findByRole('switch', { name: 'Tuesday open' }));
    await click('Save weekly schedule');
    expect(await screen.findByText('Doctor hours saved')).toBeVisible();
    expect(sent[0]?.path).toBe(`/api/v1/organisations/${ID}/doctors/d-2/hours`);
  });

  it('can be read by an internal admin without being changed', async () => {
    await open('doctors', 'INTERNAL_ADMIN');
    expect(await screen.findByRole('button', { name: /Dr Neel Shah/ })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /Edit|Deactivate|Add|^Save/ }),
    ).not.toBeInTheDocument();
  });
});

describe('the services', () => {
  it('are saved in paise from a price in rupees', async () => {
    const sent = await open('services');
    await click('Edit service');
    await userEvent.clear(await screen.findByLabelText('Price in rupees'));
    await userEvent.type(screen.getByLabelText('Price in rupees'), '650');
    await click('Save service');
    expect(await screen.findByText('Service updated')).toBeVisible();
    expect(sent[0]?.body).toMatchObject({ priceMinor: 65000, active: true });
  });

  it('can be read without being changed', async () => {
    await open('services', 'INTERNAL_ADMIN');
    expect(await screen.findByText('Consultation')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Edit|Deactivate|Add/ })).not.toBeInTheDocument();
  });
});
