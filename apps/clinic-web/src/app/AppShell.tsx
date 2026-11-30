import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import {
  Activity,
  ChevronDown,
  Plus,
  Search,
  BarChart3,
  BellRing,
  Building2,
  CalendarDays,
  ClipboardList,
  LayoutDashboard,
  PhoneCall,
  Settings,
  ShieldCheck,
  Stethoscope,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { isUserRole, type Role, type UserRole } from '@clinicai/shared';
import { Logo } from '../components/ui/Logo';
import { cn } from '../components/ui/cn';
import { BookingProvider, useBooking } from '../features/appointments/BookingProvider';
import { visibleNavigation, type NavItem } from './navigation';

/**
 * The signed-in frame: a sidebar, a top bar and the page.
 *
 * ONE SHELL, BOTH APPLICATIONS. The clinic dashboard and the admin console pass different
 * `items` and a different `subtitle`, and take their accent from the token the app's own
 * stylesheet overrides. Nothing else differs, which is the point: two shells would drift.
 *
 * The menu is `visibleNavigation(items, role)`, so it is the shared permission matrix that
 * decides what appears. There is no second list of rules here.
 */

/**
 * `UserRole`, not `Role`: the voice agent is a principal in the permission matrix and
 * never a signed-in person, so a label for it would be a label nothing can ever show. The
 * type is what keeps it out of this map, and out of any dropdown built from one.
 */
const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super admin',
  INTERNAL_ADMIN: 'Internal admin',
  CLINIC_OWNER: 'Clinic owner',
  CLINIC_MANAGER: 'Clinic manager',
  DOCTOR: 'Doctor',
  STAFF: 'Staff',
};

/**
 * The signed-in person's role, in words.
 *
 * The guard is not defensive decoration: `role` arrives as a `Role`, which includes the
 * voice agent, and no session can ever carry that. Rather than widen the map to hold a
 * label nothing can display, an impossible role falls back to a plain string.
 */
const roleLabel = (role: Role): string => (isUserRole(role) ? ROLE_LABELS[role] : 'Unknown role');

/**
 * The icons the navigation can name, imported one by one.
 *
 * NOT `import * as icons from 'lucide-react'`, which is what this was first written as and
 * what the bundle budget caught: the namespace import defeats tree shaking and pulled all
 * ~1500 icons into the entry chunk, 1.2 MB of JavaScript to render twelve glyphs. Naming
 * them costs a line each and is the difference between a 100 KB entry and a 1.2 MB one.
 *
 * Icons stay strings in `navigation.ts` so that module remains plain data with no React
 * import, which is what lets it be unit tested against the permission matrix without
 * rendering anything. This map is where a string becomes a component.
 */
const ICONS: Record<string, LucideIcon> = {
  Activity,
  BarChart3,
  BellRing,
  Building2,
  CalendarDays,
  ClipboardList,
  LayoutDashboard,
  PhoneCall,
  Settings,
  ShieldCheck,
  Stethoscope,
  Users,
};

const Icon = ({ name }: { readonly name: string }) => {
  const Resolved = ICONS[name];
  return Resolved === undefined ? null : <Resolved size={16} aria-hidden="true" />;
};

/** The top bar's New Appointment: opens the booking sheet over whatever is on screen. */
const NewAppointmentButton = () => {
  const openBooking = useBooking();

  return (
    <button
      type="button"
      onClick={() => {
        openBooking();
      }}
      className="flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-accent pr-4 pl-3 font-semibold text-inverse text-sm shadow-accent transition-colors hover:bg-accent-strong"
    >
      <Plus size={18} aria-hidden="true" />
      New Appointment
    </button>
  );
};

