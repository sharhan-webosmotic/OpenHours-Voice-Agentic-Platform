import { render, screen, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import type { ReactNode } from 'react';
import {
  ApiError,
  PLATFORM_PATHS,
  type ApiClient,
  type CurrentUser,
  type Session,
} from '@clinicai/api-client';
import { READ_ONLY_GRANTS, type AdminGrants, type Role } from '@clinicai/shared';
import { AuthProvider } from '../app/AuthProvider';
import { createSessionBus, type SessionBus } from '../app/sessionBus';
import { createAppStore, type AppStore } from '../app/store';
import { ToastProvider } from '../components/ui/Toast';

/**
 * A stub API client, and the renderer the component tests use.
 *
 * STUBBED RATHER THAN MOCKED THROUGH MSW. What these tests assert is how the interface
 * behaves given an answer from the server: which screen appears, what the form says, where
 * the router goes. Modelling an HTTP server to produce those answers adds a layer between
 * the test and the thing it is checking. The client's own suite already tests the HTTP
 * behaviour against a stubbed `fetch`, and the real cookie behaviour cannot be tested in
 * jsdom at all, which is what the Playwright tests are for.
 */

export const problem = (status: number, type: string, detail: string): ApiError =>
  new ApiError({ type, title: 'Refused', status, detail });

export type StubOptions = {
  /** The user a successful sign-in or boot produces. Absent means no session. */
  readonly user?: CurrentUser;
  /** Thrown by `login`. */
  readonly loginError?: Error;
  /** Thrown by `changePassword`. */
  readonly changePasswordError?: Error;
  /** When false, the boot refresh fails, which is the ordinary signed-out case. */
  readonly bootSucceeds?: boolean;
  /** The answers to reads that go through the cache, by the end of their path. */
  readonly answers?: Readonly<Record<string, unknown>>;
  /** What an internal admin was given. Every section to read, unless a test says otherwise. */
  readonly grants?: AdminGrants;
};

export type SentRequest = {
  readonly path: string;
  readonly method: string;
  readonly body: unknown;
};

export type Stub = {
  readonly client: ApiClient;
  readonly bus: SessionBus;
  /** Everything asked through the cache that was not a plain read. */
  readonly sent?: SentRequest[];
  readonly calls: {
    login: number;
    refresh: number;
    logout: number;
    changePassword: number;
  };
};

export const stubClient = (options: StubOptions = {}): Stub => {
  const calls = { login: 0, refresh: 0, logout: 0, changePassword: 0 };
  const bus = createSessionBus();
  const sent: SentRequest[] = [];
  let current = options.user;

  const session = (user: CurrentUser): Session => ({
    accessToken: 'access-token',
    mustChangePassword: user.mustChangePassword,
    user: {
      id: user.id,
      organisationId: user.organisationId,
      role: user.role,
      fullName: user.fullName,
    },
  });

  const expired = () =>
    problem(401, 'https://clinicai.health/problems/unauthorized', 'Sign in again.');

  const client: ApiClient = {
    login: () => {
      calls.login += 1;
      if (options.loginError !== undefined) {
        return Promise.reject(options.loginError);
      }
      if (current === undefined) {
        return Promise.reject(new Error('stub has no user to sign in'));
      }
      return Promise.resolve(session(current));
    },
    refresh: () => {
      calls.refresh += 1;
      // Default false: a fresh test starts signed out, which is the common starting point.
      if (options.bootSucceeds !== true || current === undefined) {
        return Promise.reject(expired());
      }
      return Promise.resolve(session(current));
    },
    logout: () => {
      calls.logout += 1;
      return Promise.resolve();
    },
    me: () => (current === undefined ? Promise.reject(expired()) : Promise.resolve(current)),
    changePassword: () => {
      calls.changePassword += 1;
      if (options.changePasswordError !== undefined) {
        return Promise.reject(options.changePasswordError);
      }
      current = undefined;
      return Promise.resolve();
    },
    request: (path, method = 'GET', body) => {
      if (method !== 'GET') {
        sent.push({ path, method, body });
      }
      const answers: Readonly<Record<string, unknown>> = {
        [PLATFORM_PATHS.myPermissions]: { grants: options.grants ?? READ_ONLY_GRANTS },
        ...options.answers,
      };
      const known = Object.keys(answers).find((end) => path.endsWith(end));
      return Promise.resolve(
        known === undefined
          ? new Response(null, { status: 204 })
          : new Response(JSON.stringify(answers[known])),
      );
    },
    hasSession: () => current !== undefined,
  };

  return { client, bus, sent, calls };
};

export const user = (role: Role, mustChangePassword = false): CurrentUser => ({
  id: 'user-1',
  organisationId: role === 'SUPER_ADMIN' || role === 'INTERNAL_ADMIN' ? null : 'org-1',
  role,
  // Synthetic, like every name in these fixtures: obviously a test account, nobody real.
  fullName: 'Test Person',
  mustChangePassword,
});

/**
 * A fresh store per render.
 *
 * FRESH, because a store shared between tests would carry one test's cached clinic into the
 * next and the assertions would then pass or fail depending on the order they ran in. The
 * store is built by a factory for exactly this reason (`app/store.ts`).
 *
 * The application's own retry policy stays in place, because it lives in the baseQuery and
 * these tests stub the client rather than the transport, so nothing here retries anyway.
 */
export const renderWith = (
  children: ReactNode,
  stub: Stub,
  initialEntries: readonly string[] = ['/'],
): RenderResult & { readonly store: AppStore } => {
  // A data router with one route, as in `App.tsx`, so the leave warning works here too.
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <AuthProvider client={stub.client} sessionLost={stub.bus.subscribe}>
            {children}
          </AuthProvider>
        ),
      },
    ],
    { initialEntries: [...initialEntries] },
  );

  const store = createAppStore(stub.client);
  const result = render(
    <Provider store={store}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </Provider>,
  );
  return { ...result, store };
};

/** Picks from a dropdown as a person does. Its list is on the body, so it is found on the screen. */
export const chooseOption = async (dropdown: HTMLElement, option: string | RegExp) => {
  await userEvent.click(dropdown);
  await userEvent.click(screen.getByRole('option', { name: option }));
};
