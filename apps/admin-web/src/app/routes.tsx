import { lazy, Suspense, useEffect, type ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { AppSplash } from '../components/ui/AppSplash';
import { DelayedLoading } from '../components/ui/Loading';
import { LoadFailed } from '../components/ui/LoadFailed';
import { NoAccessPage } from '../features/auth/NoAccessPage';
import { NoSectionAccess } from '../features/auth/NoSectionAccess';
import { AppShell } from './AppShell';
import type { AdminAction, AdminSection } from '@clinicai/shared';
import { useAccess } from '../lib/useCan';
import { ADMIN_NAV, landingPath, visibleNavigation } from './navigation';
import { RequirePermission } from './RequirePermission';
import { RequireSession } from './RequireSession';
import { useAuth } from './AuthProvider';

/**
 * The admin console's route table. The same two-layer guard as the dashboard:
 * `RequireSession` asks whether there is a usable session, `RequirePermission` asks whether
 * this person may read this page. Neither is a security control; the API makes the check.
 */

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

// Loaded apart as well: a person who is already signed in needs neither, nor the form library.
const SignInPage = page(async () => ({
  default: (await import('../features/auth/SignInPage')).SignInPage,
}));
const ChangePasswordPage = page(async () => ({
  default: (await import('../features/auth/ChangePasswordPage')).ChangePasswordPage,
}));
const ActivityPage = page(async () => ({
  default: (await import('../features/activity/ActivityPage')).ActivityPage,
}));
const AgentsPage = page(async () => ({
  default: (await import('../features/agents/AgentsPage')).AgentsPage,
}));
const TeamPage = page(async () => ({
  default: (await import('../features/team/TeamPage')).TeamPage,
}));
const AddMemberPage = page(async () => ({
  default: (await import('../features/team/AddMemberPage')).AddMemberPage,
}));
const MemberPage = page(async () => ({
  default: (await import('../features/team/MemberPage')).MemberPage,
}));
const ClinicsListPage = page(async () => ({
  default: (await import('../features/clinics/ClinicsListPage')).ClinicsListPage,
}));
const CreateClinicPage = page(async () => ({
  default: (await import('../features/clinics/CreateClinicPage')).CreateClinicPage,
}));
const SetupPage = page(async () => ({
  default: (await import('../features/clinics/setup/SetupPage')).SetupPage,
}));
const ClinicDetailPage = page(async () => ({
  default: (await import('../features/clinics/ClinicDetailPage')).ClinicDetailPage,
}));

/** Typed to cover every nav path, so an item with no page is a compile error. */
const ELEMENTS: Record<(typeof ADMIN_NAV)[number]['path'], ReactElement> = {
  '/clinics': <ClinicsListPage />,
  '/agents': <AgentsPage />,
  '/team': <TeamPage />,
  '/activity': <ActivityPage />,
};

/**
 * Pages that sit UNDER a nav item rather than being one.
 *
 * Separate from `ELEMENTS`, which is exhaustively typed against the menu so that a nav item
 * with no page is a compile error. Widening that record to `string` to fit these would have
 * given that guarantee away for two routes. Each of these names the section its parent
 * item names, so the route guard asks the same question the sidebar did.
 */
const CHILD_ROUTES = [
  {
    path: '/clinics/new',
    element: <CreateClinicPage />,
    section: 'clinics',
    action: 'write',
  },
  {
    path: '/clinics/:clinicId/setup/:step?',
    element: <SetupPage />,
    section: 'clinics',
    action: 'read',
  },
  {
    path: '/clinics/:clinicId/:section?',
    element: <ClinicDetailPage />,
    section: 'clinics',
    action: 'read',
  },
  { path: '/team/new', element: <AddMemberPage />, section: 'team', action: 'write' },
  { path: '/team/:userId', element: <MemberPage />, section: 'team', action: 'read' },
] as const satisfies readonly {
  readonly path: string;
  readonly element: ReactElement;
  readonly section: AdminSection;
  readonly action: AdminAction;
}[];

const Shell = () => {
  const { user, signOut } = useAuth();
  const { status, allows, retry } = useAccess();

  if (user === undefined) {
    return null;
  }
  // Nothing is drawn before the sections are known, so no page says "no access" by mistake.
  if (status === 'loading') {
    return <AppSplash label="Loading your access" />;
  }
  if (status === 'failed') {
    return (
      <div className="p-6">
        <LoadFailed message="Your access could not be loaded." onRetry={retry} />
      </div>
    );
  }

  return (
    <AppShell
      role={user.role}
      items={visibleNavigation(ADMIN_NAV, allows)}
      personName={user.fullName}
      onSignOut={() => {
        void signOut();
      }}
    />
  );
};

/**
 * Sends a signed-in user to the first page they may read.
 *
 * Here the `undefined` branch is a case that genuinely occurs rather than a defensive one: no
 * clinic role reaches any of these pages, and an internal admin may have been given nothing yet.
 */
const Landing = () => {
  const { user } = useAuth();
  const { allows } = useAccess();
  const first = landingPath(ADMIN_NAV, allows);

  if (user === undefined) {
    return null;
  }
  if (first !== undefined) {
    return <Navigate to={first} replace />;
  }
  return (
    <NoAccessPage
      reason={
        user.role === 'INTERNAL_ADMIN'
          ? 'You have not been given any section yet. Ask a super admin to give you access.'
          : 'Your role does not include access to the ClinicAI admin console. If you work at a clinic, use the clinic dashboard instead.'
      }
    />
  );
};

const NotFound = () => {
  const location = useLocation();
  return <Navigate to="/" replace state={{ unknownPath: location.pathname }} />;
};

const AppRouteTable = () => (
  <Routes>
    <Route
      path="/sign-in"
      element={
        <Suspense fallback={<AppSplash label="Loading the sign-in page" />}>
          <SignInPage audienceNote="ClinicAI admin console" />
        </Suspense>
      }
    />
    <Route
      path="/change-password"
      element={
        <Suspense fallback={<AppSplash label="Loading the page" />}>
          <ChangePasswordPage />
        </Suspense>
      }
    />

    <Route element={<RequireSession />}>
      <Route element={<Shell />}>
        <Route index element={<Landing />} />
        {CHILD_ROUTES.map((route) => (
          <Route
            key={route.path}
            path={route.path}
            element={
              <RequirePermission
                section={route.section}
                action={route.action}
                fallback={<NoSectionAccess />}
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
              <RequirePermission section={item.section} fallback={<NoSectionAccess />}>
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
