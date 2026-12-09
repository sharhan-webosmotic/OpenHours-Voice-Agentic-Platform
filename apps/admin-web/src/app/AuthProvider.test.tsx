import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { api } from '../lib/api';
import { stubClient, user, type Stub } from '../test-support/harness';
import { AuthProvider, useAuth } from './AuthProvider';
import { createAppStore, type AppStore } from './store';

/**
 * The API cache does not outlive the session that filled it (1.6 M4).
 *
 * The screens are not rendered here: what is under test is the store, which is where the
 * previous user's data sat after they signed out. A probe endpoint stands in for any query a
 * screen makes, so the test does not depend on which screens happen to be mounted.
 */

const probeApi = api.injectEndpoints({
  endpoints: (build) => ({
    authProbe: build.query<string, void>({ queryFn: () => ({ data: 'cached' }) }),
  }),
});

const cachedQueries = (store: AppStore): number => Object.keys(store.getState().api.queries).length;

const Controls = () => {
  const { status, signIn, signOut, changePassword } = useAuth();
  return (
    <>
      <p>{status}</p>
      <button type="button" onClick={() => void signOut()}>
        Sign out
      </button>
      <button type="button" onClick={() => void changePassword('old-password', 'new-password')}>
        Change password
      </button>
      <button type="button" onClick={() => void signIn('someone@clinicai.test', 'password')}>
        Sign in
      </button>
    </>
  );
};

const renderSignedIn = async (stub: Stub): Promise<AppStore> => {
  const store = createAppStore(stub.client);
  render(
    <Provider store={store}>
      <MemoryRouter>
        <AuthProvider client={stub.client} sessionLost={stub.bus.subscribe}>
          <Controls />
        </AuthProvider>
      </MemoryRouter>
    </Provider>,
  );
  await screen.findByText('signed-in');
  await store.dispatch(probeApi.endpoints.authProbe.initiate());
  expect(cachedQueries(store)).toBe(1);
  return store;
};

describe('the API cache when a session ends', () => {
  it('is emptied when the user signs out', async () => {
    const stub = stubClient({ user: user('SUPER_ADMIN'), bootSucceeds: true });
    const store = await renderSignedIn(stub);

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await screen.findByText('signed-out');
    expect(cachedQueries(store)).toBe(0);
  });

  it('is emptied when the session is lost on its own', async () => {
    const stub = stubClient({ user: user('INTERNAL_ADMIN'), bootSucceeds: true });
    const store = await renderSignedIn(stub);

    act(() => {
      stub.bus.emit();
    });

    await screen.findByText('signed-out');
    expect(cachedQueries(store)).toBe(0);
  });

  it('is emptied when a password change ends the session', async () => {
    const stub = stubClient({ user: user('INTERNAL_ADMIN'), bootSucceeds: true });
    const store = await renderSignedIn(stub);

    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    await screen.findByText('signed-out');
    expect(cachedQueries(store)).toBe(0);
  });

  it('starts empty for the next sign-in, even if something was cached in between', async () => {
    const stub = stubClient({ user: user('SUPER_ADMIN'), bootSucceeds: true });
    const store = await renderSignedIn(stub);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByText('signed-out');
    // A request that was in flight at sign-out and wrote its answer back afterwards.
    await store.dispatch(probeApi.endpoints.authProbe.initiate());

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await screen.findByText('signed-in');
    expect(cachedQueries(store)).toBe(0);
  });
});
