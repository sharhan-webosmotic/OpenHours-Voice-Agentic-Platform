import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiClient, HandedOverSignIn, TeamMemberView } from '@clinicai/api-client';
import type { Role } from '@clinicai/shared';
import { AppRoutes } from '../../app/routes';
import {
  chooseOption,
  renderWith,
  stubClient,
  user,
  type SentRequest,
} from '../../test-support/harness';

/** The Team pages (D-050): who is on the team, adding a person, and what each one may do. */

const member = (over: Partial<TeamMemberView>): TeamMemberView => ({
  userId: 'u-2',
  fullName: 'Asha Rao',
  email: 'asha@example.test',
  role: 'INTERNAL_ADMIN',
  grants: { clinics: ['read'], hours: ['read', 'update'] },
  active: true,
  addedAt: '2026-12-30T09:00:00.000Z',
  lastSignInAt: '2026-12-30T10:00:00.000Z',
  ...over,
});

const PASSWORD = 'ABCD-EFGH-JKMN';
const EMAILED: HandedOverSignIn = {
  userId: 'u-2',
  fullName: 'Asha Rao',
  email: 'asha@example.test',
  delivery: 'EMAILED',
  temporaryPassword: null,
};
let handedOver: HandedOverSignIn;
let people: TeamMemberView[];

beforeEach(() => {
  handedOver = EMAILED;
  people = [
    member({ userId: 'user-1', fullName: 'Test Person', role: 'SUPER_ADMIN', grants: {} }),
    member({}),
    member({ userId: 'u-3', fullName: 'Vik Sen', role: 'SUPER_ADMIN', grants: {} }),
    member({ userId: 'u-4', fullName: 'Lee Kaur', active: false }),
  ];
});

const open = (path: string, role: Role = 'SUPER_ADMIN'): readonly SentRequest[] => {
  const stub = stubClient({
    user: user(role),
    bootSucceeds: true,
    answers: { '/platform/team': { items: people } },
  });
  const { request } = stub.client;
  const client: ApiClient = {
    ...stub.client,
    // Both POSTs answer with the sign-in, and one shares its path with the list.
    request: async (path, method, ...rest) => {
      const answer = await request(path, method, ...rest);
      return method === 'POST' ? new Response(JSON.stringify(handedOver)) : answer;
    },
  };
  renderWith(<AppRoutes />, { ...stub, client }, [path]);
  return stub.sent ?? [];
};

const box = (name: string) => screen.findByRole('switch', { name });
const press = async (name: string | RegExp) => {
  await userEvent.click(await screen.findByRole('button', { name }));
};

