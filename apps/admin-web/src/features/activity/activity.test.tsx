import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ClinicDetailView, OrganisationPage } from '@clinicai/api-client';
import type { Role } from '@clinicai/shared';
import { AppRoutes } from '../../app/routes';
import { CLINIC_ID, detail, summary } from '../../test-support/clinics';
import { chooseOption, renderWith, stubClient, user } from '../../test-support/harness';

/** What the platform team changed, on its own page and on a clinic's. */

const list = vi.fn();
const get = vi.fn();

vi.mock('../../lib/clinicsApi', () => ({
  clinicsApi: {
    list: (...args: unknown[]) => list(...args) as Promise<OrganisationPage>,
    get: (...args: unknown[]) => get(...args) as Promise<ClinicDetailView>,
  },
}));

const change = (id: string, action: string, actorName: string | null = 'Asha Rao') => ({
  id,
  at: '2026-12-30T04:30:00.000Z',
  action,
  actorName,
  personName: null,
  clinic: { id: CLINIC_ID, name: 'Sunrise Dental' },
});

const EVERY = '/audit-logs/activity';
const ONE = `${EVERY}?organisationId=${CLINIC_ID}`;

const open = (path: string, answers: Readonly<Record<string, unknown>>, role: Role) => {
  renderWith(<AppRoutes />, stubClient({ user: user(role), bootSucceeds: true, answers }), [path]);
};

beforeEach(() => {
  list.mockResolvedValue({ items: [summary()], nextCursor: null });
  get.mockResolvedValue(detail());
});

describe('the activity page', () => {
  it('says who changed what for which clinic, and pages back', async () => {
    open(
      '/activity',
      {
        [EVERY]: { items: [change('e1', 'clinic_settings.hours.replaced')], nextCursor: 'e1' },
        [`${EVERY}?cursor=e1`]: {
          items: [change('e2', 'organisation.created', null)],
          nextCursor: null,
        },
      },
      'SUPER_ADMIN',
    );

    const table = await screen.findByRole('table', { name: 'Changes, newest first' });
    expect(within(table).getByText('Changed the opening hours')).toBeInTheDocument();
    expect(within(table).getByText('Asha Rao')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Sunrise Dental' })).toHaveAttribute(
      'href',
      `/clinics/${CLINIC_ID}`,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(await screen.findByText('Added the clinic')).toBeInTheDocument();
    expect(screen.getByText('Someone no longer here')).toBeInTheDocument();
  });

  it('narrows to one clinic', async () => {
    open(
      '/activity',
      {
        [EVERY]: { items: [change('e1', 'service.created')], nextCursor: null },
        [ONE]: { items: [], nextCursor: null },
      },
      'SUPER_ADMIN',
    );

    await screen.findByText('Added a service');
    await chooseOption(await screen.findByLabelText('Clinic'), 'Sunrise Dental');
    expect(await screen.findByText('Changes appear here as soon as they are made.')).toBeVisible();
  });

  it('tells an internal admin that an empty list is about their own changes', async () => {
    open('/activity', { [EVERY]: { items: [], nextCursor: null } }, 'INTERNAL_ADMIN');
    expect(await screen.findByText(/Your own changes appear here/)).toBeInTheDocument();
  });
});

describe('a clinic’s activity', () => {
  it('leaves out the clinic, which the page already names', async () => {
    open(
      `/clinics/${CLINIC_ID}/activity`,
      { [ONE]: { items: [change('e1', 'doctor.updated')], nextCursor: null } },
      'SUPER_ADMIN',
    );

    const table = await screen.findByRole('table', { name: 'Changes, newest first' });
    expect(within(table).getByText('Changed a doctor')).toBeInTheDocument();
    expect(within(table).queryByText('Sunrise Dental')).not.toBeInTheDocument();
  });
});
