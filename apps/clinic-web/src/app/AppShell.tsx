import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import {
  Activity,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  BarChart3,
  BellRing,
  Building2,
  CalendarDays,
  ClipboardList,
  History,
  LayoutDashboard,
  Menu,
  PhoneCall,
  Settings,
  ShieldCheck,
  Smartphone,
  Stethoscope,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { isUserRole, type Role, type UserRole } from '@clinicai/shared';
import { Logo, LogoMark } from '../components/ui/Logo';
import { cn } from '../components/ui/cn';
import { BookingProvider, useBooking } from '../features/appointments/BookingProvider';
import { GlobalSearch } from '../features/search/GlobalSearch';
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
  History,
  LayoutDashboard,
  PhoneCall,
  Settings,
  ShieldCheck,
  Smartphone,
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
      className="flex h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-accent font-semibold text-inverse text-sm shadow-accent transition-colors hover:bg-accent-strong max-sm:w-10 sm:pr-4 sm:pl-3"
    >
      <Plus size={18} aria-hidden="true" />
      <span className="max-sm:sr-only">New Appointment</span>
    </button>
  );
};

const SIDEBAR_ID = 'app-sidebar';

/**
 * THE TABLET RANGE (2026-12-15): from 1024px, where the drawer ends, up to 1280px. An iPad held
 * upright is 1024 to 1032px wide, and a 252px sidebar beside the page left it too narrow for the
 * dashboard's cards. So in this range the expanded sidebar opens OVER the page, as the drawer
 * does, and the page keeps the rail's width. From 1280px up it sits beside the page as before.
 * Must match the `lg:max-xl:` classes below.
 */
const TABLET_RANGE = '(min-width: 1024px) and (max-width: 1279.98px)';

/** Read at the moment of use, so a window resized or rotated since the page loaded is honoured. */
const sidebarOverlaysPage = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(TABLET_RANGE).matches;