export const AppShell = ({
  role,
  items,
  subtitle,
  personName,
  onSignOut,
}: {
  readonly role: Role;
  readonly items: readonly NavItem[];
  /** "Admin" beside the wordmark in the console. Absent in the clinic dashboard. */
  readonly subtitle?: string | undefined;
  /**
   * The signed-in person's name, for the header.
   *
   * Optional because the session does not carry one yet: `CurrentUser` has an id, an
   * organisation, a role and the password flag, and nothing else. The design puts a name
   * above the role in the header, so the prop exists and the fallback is the role on its
   * own rather than a placeholder name nobody has.
   */
  readonly personName?: string | undefined;
  readonly onSignOut: () => void;
}) => {
  const visible = visibleNavigation(items, role);
  // The sidebar is the design's six; `visible` still names every page, for the page title.
  const menu = visible.filter((item) => item.inMenu !== false);

  return (
    /**
     * THE 2026-11-25 REDESIGN. A white sidebar with the navigation in two groups and the
     * selected item filled in the accent, as the buttons are; then the page, whose header carries the page's own title
     * on the left (where the old breadcrumb sat above the content) and the actions on the
     * right, with the selected item in the accent, as the buttons are. The header sits on the page colour rather than on a white bar, so the cards
     * below read as the surfaces and the chrome recedes.
     */
    /*
     * The booking sheet is mounted here, once, so "New Appointment" and every other way of
     * booking opens it over the current screen rather than on the appointments page.
     */
    <BookingProvider>
      <div className="grid min-h-screen grid-cols-[252px_minmax(0,1fr)] bg-background">
        {/*
         * The column stretches with the page (so its white and its edge run the full height
         * of a long page) and the panel inside it sticks to the window.
         */}
        <div className="border-r border-border-chrome bg-surface">
          <aside className="sticky top-0 flex h-screen flex-col px-4 pb-4">
            <div className="flex h-[76px] shrink-0 items-center px-2">
              <Logo subtitle={subtitle} />
            </div>

            {/* `aria-label` because there are two navigation landmarks on some pages. */}
            <nav aria-label="Main" className="flex flex-col gap-5 pt-2">
              {groupsOf(menu).map((group) => (
                <div key={group.label} className="flex flex-col gap-1">
                  <span className="px-3 pb-1 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.8px]">
                    {group.label}
                  </span>
                  {group.items.map((item) => (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      className={({ isActive }) =>
                        cn(
                          'flex h-10 items-center gap-3 rounded-xl px-3 text-sm transition-colors',
                          isActive
                            ? 'bg-accent font-semibold text-inverse shadow-accent'
                            : 'font-medium text-muted hover:bg-surface-muted hover:text-default',
                        )
                      }
                    >
                      <Icon name={item.icon} />
                      <span>{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              ))}
            </nav>

            <div className="flex-1" />

            <TodayStamp />
          </aside>
        </div>

        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-30 flex h-[76px] items-center gap-3 bg-background/85 px-8 backdrop-blur-md">
            <PageTitle items={visible} />

            <div className="flex-1" />

            <GlobalSearch />

            <NewAppointmentButton />

            <PersonMenu role={role} personName={personName} onSignOut={onSignOut} />
          </header>

          <main className="min-w-0 flex-1 px-8 pt-2 pb-10">
            <Outlet />
          </main>
        </div>
      </div>
    </BookingProvider>
  );
};

/**
 * The menu in two groups: the day's work, then how the clinic is set up. By path, so the
 * permission matrix still decides what appears and this only decides where.
 */
const SETUP_PATHS: ReadonlySet<string> = new Set([
  '/services',
  '/staff',
  '/settings',
  '/reminders',
]);

const groupsOf = (
  menu: readonly NavItem[],
): readonly { readonly label: string; readonly items: readonly NavItem[] }[] =>
  [
    { label: 'Workspace', items: menu.filter((item) => !SETUP_PATHS.has(item.path)) },
    { label: 'Clinic', items: menu.filter((item) => SETUP_PATHS.has(item.path)) },
  ].filter((group) => group.items.length > 0);

/**
 * Today's date, as the header states it.
 *
 * THE BROWSER'S DAY, NOT THE CLINIC'S, and that is a deliberate limitation rather than an
 * oversight. The shell is shared with the admin console, which belongs to no clinic and so
 * has no time zone, and a header that read the clinic query would make every screen in both
 * applications wait on it. Everything that MATTERS clinically, every appointment time, every
 * agenda boundary, is rendered in the clinic's zone by `lib/clinicTime`. This is a greeting.
 */
const TodayStamp = () => {
  const today = new Date();
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat('en-IN', options).format(today);

  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface-muted p-3">
      <span className="flex size-11 shrink-0 flex-col items-center justify-center rounded-xl bg-surface shadow-control">
        <span className="font-bold text-[0.625rem] text-accent uppercase leading-none">
          {part({ month: 'short' })}
        </span>
        <span className="font-bold text-default text-md leading-tight">
          {part({ day: 'numeric' })}
        </span>
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-muted text-xs">
          Today, {part({ month: 'long', year: 'numeric' })}
        </span>
        <time
          dateTime={today.toISOString().slice(0, 10)}
          className="font-semibold text-default text-sm"
        >
          {part({ weekday: 'long' })}
        </time>
      </span>
    </div>
  );
};

/**
 * The signed-in person, and the only way out of the application.
 *
 * The design draws a name, a role and a chevron. The chevron implies a menu, and the one
 * thing that menu has to contain is signing out, which the previous header carried as a
 * button of its own. So the control is the design's and the function is unchanged.
 */
const PersonMenu = ({
  role,
  personName,
  onSignOut,
}: {
  readonly role: Role;
  readonly personName: string | undefined;
  readonly onSignOut: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const label = roleLabel(role);

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => {
          setOpen((previous) => !previous);
        }}
        className="flex h-11 shrink-0 items-center gap-2.5 rounded-full border border-border-chrome bg-surface py-1 pr-3 pl-1 text-left shadow-control hover:border-border-strong"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-contrast font-bold text-accent text-xs">
          {initialsOf(personName ?? label)}
        </span>
        <span className="hidden flex-col whitespace-nowrap leading-tight 2xl:flex">
          <span className="font-semibold text-default text-sm">{personName ?? label}</span>
          <span className="text-muted text-xs">
            {personName === undefined ? 'Signed in' : label}
          </span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className="text-muted" />
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close the account menu"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => {
              setOpen(false);
            }}
          />
          {/*
           * The reference's account card: the name and a close button across the top, then
           * the person large and centred, then their two actions at full width, the
           * destructive one tinted red and last.
           */}
          <div
            role="dialog"
            aria-label="Account"
            className="absolute top-[54px] right-0 z-50 w-[320px] overflow-hidden rounded-2xl border border-border-chrome bg-surface shadow-popover"
          >
            <div className="flex items-center justify-between border-border-chrome border-b px-4 py-3">
              <strong className="font-semibold text-[0.9375rem] text-default">
                {personName ?? label}
              </strong>
              <button
                type="button"
                aria-label="Close"
                onClick={() => {
                  setOpen(false);
                }}
                className="grid size-7 place-items-center rounded-lg bg-background text-muted hover:text-default"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-col items-center gap-1 px-5 pt-5 pb-5 text-center">
              <span className="mb-2 grid size-[58px] place-items-center rounded-full bg-accent-contrast font-bold text-accent text-lg">
                {initialsOf(personName ?? label)}
              </span>
              <span className="font-medium text-[0.9375rem] text-default">
                {personName ?? label}
              </span>
              <span className="text-muted text-xs">{label}</span>

              <div className="mt-4 flex w-full flex-col gap-2">
                {/*
                 * Present and inert: there is no profile screen yet. The design draws it,
                 * and a button that went nowhere would be worse than one that says so.
                 */}
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="A profile screen is not available yet."
                  className="h-10 w-full cursor-not-allowed rounded-full border border-border-chrome bg-surface font-semibold text-muted text-sm"
                >
                  View profile
                </button>
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={() => {
                    setSigningOut(true);
                    onSignOut();
                  }}
                  className="h-10 w-full rounded-full border border-danger/20 bg-danger-surface font-semibold text-danger text-sm hover:border-danger/40 disabled:opacity-60"
                >
                  {signingOut ? 'Signing out…' : 'Logout'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

/** `Priya Shah` to `PS`, and a single word to its first two letters. */
const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '';
  const last = words.length > 1 ? (words.at(-1) ?? '') : '';

  return (last === '' ? first.slice(0, 2) : `${first[0] ?? ''}${last[0] ?? ''}`).toUpperCase();
};

/**
 * The prototype's global search box, rendered and DISABLED.
 *
 * ─── WHY IT IS HERE AT ALL, AND WHY IT DOES NOTHING ─────────────────────────────
 *
 * The capture has a search box across the top of every screen that searches patients,
 * appointments and calls at once. There is no endpoint that does that: the patient list and
 * the appointment list each search their own resource, and calls do not exist yet.
 *
 * Leaving it out is a visible difference from the prototype. Wiring it to something that
 * searched one resource and claimed to search three would be a lie. A disabled control with
 * "Soon" beside it is neither: the chrome matches, and nobody is misled about what it does.
 * `aria-disabled` and `readOnly` rather than `disabled` alone, so a screen reader announces
 * the field and its state instead of skipping it.
 */
const GlobalSearch = () => (
  <div className="relative hidden w-[360px] min-w-0 max-w-full xl:block">
    <label htmlFor="global-search" className="sr-only">
      Search patients, appointments or calls
    </label>
    <Search
      size={18}
      aria-hidden="true"
      className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3.5 text-subtle"
    />
    <input
      id="global-search"
      type="search"
      disabled
      aria-disabled="true"
      aria-describedby="global-search-soon"
      title="Searching everything at once is coming soon."
      placeholder="Search patients, appointments or calls…"
      className="h-10 w-full cursor-not-allowed rounded-full border border-border-chrome bg-surface pr-12 pl-[42px] text-sm text-default shadow-control placeholder:text-subtle"
    />
    {/*
     * The reference's ⌘K chip, drawn as it is drawn. It is decoration on a disabled field,
     * so it is hidden from assistive technology, and the sentence that IS announced says
     * what is true: this search is not available yet.
     */}
    <span
      aria-hidden="true"
      className="-translate-y-1/2 absolute top-1/2 right-2.5 grid h-6 min-w-[27px] place-items-center rounded-full bg-surface-muted px-1.5 text-subtle text-xs"
    >
      ⌘K
    </span>
    <span id="global-search-soon" className="sr-only">
      Not available yet.
    </span>
  </div>
);

/**
 * The breadcrumb and heading every page carries, rendered ONCE by the shell.
 *
 * ─── WHY IT IS HERE AND NOT IN EACH SCREEN ──────────────────────────────────────
 *
 * The prototype draws the same treatment at the top of all nine screens: "Overview /
 * Patients" above a large title. Nine copies would be nine chances for one of them to use a
 * different size, and the detail screens show that it is not really a property of a screen at
 * all: the patient profile's heading is "Patients", the list it came from, with its own back
 * link underneath.
 *
 * THE ACTIVE ITEM IS THE LONGEST MATCHING PREFIX, which is what makes `/patients/:id` carry
 * the Patients heading. Exact matching would leave every detail page with no title.
 */
const PageTitle = ({ items }: { readonly items: readonly NavItem[] }) => {
  const { pathname } = useLocation();

  const active = [...items]
    .filter((item) => pathname === item.path || pathname.startsWith(`${item.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];

  /**
   * NO HEADING ON THE OVERVIEW. That page opens on its own greeting card and carries its own
   * `h1`, visually hidden; a second one here would give the page two.
   */
  if (active === undefined || active.path === '/overview') {
    return (
      <p className="m-0 flex flex-col leading-tight">
        <span className="font-bold text-default text-xl tracking-[-0.4px]">Overview</span>
        <span className="text-muted text-xs">Everything happening at the clinic today</span>
      </p>
    );
  }

  return (
    <div className="flex min-w-0 flex-col leading-tight">
      <h1 className="m-0 truncate font-bold text-default text-xl tracking-[-0.4px]">
        {active.label}
      </h1>
      <span className="truncate text-muted text-xs">{SUBTITLES[active.path] ?? 'ClinicAI'}</span>
    </div>
  );
};

/** The line under each page's title: what the page is for, in a few words. */
const SUBTITLES: Readonly<Record<string, string>> = {
  '/appointments': 'Book, move and close visits',
  '/patients': 'Everyone registered with the clinic',
  '/calls': 'Every call the AI receptionist answered',
  '/services': 'What the clinic offers, how long it takes and what it costs',
  '/staff': 'The doctors and the team',
  '/settings': 'Hours, doctors and how the clinic runs',
  '/reminders': 'Messages sent before a visit',
  '/reports': 'How the clinic is doing',
};

/** A page heading for a screen that needs its own, inside the shell's. */
export const PageHeading = ({
  title,
  description,
}: {
  readonly title: string;
  readonly description?: string | undefined;
}) => (
  <div className="mb-5 flex flex-col gap-1">
    <h1 className="m-0 text-xl font-bold text-default">{title}</h1>
    {description !== undefined && <p className="m-0 text-xs text-muted">{description}</p>}
  </div>
);
