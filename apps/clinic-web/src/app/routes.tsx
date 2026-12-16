import { lazy, Suspense, useEffect, type ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { AppSplash } from '../components/ui/AppSplash';
import { DelayedLoading } from '../components/ui/Loading';
import { ChangePasswordPage } from '../features/auth/ChangePasswordPage';
import { NoAccessPage } from '../features/auth/NoAccessPage';
import { SignInPage } from '../features/auth/SignInPage';
import { CLINIC_NAV, landingPath } from './navigation';
import { RequirePermission } from './RequirePermission';
import { RequireSession } from './RequireSession';
import { useAuth } from './AuthProvider';

/**
 * The route table.
 *
 * TWO LAYERS OF GUARD, AND THEY ANSWER DIFFERENT QUESTIONS. `RequireSession` wraps the
 * whole shell and asks "is there a session, and is it usable". `RequirePermission` wraps
 * each page and asks "may this role read this". Collapsing them would mean either checking
 * permissions before knowing the role, or letting a signed-out user reach a page that then
 * tells them they lack permission.
 *
 * NEITHER IS A SECURITY CONTROL. The API enforces the same matrix in its service layer, and
 * a user who types a hidden path meets a page whose data calls are refused. These exist so
 * the product does not show people doors that are locked.
 *
 * The placeholder pages are lazily loaded as one chunk. Nine route-level splits for nine
 * screens with no data would add nine requests to save nothing; they come out of the
 * initial bundle together, which is what the budget in `vite.config.ts` cares about.
 */

const placeholders = () => import('../features/placeholders/pages');

/** Every lazily loaded route module, in the order declared below. */
const pageLoaders: (() => Promise<unknown>)[] = [];

/**
 * `lazy`, plus a record of the loader so the modules can be fetched ahead of a render.
 *
 * Every route component below goes through this rather than calling `lazy` directly, so
 * `preloadPages` can never miss one.
 */
const page: typeof lazy = (load) => {
  pageLoaders.push(load);
  return lazy(load);
};

/**
 * Fetches every lazily loaded route module now, rather than on first render.
 *
 * WHY THE TESTS NEED IT. A lazy page is imported the first time something renders it, and
 * the first test in a file to render it paid for that import inside its own assertion. Under
 * the gate's parallel load importing the shell alone took over four seconds, which is most
 * of testing-library's five-second wait, so "puts SUPER_ADMIN on a page their role can
 * actually read" failed intermittently while the page itself was fine. The test setup calls
 * this before any test, so an assertion measures rendering and nothing else.
 *
 * Also usable as a prefetch once a user has signed in.
 */
export const preloadPages = async (): Promise<void> => {
  await Promise.all(pageLoaders.map((load) => load()));
};

/**
 * The built screens, each lazily loaded on its own.
 *
 * ONE CHUNK EACH, unlike the placeholders, which share one. A placeholder is three lines of
 * prose and nine route-level splits for nine of them would add nine requests to save
 * nothing. A real screen carries its forms, its table and its feature's endpoints, so the
 * split is what keeps the entry chunk inside the budget in `vite.config.ts`.
 */
const AppointmentsPage = page(async () => ({
  default: (await import('../features/appointments/AppointmentsPage')).AppointmentsPage,
}));
const OverviewPage = page(async () => ({
  default: (await import('../features/overview/OverviewPage')).OverviewPage,
}));
const SettingsPage = page(async () => ({
  default: (await import('../features/settings/SettingsPage')).SettingsPage,
}));
const ServicesPage = page(async () => ({
  default: (await import('../features/services/ServicesPage')).ServicesPage,
}));
const StaffPage = page(async () => ({
  default: (await import('../features/staff/StaffPage')).StaffPage,
}));
const PatientsPage = page(async () => ({
  default: (await import('../features/patients/PatientsPage')).PatientsPage,
}));
const PatientProfilePage = page(async () => ({
  default: (await import('../features/patients/PatientProfilePage')).PatientProfilePage,
}));

/**
 * The shell is lazy, which is what keeps the entry chunk inside the budget.
 *
 * It carries the sidebar, the top bar and every icon they use, and none of it is needed by
 * the sign-in screen, which is the first thing a signed-out visitor loads. Importing it
 * statically put all of that, lucide included, into the entry chunk and pushed the initial
 * JavaScript over the 450 KB budget in `vite.config.ts` when the store was added. The admin
 * console already ships its shell as its own chunk, so this also removes a divergence
 * between the two rather than inventing a pattern.
 *
 * A signed-in user pays one extra request for it, behind the `Suspense` the shell route
 * already needs, and it is cached from then on.
 */
const AppShell = page(async () => ({ default: (await import('./AppShell')).AppShell }));

const CallsPage = page(async () => ({
  default: (await import('../features/calls/CallsPage')).CallsPage,
}));
const RemindersPage = page(async () => ({ default: (await placeholders()).RemindersPage }));
const ReportsPage = page(async () => ({
  default: (await import('../features/reports/ReportsPage')).ReportsPage,
}));
const AndroidAppPage = page(async () => ({
  default: (await import('../features/mobile-app/AndroidAppPage')).AndroidAppPage,
}));
const ActivityLogPage = page(async () => ({
  default: (await import('../features/activity-log/ActivityLogPage')).ActivityLogPage,
}));

/**
 * The element for each navigation path.
 *
 * Keyed by path and driven FROM `CLINIC_NAV` below, so the routes and the menu cannot
 * disagree: a nav item with no page here is a compile error, because the record is typed
 * to cover every path the nav declares. The alternative, two parallel lists, is how a menu
 * ends up with an item that navigates nowhere.
 */
const ELEMENTS: Record<(typeof CLINIC_NAV)[number]['path'], ReactElement> = {
  '/dashboard': <OverviewPage />,
  '/appointments': <AppointmentsPage />,
  '/patients': <PatientsPage />,
  '/staff': <StaffPage />,
  '/services': <ServicesPage />,
  '/calls': <CallsPage />,
  '/reminders': <RemindersPage />,
  '/reports': <ReportsPage />,
  '/settings': <SettingsPage />,
  '/mobile-app': <AndroidAppPage />,
  '/activity-log': <ActivityLogPage />,
};

/**
 * The signed-in frame.
 *
 * Reads the role from the session rather than taking it as a prop, because a route element
 * has no way to be handed one. `RequireSession` has already established that there is a
 * user by the time this renders; the narrowing is for the compiler, not for a real case.
 */
const Shell = () => {
  const { user, signOut } = useAuth();

  if (user === undefined) {
    return null;
  }

  return (
    // The same splash as restoring the session, so the two waits read as one.
    <Suspense fallback={<AppSplash label="Loading ClinicAI" />}>
      <AppShell
        role={user.role}
        items={CLINIC_NAV}
        personName={user.fullName}
        onSignOut={() => {
          void signOut();
        }}
      />
    </Suspense>
  );
};

/**
 * Sends a signed-in user to the first page their role actually reaches.
 *
 * NOT A CONSTANT `/dashboard`, and that is not a nicety. Overview reads `analytics`, which
 * the matrix denies to STAFF, so a fixed redirect would drop every staff member on a page
 * they may not read, at every single sign-in, and the only thing they would ever see is the
 * no-access screen. A role that reaches nothing in this application gets the explanation
 * instead, which is the platform-role case.
 */
const Landing = () => {
  const { user } = useAuth();

  if (user === undefined) {
    return null;
  }

  const first = landingPath(CLINIC_NAV, user.role);

  return first === undefined ? (
    <NoAccessPage reason="Your role does not include access to any part of the clinic dashboard. If you are an ClinicAI administrator, use the admin console instead." />
  ) : (
    <Navigate to={first} replace />
  );
};

/** An unknown path inside the shell. Sent to the landing route rather than a dead end. */
const NotFound = () => {
  const location = useLocation();
  return <Navigate to="/" replace state={{ unknownPath: location.pathname }} />;
};

const AppRouteTable = () => (
  <Routes>
    <Route path="/sign-in" element={<SignInPage audienceNote="Clinic dashboard" />} />
    <Route path="/change-password" element={<ChangePasswordPage />} />

    <Route element={<RequireSession />}>
      <Route element={<Shell />}>
        <Route index element={<Landing />} />
        {/*
         * Detail routes, which the navigation does not list.
         *
         * They sit beside the nav-driven routes rather than inside them because a patient
         * profile is not a menu item: it is reached from a row. The permission is the same
         * cell as the list, declared here rather than inherited, so reading this file
         * answers "who may open this" without following a parent route.
         */}
        <Route
          path="/patients/:patientId"
          element={
            <RequirePermission resource="patients" action="read" fallback={<NoAccessPage />}>
              <Suspense fallback={<DelayedLoading label="Loading the page" />}>
                <PatientProfilePage />
              </Suspense>
            </RequirePermission>
          }
        />

        {CLINIC_NAV.map((item) => (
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
 * Fetches the signed-in frame and every screen while the session is still being restored
 * (2026-12-04), so the two happen together rather than one after the other, and moving
 * between screens later never waits on a download.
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