describe('the team', () => {
  it('lists each person with what they may do', async () => {
    open('/team');

    const row = (await screen.findByText('Asha Rao')).closest('tr');
    expect(row).toHaveTextContent('Sees 2 of 18 sections, changes 1');
    expect(screen.queryByText('Lee Kaur')).not.toBeInTheDocument();
    expect(screen.getByText('Vik Sen').closest('tr')).toHaveTextContent('Everything');
    expect(screen.getByRole('link', { name: 'Add a person' })).toBeVisible();
  });

  it('keeps people with no access in a list of their own, where they can be deleted', async () => {
    const sent = open('/team');
    await press(/^No access/);

    const row = (await screen.findByText('Lee Kaur')).closest('tr');
    expect(row).toHaveTextContent('No access');
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Lee Kaur' })).toBeVisible();

    await press('Delete Lee Kaur for good');
    expect(sent).toHaveLength(0);
    await press('Delete for good');
    expect(await screen.findByText('Lee Kaur was deleted.')).toBeVisible();
    expect(sent[0]).toMatchObject({ method: 'DELETE', path: '/api/v1/platform/team/u-4' });
  });

  it('offers no delete for somebody who has access', async () => {
    open('/team');
    expect(await screen.findByRole('link', { name: 'Open Asha Rao' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
  });

  it('says what the other list is for when nobody is in it', async () => {
    people = people.slice(0, 2);
    open('/team?show=no-access');
    expect(await screen.findByText('Nobody here')).toBeVisible();
  });

  it.each(['/team', '/team/new', '/team/u-2'])(
    'is closed to an internal admin at %s',
    async (path) => {
      open(path, 'INTERNAL_ADMIN');

      expect(await screen.findByRole('heading', { name: 'No access' })).toBeVisible();
      expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
    },
  );
});

describe('adding a person', () => {
  it('sends the sections ticked, and says the sign-in was emailed', async () => {
    people = people.slice(0, 1);
    const sent = open('/team/new');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Asha Rao');
    await userEvent.type(screen.getByLabelText('Email address'), 'asha@example.test');
    await press('Clear all');
    // Update brings read, and the clinic list the section is reached through.
    await userEvent.click(await box('Opening hours: Update'));
    expect(await box('Opening hours: Read')).toBeChecked();
    expect(await box('Clinics: Read')).toBeChecked();
    expect(await box('Clinics: Read')).toBeDisabled();
    await press('Add this person');

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: '/api/v1/platform/team',
      body: {
        fullName: 'Asha Rao',
        email: 'asha@example.test',
        role: 'INTERNAL_ADMIN',
        grants: { clinics: ['read'], hours: ['read', 'update'] },
      },
    });
    expect(
      await screen.findByText(
        'Asha Rao was added. Their sign-in was emailed to asha@example.test.',
      ),
    ).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Team' })).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['NOT_CONFIGURED', /this server has no mailbox/],
    ['FAILED', /could not be emailed/],
  ] as const)('shows the password once when the email is %s', async (delivery, why) => {
    handedOver = { ...EMAILED, delivery, temporaryPassword: PASSWORD };
    open('/team/new');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Asha Rao');
    await userEvent.type(screen.getByLabelText('Email address'), 'asha@example.test');
    await press('Add this person');

    expect(await screen.findByText(PASSWORD)).toBeVisible();
    expect(screen.getByText(why)).toBeVisible();
    await userEvent.click(screen.getByRole('checkbox', { name: 'I have copied it' }));
    await press('Done');
    expect(await screen.findByRole('heading', { name: 'Team' })).toBeVisible();
    expect(screen.queryByText(PASSWORD)).not.toBeInTheDocument();
  });

  it('starts with reading everything and changing nothing', async () => {
    open('/team/new');

    expect(await box('Doctor availability: Read')).toBeChecked();
    expect(await box('Doctor availability: Delete')).not.toBeChecked();
    // A list nobody can add to has no box for it.
    expect(screen.queryByRole('switch', { name: 'Patients: Write' })).not.toBeInTheDocument();
  });

  it('turns a whole group on or off with the switch on its heading', async () => {
    open('/team/new');
    await press('Clear all');
    const group = await box('Allow all of AI agent');
    expect(group).not.toBeChecked();

    await userEvent.click(group);
    expect(await box('Agent and master prompt: Update')).toBeChecked();
    expect(await box('AI hours: Read')).toBeChecked();
    // Reached through the clinic list, and nothing else of the clinics.
    expect(await box('Clinics: Read')).toBeChecked();
    expect(await box('Clinics: Delete')).not.toBeChecked();

    // One switch off, and the heading no longer says all.
    await userEvent.click(await box('Common answers: Update'));
    expect(await box('Allow all of AI agent')).not.toBeChecked();

    await userEvent.click(await box('Allow all of AI agent'));
    await userEvent.click(await box('Allow all of AI agent'));
    expect(await box('Agent and master prompt: Read')).not.toBeChecked();
  });

  it('has no table for a super admin, who may do everything', async () => {
    const sent = open('/team/new');
    await chooseOption(await screen.findByLabelText('Role'), 'Super admin');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await press('Add this person');
    expect(await screen.findByText('Enter their full name.')).toBeVisible();
    expect(sent).toHaveLength(0);
  });
});

describe('one person', () => {
  it('saves only what was changed on the table', async () => {
    const sent = open('/team/u-2');
    await userEvent.click(await box('Services: Read'));
    await press('Save changes');

    await waitFor(() => {
      expect(sent[0]).toMatchObject({
        method: 'PATCH',
        path: '/api/v1/platform/team/u-2',
        body: {
          role: 'INTERNAL_ADMIN',
          grants: { clinics: ['read'], hours: ['read', 'update'], services: ['read'] },
        },
      });
    });
  });

  it('is emailed a new password, after asking', async () => {
    const sent = open('/team/u-2');
    await press('New temporary password');
    expect(sent).toHaveLength(0);
    await press('Email a new password');

    expect(
      await screen.findByText('A new temporary password was emailed to asha@example.test.'),
    ).toBeVisible();
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/api/v1/platform/team/u-2/password' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('has a new password shown once when it could not be emailed', async () => {
    handedOver = { ...EMAILED, delivery: 'FAILED', temporaryPassword: PASSWORD };
    open('/team/u-2');
    await press('New temporary password');
    await press('Email a new password');

    expect(await screen.findByText(PASSWORD)).toBeVisible();
    // Closing is the only way to lose it, so it asks for the tick first.
    await press('Done');
    expect(screen.getByText(PASSWORD)).toBeVisible();
    await userEvent.click(screen.getByRole('checkbox', { name: 'I have copied it' }));
    await press('Done');
    expect(screen.queryByText(PASSWORD)).not.toBeInTheDocument();
  });

  it('loses access after asking, and can be given it back', async () => {
    const sent = open('/team/u-2');
    await press('Remove access');
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove access' }),
    );

    expect(await screen.findByText('Asha Rao can no longer sign in.')).toBeVisible();
    expect(sent[0]?.body).toEqual({ active: false });
  });

  it('with no access is only offered it back', async () => {
    const sent = open('/team/u-4');
    expect(await screen.findByRole('button', { name: 'Give access back' })).toBeVisible();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'New temporary password' }),
    ).not.toBeInTheDocument();

    await press('Give access back');
    await waitFor(() => {
      expect(sent[0]?.body).toEqual({ active: true });
    });
  });

  it('with no access can be deleted from their own page', async () => {
    const sent = open('/team/u-4');
    await press('Delete for good');
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete for good' }),
    );

    expect(await screen.findByText('Lee Kaur was deleted.')).toBeVisible();
    expect(sent[0]).toMatchObject({ method: 'DELETE', path: '/api/v1/platform/team/u-4' });
    expect(await screen.findByRole('group', { name: 'Which people' })).toBeVisible();
  });

  it('cannot be yourself', async () => {
    open('/team/user-1');
    expect(await screen.findByText(/This is you/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /access|password/i })).not.toBeInTheDocument();
  });

  it('keeps the password of another super admin out of reach', async () => {
    open('/team/u-3');
    expect(await screen.findByRole('button', { name: 'Remove access' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'New temporary password' }),
    ).not.toBeInTheDocument();
  });

  it('says so when there is nobody by that id', async () => {
    open('/team/nobody');
    expect(await screen.findByText('That person was not found.')).toBeVisible();
  });
});
