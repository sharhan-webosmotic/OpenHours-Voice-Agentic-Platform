import { lazy, Suspense, useEffect, type ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import type { Action, Resource } from '@clinicai/shared';
import { DelayedLoading } from '../components/ui/Loading';
import { ChangePasswordPage } from '../features/auth/ChangePasswordPage';
import { NoAccessPage } from '../features/auth/NoAccessPage';
import { SignInPage } from '../features/auth/SignInPage';
import { AppShell } from './AppShell';
import { ADMIN_NAV, landingPath } from './navigation';
import { RequirePermission } from './RequirePermission';
import { RequireSession } from './RequireSession';
import { useAuth } from './AuthProvider';

/**
 * The admin console's route table. The same two-layer guard as the dashboard:
 * `RequireSession` asks whether there is a usable session, `RequirePermission` asks whether
 * this role may read this page. Neither is a security control; the API enforces the matrix.
 */

const placeholders = () => import('../features/placeholders/pages');

/** Every lazily loaded route module, in the order declared below. */
const pageLoaders: (() => Promise<unknown>)[] = [];

/**
 * `lazy`, plus a record of the loader so the modules can be fetched ahead of a render.
 *
 * Every route component below goes through this rather than calling `lazy` directly, so
 * `preloadPages` can never miss one. Kept identical to the clinic dashboard's (D-009).
 */
const page: typeof lazy = (load) => {
  pageLoaders.push(load);
  return lazy(load);
};

/**
 * Fetches every lazily loaded route module now, rather than on first render.
 *
 * The test setup calls this before any test, so the first test in a file to render a page no
 * longer pays for importing it inside its own five-second wait, which is what made the clinic
 * dashboard's suite fail intermittently under the gate's parallel load. Also usable as a
 * prefetch once a user has signed in.
 */
export const preloadPages = async (): Promise<void> => {
  await Promise.all(pageLoaders.map((load) => load()));
};

const InternalUsersPage = page(async () => ({
  default: (await placeholders()).InternalUsersPage,
}));
const MonitoringPage = page(async () => ({ default: (await placeholders()).MonitoringPage }));
const SettingsPage = page(async () => ({ default: (await placeholders()).SettingsPage }));

/**
 * The clinic screens, lazily loaded like everything else behind the shell.
 *
 * Three pages rather than one, because the detail page pulls in nine section forms and the
 * list page is what every session opens on. Keeping them in separate chunks means the first
 * paint after sign-in does not carry the forms.
 */
const ClinicsListPage = page(async () => ({
  default: (await import('../features/clinics/ClinicsListPage')).ClinicsListPage,
}));
const CreateClinicPage = page(async () => ({
  default: (await import('../features/clinics/CreateClinicPage')).CreateClinicPage,
}));
const ClinicDetailPage = page(async () => ({
  default: (await import('../features/clinics/ClinicDetailPage')).ClinicDetailPage,
}));

/** Typed to cover every nav path, so an item with no page is a compile error. */
const ELEMENTS: Record<(typeof ADMIN_NAV)[number]['path'], ReactElement> = {
  '/clinics': <ClinicsListPage />,
  '/internal-users': <InternalUsersPage />,
  '/monitoring': <MonitoringPage />,
  '/settings': <SettingsPage />,
};

/**
 * Pages that sit UNDER a nav item rather than being one.
 *
 * Separate from `ELEMENTS`, which is exhaustively typed against the menu so that a nav item
 * with no page is a compile error. Widening that record to `string` to fit these would have
 * given that guarantee away for two routes. Each of these names the matrix cell its parent
 * item names, so the route guard asks the same question the sidebar did.
 */
const CHILD_ROUTES = [
  {
    path: '/clinics/new',
    element: <CreateClinicPage />,
    resource: 'organisations',
    action: 'write',
  },
  {
    path: '/clinics/:clinicId',
    element: <ClinicDetailPage />,
    resource: 'organisations',
    action: 'read',
  },
] as const satisfies readonly {
  readonly path: string;
  readonly element: ReactElement;
  readonly resource: Resource;
  readonly action: Action;
}[];

const Shell = () => {
  const { user, signOut } = useAuth();

  if (user === undefined) {
    return null;
  }

  return (
    <AppShell
      role={user.role}
      items={ADMIN_NAV}
      // The one word of copy that differs from the dashboard, beside the accent.
      subtitle="Admin"
      onSignOut={() => {
        void signOut();
      }}
    />
  );
};

/**
 * Sends a signed-in user to the first page their role reaches.
 *
 * Here the `undefined` branch is a case that genuinely occurs rather than a defensive one:
 * no clinic role reaches any of these four pages, so a clinic user holding a session in
 * this console gets the explanation. The audience refusal at login is what normally stops
 * them, and this is the layer behind it.
 */
const Landing = () => {
  const { user } = useAuth();

  if (user === undefined) {
    return null;
  }

  const first = landingPath(ADMIN_NAV, user.role);

  return first === undefined ? (
    <NoAccessPage reason="Your role does not include access to the ClinicAI admin console. If you work at a clinic, use the clinic dashboard instead." />
  ) : (
    <Navigate to={first} replace />
  );
};

const NotFound = () => {
  const location = useLocation();
  return <Navigate to="/" replace state={{ unknownPath: location.pathname }} />;
};

const AppRouteTable = () => (
  <Routes>
    <Route path="/sign-in" element={<SignInPage audienceNote="ClinicAI admin console" />} />
    <Route path="/change-password" element={<ChangePasswordPage />} />

    <Route element={<RequireSession />}>
      <Route element={<Shell />}>
        <Route index element={<Landing />} />
        {CHILD_ROUTES.map((route) => (
          <Route
            key={route.path}
            path={route.path}
            element={
              <RequirePermission
                resource={route.resource}
                action={route.action}
                fallback={<NoAccessPage />}
              >
                <Suspense fallback={<DelayedLoading label="Loading the page" />}>
                  {route.element}
                </Suspense>
              </RequirePermission>
            }
          />
        ))}
        {ADMIN_NAV.map((item) => (
          <Route
            key={item.path}
            path={item.path}
            element={
              <RequirePermission
                resource={item.resource}
                action={item.action}
                fallback={<NoAccessPage />}
              >
                <Suspense fallback={<DelayedLoading label="Loading the page" />}>
                  {ELEMENTS[item.path]}
                </Suspense>
              </RequirePermission>
            }
          />
        ))}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Route>
  </Routes>
);

/**
 * Fetches every screen while the session is still being restored (2026-12-04), so moving
 * between screens never waits on a download. Kept identical to the clinic dashboard's (D-009).
 *
 * A failed prefetch is dropped on purpose: it changes nothing a user sees, and the same
 * import runs again when the screen is opened, where a real failure reaches the error
 * boundary.
 */
const usePrefetchScreens = (): void => {
  const { status } = useAuth();
  const wanted = status !== 'signed-out';

  useEffect(() => {
    if (wanted) {
      preloadPages().catch(() => undefined);
    }
  }, [wanted]);
};

export const AppRoutes = () => {
  usePrefetchScreens();
  return <AppRouteTable />;
};
