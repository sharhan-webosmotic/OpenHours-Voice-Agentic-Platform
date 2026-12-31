import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, type ClinicDetailView } from '@clinicai/api-client';
import { AppRoutes } from '../../../app/routes';
import { CLINIC_ID, detail } from '../../../test-support/clinics';
import { installClipboard } from '../../../test-support/clipboard';
import { renderWith, stubClient, user } from '../../../test-support/harness';

/** Who signs in to a clinic, and the owner's temporary password, which is shown once (D-003). */

const get = vi.fn();
const users = vi.fn();
const createOwner = vi.fn();

vi.mock('../../../lib/clinicsApi', () => ({
  clinicsApi: {
    get: (...args: unknown[]) => get(...args) as Promise<ClinicDetailView>,
    users: (...args: unknown[]) => users(...args) as Promise<unknown>,
    createOwner: (...args: unknown[]) => createOwner(...args) as Promise<unknown>,
  },
}));

const PASSWORD = 'ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2';
const OWNER = {
  userId: 'user-9',
  fullName: 'Asha Rao',
  email: 'asha@sunrise.test',
  role: 'CLINIC_OWNER',
  active: true,
  mustChangePassword: true,
  lastSignInAt: null,
};

const open = (path: string): void => {
  renderWith(<AppRoutes />, stubClient({ user: user('SUPER_ADMIN'), bootSucceeds: true }), [
    `/clinics/${CLINIC_ID}/${path}`,
  ]);
};

const fill = async (fullName: string, email: string): Promise<void> => {
  await userEvent.type(await screen.findByLabelText("Owner's full name"), fullName);
  await userEvent.type(screen.getByLabelText("Owner's email address"), email);
};

const addFrom = async (fullName: string, email: string): Promise<void> => {
  open('people');
  await userEvent.click(await screen.findByRole('button', { name: 'Add an owner' }));
  await fill(fullName, email);
  await userEvent.click(screen.getByRole('button', { name: 'Create the sign-in' }));
};

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue(detail());
  users.mockResolvedValue({ items: [] });
  createOwner.mockResolvedValue({
    userId: 'user-9',
    email: OWNER.email,
    fullName: OWNER.fullName,
    temporaryPassword: PASSWORD,
  });
});

describe('who can sign in', () => {
  it('lists the owner and says so when an older sign-in of another role still works', async () => {
    users.mockResolvedValue({
      items: [
        OWNER,
        { ...OWNER, userId: 'u-2', fullName: 'Neel Shah', role: 'STAFF', active: false },
        { ...OWNER, userId: 'u-3', fullName: 'Mira Das', role: 'CLINIC_MANAGER' },
      ],
    });
    open('people');

    expect(await screen.findByText('Asha Rao')).toBeVisible();
    expect(screen.getByText('Not signed in yet')).toBeVisible();
    expect(screen.queryByText('Neel Shah')).toBeNull();
    expect(screen.queryByText('Mira Das')).toBeNull();
    // The one without access is left out, the one that can still get in is not.
    expect(screen.getByText(/1 older sign-in .* still works \(Manager\)/)).toBeVisible();
  });

  it('says so when nobody can, and offers a retry when the list cannot be read', async () => {
    users.mockRejectedValueOnce(new Error('the network went away'));
    open('people');
    expect(await screen.findByText(/the network went away/)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No owner yet/)).toBeVisible();
  });
});

describe('adding the owner', () => {
  it('shows the temporary password once, and closes only when it was copied', async () => {
    const writeText = installClipboard();
    await addFrom('Asha Rao', 'Asha@Sunrise.test');

    expect(await screen.findByText(PASSWORD)).toBeVisible();
    // Sent as the shared schema normalises it: the email lower-cased.
    expect(createOwner).toHaveBeenCalledWith(CLINIC_ID, {
      fullName: 'Asha Rao',
      email: 'asha@sunrise.test',
    });

    await userEvent.click(screen.getByRole('button', { name: 'Copy the password' }));
    expect(writeText).toHaveBeenCalledWith(PASSWORD);

    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('alert')).toHaveTextContent('It cannot be shown again');
    await userEvent.click(screen.getByLabelText('I have copied it'));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText(PASSWORD)).not.toBeInTheDocument();
  });

  it('says plainly when copying did not work, rather than implying it did', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await addFrom('Asha Rao', 'asha@sunrise.test');
    await userEvent.click(await screen.findByRole('button', { name: 'Copy the password' }));

    expect(await screen.findByText(/Copying did not work/)).toBeVisible();
  });

  it('refuses a malformed email in the form, and sends nothing', async () => {
    await addFrom('Asha Rao', 'not-an-email');

    expect(await screen.findByText('must be an email address')).toBeVisible();
    expect(createOwner).not.toHaveBeenCalled();
  });

  it('shows the server’s answer when the email is already in use', async () => {
    createOwner.mockRejectedValue(
      new ApiError({
        type: 'https://clinicai.health/problems/conflict',
        title: 'Conflict',
        status: 409,
        detail: 'An account with that email address already exists.',
      }),
    );
    await addFrom('Asha Rao', 'asha@sunrise.test');

    expect(
      await screen.findByText('An account with that email address already exists.'),
    ).toBeVisible();
  });
});

describe('the owner in the guided setup', () => {
  it('goes on to the next step only after the password was copied', async () => {
    open('setup/owner');
    await fill('Asha Rao', 'asha@sunrise.test');
    users.mockResolvedValue({ items: [OWNER] });
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }));

    expect(await screen.findByText(PASSWORD)).toBeVisible();
    await userEvent.click(screen.getByLabelText('I have copied it'));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));

    await waitFor(() => {
      expect(screen.queryByText('Who runs the clinic?')).not.toBeInTheDocument();
    });
    expect(createOwner).toHaveBeenCalledTimes(1);
  });

  it('is passed over once the clinic has one', async () => {
    users.mockResolvedValue({ items: [{ ...OWNER, lastSignInAt: '2026-12-01T00:00:00.000Z' }] });
    open('setup/owner');
    expect(await screen.findByText('Has signed in')).toBeVisible();
    expect(screen.queryByLabelText("Owner's full name")).not.toBeInTheDocument();
  });
});