const SidebarToggle = ({
  collapsed,
  onToggle,
  className,
}: {
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly className?: string | undefined;
}) => {
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  const Glyph = collapsed ? ChevronRight : ChevronLeft;
  /*
   * THE DRAWER'S ICONS IN THE TABLET RANGE (2026-12-15). There the sidebar opens over the page
   * as the drawer does, so it shows the drawer's menu and close icons, not the chevrons that
   * mean "push the page aside" from 1280px up.
   */
  const TabletGlyph = collapsed ? Menu : X;

  return (
    <button
      type="button"
      aria-controls={SIDEBAR_ID}
      aria-expanded={!collapsed}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={cn('group grid size-10 shrink-0 place-items-center rounded-full', className)}
    >
      <span className="grid size-7 place-items-center rounded-full border border-border-strong bg-surface text-muted shadow-control transition-colors group-hover:text-default lg:max-xl:size-9">
        <Glyph size={14} strokeWidth={2.25} aria-hidden="true" className="lg:max-xl:hidden" />
        <TabletGlyph
          size={collapsed ? 18 : 16}
          strokeWidth={collapsed ? 2 : 2.25}
          aria-hidden="true"
          className="hidden lg:max-xl:block"
        />
      </span>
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
  /**
   * STARTS AS THE RAIL (2026-12-03), at the clinic's request: the page gets the width, and the
   * icons keep their names as tooltips. It is not remembered between visits, because nothing
   * is written to browser storage (D-002); the full menu is one click away.
   */
  const [collapsed, setCollapsed] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const rail = collapsed && !drawerOpen;
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    menuButton.current?.focus();
  }, []);

  /** Escape closes the expanded sidebar only where it covers the page (the tablet range). */
  useEffect(() => {
    if (collapsed) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && sidebarOverlaysPage()) {
        setCollapsed(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [collapsed]);

  useEffect(() => {
    if (!drawerOpen) {
      return undefined;
    }
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeDrawer();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerOpen, closeDrawer]);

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
      <div
        className={cn(
          'grid min-h-screen bg-background lg:grid-cols-[76px_minmax(0,1fr)]',
          'xl:transition-[grid-template-columns] xl:duration-200',
          // Only from 1280px does the open sidebar take its width from the page.
          !collapsed && 'xl:grid-cols-[252px_minmax(0,1fr)]',
        )}
      >
        {drawerOpen && (
          <button
            type="button"
            aria-label="Close the menu"
            tabIndex={-1}
            onClick={closeDrawer}
            className="fixed inset-0 z-40 cursor-default bg-scrim backdrop-blur-[3px] lg:hidden"
          />
        )}

        {/* The same backdrop for the sidebar opened over the page in the tablet range. */}
        {!collapsed && (
          <button
            type="button"
            aria-label="Collapse the menu"
            tabIndex={-1}
            onClick={() => {
              setCollapsed(true);
            }}
            className="fixed inset-0 z-40 hidden cursor-default bg-scrim backdrop-blur-[3px] lg:max-xl:block"
          />
        )}

        {/*
         * THE COLUMN IS PINNED TO THE WINDOW (2026-12-16), not stretched with the page. Stretched,
         * it was only as tall as the grid row, and the dashboard's cards can overflow their
         * fixed-height grid on a short window: the page then scrolled and took the sidebar with
         * it. Pinned at the window's height, the menu stays put whatever the page does.
         */}
        <div
          className={cn(
            'border-r border-border-chrome bg-surface max-lg:overflow-hidden',
            'lg:sticky lg:top-0 lg:h-dvh lg:self-start',
            'max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-50 max-lg:w-[272px] max-lg:max-w-[85vw] max-lg:shadow-modal',
            drawerOpen
              ? 'max-lg:visible max-lg:translate-x-0 max-lg:[transition:transform_200ms,visibility_0s]'
              : 'max-lg:invisible max-lg:-translate-x-full max-lg:[transition:transform_200ms,visibility_0s_200ms]',
          )}
        >
          <aside
            id={SIDEBAR_ID}
            className={cn(
              'sticky top-0 flex h-dvh flex-col overflow-hidden px-4',
              // Open in the tablet range: over the page, not beside it.
              !collapsed &&
                'lg:max-xl:fixed lg:max-xl:inset-y-0 lg:max-xl:left-0 lg:max-xl:z-50 lg:max-xl:w-[252px] lg:max-xl:border-border-chrome lg:max-xl:border-r lg:max-xl:bg-surface lg:max-xl:shadow-modal',
            )}
          >
            <div
              className={cn(
                'flex h-[76px] shrink-0 items-center',
                rail ? 'justify-center' : 'justify-between pl-2',
              )}
            >
              {rail ? <LogoMark /> : <Logo subtitle={subtitle} />}
              {!rail && (
                <SidebarToggle
                  collapsed={false}
                  className="max-lg:hidden"
                  onToggle={() => {
                    setCollapsed(true);
                  }}
                />
              )}
              {drawerOpen && (
                <button
                  ref={closeButton}
                  type="button"
                  aria-label="Close menu"
                  onClick={closeDrawer}
                  className="group grid size-10 shrink-0 place-items-center rounded-full lg:hidden"
                >
                  <span className="grid size-7 place-items-center rounded-full border border-border-strong bg-surface text-muted shadow-control transition-colors group-hover:text-default">
                    <X size={14} strokeWidth={2.25} aria-hidden="true" />
                  </span>
                </button>
              )}
            </div>

            {rail && (
              <div className="flex shrink-0 justify-center pb-2">
                <SidebarToggle
                  collapsed={collapsed}
                  onToggle={() => {
                    setCollapsed(false);
                  }}
                />
              </div>
            )}

            {/* `aria-label` because there are two navigation landmarks on some pages. */}
            <nav aria-label="Main" className="flex min-h-0 flex-col gap-5 overflow-y-auto pt-2">
              {groupsOf(menu).map((group, index) => (
                <div key={group.label ?? 'main'} className="flex flex-col gap-1">
                  {rail
                    ? index > 0 && (
                        <span
                          aria-hidden="true"
                          className="mx-2 mb-1 border-border-chrome border-t"
                        />
                      )
                    : group.label !== null && (
                        <span className="whitespace-nowrap px-3 pb-1 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.8px]">
                          {group.label}
                        </span>
                      )}
                  {group.items.map((item) => (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      title={rail ? item.label : undefined}
                      onClick={() => {
                        setDrawerOpen(false);
                        // Over the page, an open sidebar would hide the page just opened.
                        if (sidebarOverlaysPage()) {
                          setCollapsed(true);
                        }
                      }}
                      className={({ isActive }) =>
                        cn(
                          'flex h-10 items-center gap-3 rounded-xl text-sm transition-colors',
                          rail ? 'justify-center' : 'px-3',
                          isActive
                            ? 'bg-accent font-semibold text-inverse shadow-accent'
                            : 'font-medium text-muted hover:bg-surface-muted hover:text-default',
                        )
                      }
                    >
                      <Icon name={item.icon} />
                      <span className={rail ? 'sr-only' : 'whitespace-nowrap'}>{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              ))}
            </nav>

            <div className="mt-auto shrink-0 pt-3 pb-4">
              <TodayStamp compact={rail} />
            </div>
          </aside>
        </div>

        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-2 sm:h-[76px] bg-background/85 px-4 backdrop-blur-md sm:gap-3 sm:px-6 lg:px-8">
            <button
              ref={menuButton}
              type="button"
              aria-label="Open menu"
              aria-controls={SIDEBAR_ID}
              aria-expanded={drawerOpen}
              onClick={() => {
                setDrawerOpen(true);
              }}
              className="group -ml-1 grid size-10 shrink-0 place-items-center rounded-full lg:hidden"
            >
              <span className="grid size-9 place-items-center rounded-full border border-border-strong bg-surface text-muted shadow-control transition-colors group-hover:text-default">
                <Menu size={18} aria-hidden="true" />
              </span>
            </button>

            <PageTitle items={visible} />

            <div className="flex-1" />

            <GlobalSearch />

            <NewAppointmentButton />

            <PersonMenu role={role} personName={personName} onSignOut={onSignOut} />
          </header>

          <main className="min-w-0 flex-1 px-4 pt-2 pb-10 sm:px-6 lg:px-8">
            <Outlet />
          </main>
        </div>
      </div>
    </BookingProvider>
  );
};

/**
 * The menu in two groups: the day's work, then how the clinic is set up. By path, so the
 * permission matrix still decides what appears and this only decides where. The day's work
 * has no heading (removed on the clinic's request, 2026-12-16): it is the menu's first group,
 * so it needs no name, and "Clinic" still marks where the setup pages start.
 */
const SETUP_PATHS: ReadonlySet<string> = new Set([
  '/services',
  '/staff',
  '/settings',
  '/mobile-app',
  '/activity-log',
  '/reminders',
]);

const groupsOf = (
  menu: readonly NavItem[],
): readonly { readonly label: string | null; readonly items: readonly NavItem[] }[] =>
  [
    { label: null, items: menu.filter((item) => !SETUP_PATHS.has(item.path)) },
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
const TodayStamp = ({ compact }: { readonly compact: boolean }) => {
  const today = new Date();
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat('en-IN', options).format(today);

  if (compact) {
    return (
      <time
        dateTime={today.toISOString().slice(0, 10)}
        title={part({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        className="mx-auto flex size-11 shrink-0 flex-col items-center justify-center rounded-xl bg-surface shadow-control"
      >
        <span className="font-bold text-[0.625rem] text-accent uppercase leading-none">
          {part({ month: 'short' })}
        </span>
        <span className="font-bold text-default text-md leading-tight">
          {part({ day: 'numeric' })}
        </span>
      </time>
    );
  }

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
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const label = roleLabel(role);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) {
      return;
    }

    closeButton.current?.focus();
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
    };
  }, [open]);

  return (
    <div
      ref={menu}
      className="relative"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label="Account menu"
        onClick={() => {
          setOpen((previous) => !previous);
        }}
        className="flex h-11 shrink-0 items-center gap-2.5 rounded-full border border-border-chrome bg-surface py-1 pr-1 pl-1 text-left shadow-control hover:border-border-strong sm:pr-3"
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
        <ChevronDown size={16} aria-hidden="true" className="text-muted max-sm:hidden" />
      </button>

      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Account"
          className="absolute top-[54px] right-0 z-50 w-[320px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border-chrome bg-surface shadow-popover"
        >
          <div className="flex items-center justify-between border-border-chrome border-b px-4 py-3">
            <strong className="font-semibold text-[0.9375rem] text-default">
              {personName ?? label}
            </strong>
            <button
              ref={closeButton}
              type="button"
              aria-label="Close"
              onClick={close}
              className="grid size-7 place-items-center rounded-lg bg-background text-muted hover:text-default"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-col items-center gap-1 px-5 pt-5 pb-5 text-center">
            <span className="mb-2 grid size-[58px] place-items-center rounded-full bg-accent-contrast font-bold text-accent text-lg">
              {initialsOf(personName ?? label)}
            </span>
            <span className="font-medium text-[0.9375rem] text-default">{personName ?? label}</span>
            <span className="text-muted text-xs">{label}</span>

            <button
              type="button"
              disabled={signingOut}
              onClick={() => {
                setSigningOut(true);
                onSignOut();
              }}
              className="mt-4 h-10 w-full rounded-full border border-danger/20 bg-danger-surface font-semibold text-danger text-sm hover:border-danger/40 disabled:opacity-60"
            >
              {signingOut ? 'Signing out…' : 'Logout'}
            </button>
          </div>
        </div>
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
  if (active === undefined || active.path === '/dashboard') {
    return (
      <p className="m-0 flex min-w-0 flex-col leading-tight">
        <span className="truncate font-bold text-default text-lg tracking-[-0.4px] sm:text-xl">
          Dashboard
        </span>
        <span className="truncate text-muted text-xs">
          Everything happening at the clinic today
        </span>
      </p>
    );
  }

  return (
    <div className="flex min-w-0 flex-col leading-tight">
      <h1 className="m-0 truncate font-bold text-default text-lg tracking-[-0.4px] sm:text-xl">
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
  '/mobile-app': 'Get the Android app, and set when the AI answers each clinic phone',
  '/activity-log': 'Who added or changed what, and when',
  '/reminders': 'Messages sent before a visit',
  '/reports': 'Patients, appointments and calls for any period, as a PDF',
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
