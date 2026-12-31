import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import {
  Bot,
  ArrowLeft,
  Building2,
  ChevronLeft,
  ChevronRight,
  History,
  Menu,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@clinicai/shared';
import { Logo, LogoMark } from '../components/ui/Logo';
import { cn } from '../components/ui/cn';
import type { NavItem } from './navigation';
import { PersonMenu } from './PersonMenu';

/**
 * The signed-in frame: a sidebar, a header and the page.
 *
 * THE CLINIC DASHBOARD'S FRAME, WITH LESS IN IT (2026-12-29). The same white sidebar that
 * starts as a rail, the same header on the page colour and the same drawer below 1024px, held
 * here as this console's own copy (D-009). What the dashboard's has and this does not (search,
 * New Appointment, the date) belongs to a clinic's day rather than to managing clinics.
 *
 * It draws the items it is given. The router has already left out what this person may not read,
 * so there is no second list of rules here.
 */

/**
 * The icons the navigation can name, imported one by one: a namespace import of lucide pulled
 * all of its icons into the entry chunk. They stay strings in `navigation.ts` so that module
 * is plain data a test can read against the permission matrix.
 */
const ICONS: Record<string, LucideIcon> = { Bot, Building2, History, Users };

const Icon = ({ name }: { readonly name: string }) => {
  const Resolved = ICONS[name];
  return Resolved === undefined ? null : <Resolved size={18} aria-hidden="true" />;
};

const ROOM_FOR_SIDEBAR = 1360;

const SIDEBAR_ID = 'app-sidebar';

const ROUND_BUTTON =
  'grid size-10 shrink-0 place-items-center rounded-full border border-border-strong bg-surface text-muted shadow-control transition-colors hover:text-default';

/**
 * The page's title, or the way back to the list a page belongs to.
 *
 * A page under a menu item (one clinic, a new clinic) carries its own heading, so here it gets
 * the link back and not a second title.
 */
const HeaderTitle = ({ items }: { readonly items: readonly NavItem[] }) => {
  const { pathname } = useLocation();
  const current = items.find((item) => pathname === item.path);

  if (current !== undefined) {
    return (
      <div className="flex min-w-0 flex-col leading-tight">
        <h1 className="m-0 truncate font-bold text-default text-lg tracking-[-0.4px] sm:text-xl">
          {current.label}
        </h1>
        <span className="text-muted text-xs max-sm:sr-only">{current.description}</span>
      </div>
    );
  }

  const parent = items.find((item) => pathname.startsWith(`${item.path}/`));

  return parent === undefined ? null : (
    <Link
      to={parent.path}
      className="-ml-2 flex h-10 items-center gap-2 rounded-full px-3 font-semibold text-muted text-sm hover:bg-surface hover:text-default"
    >
      <ArrowLeft size={16} aria-hidden="true" />
      {parent.path === '/team' ? 'The team' : `All ${parent.label.toLowerCase()}`}
    </Link>
  );
};

export const AppShell = ({
  role,
  items,
  personName,
  onSignOut,
}: {
  readonly role: Role;
  readonly items: readonly NavItem[];
  readonly personName: string;
  readonly onSignOut: () => void;
}) => {
  /**
   * Open where there is room, so nobody has to learn the icons first. The dashboard starts as the
   * rail to leave room for its calendar. Not remembered: nothing is stored (D-002).
   */
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < ROOM_FOR_SIDEBAR);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const rail = collapsed && !drawerOpen;
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    menuButton.current?.focus();
  }, []);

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

  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  const ToggleGlyph = collapsed ? ChevronRight : ChevronLeft;

  return (
    <div
      className={cn(
        'grid min-h-screen bg-background lg:transition-[grid-template-columns] lg:duration-200',
        collapsed ? 'lg:grid-cols-[76px_minmax(0,1fr)]' : 'lg:grid-cols-[232px_minmax(0,1fr)]',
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

      <aside
        id={SIDEBAR_ID}
        className={cn(
          'flex h-dvh flex-col overflow-hidden border-border-chrome border-r bg-surface px-4 lg:sticky lg:top-0',
          'max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-50 max-lg:w-[272px] max-lg:max-w-[85vw] max-lg:shadow-modal',
          // Invisible as well as off screen when closed, so its links leave the tab order.
          drawerOpen
            ? 'max-lg:visible max-lg:translate-x-0 max-lg:[transition:transform_200ms,visibility_0s]'
            : 'max-lg:invisible max-lg:-translate-x-full max-lg:[transition:transform_200ms,visibility_0s_200ms]',
        )}
      >
        <div
          className={cn(
            'flex h-[76px] shrink-0 items-center',
            rail ? 'justify-center' : 'justify-between pl-1',
          )}
        >
          {rail ? <LogoMark /> : <Logo subtitle="Admin" />}
          {drawerOpen && (
            <button
              ref={closeButton}
              type="button"
              aria-label="Close menu"
              onClick={closeDrawer}
              className={cn(ROUND_BUTTON, 'lg:hidden')}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* `aria-label` because the clinic page has a navigation landmark of its own. */}
        <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pt-2">
          {items.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              title={rail ? item.label : undefined}
              onClick={() => {
                setDrawerOpen(false);
              }}
              className={({ isActive }) =>
                cn(
                  'flex h-11 shrink-0 items-center gap-3 rounded-xl text-sm transition-colors',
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
        </nav>

        <div className={cn('flex shrink-0 py-4 max-lg:hidden', rail && 'justify-center')}>
          <button
            type="button"
            aria-controls={SIDEBAR_ID}
            aria-expanded={!collapsed}
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={() => {
              setCollapsed((previous) => !previous);
            }}
            className={ROUND_BUTTON}
          >
            <ToggleGlyph size={16} aria-hidden="true" />
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 bg-background/85 backdrop-blur-md">
          {/* As wide as the page under it, so the two line up on a large screen. */}
          <div className="mx-auto flex h-16 w-full max-w-[1600px] items-center gap-3 px-4 sm:h-[76px] sm:px-6 lg:px-8">
            <button
              ref={menuButton}
              type="button"
              aria-label="Open menu"
              aria-controls={SIDEBAR_ID}
              aria-expanded={drawerOpen}
              onClick={() => {
                setDrawerOpen(true);
              }}
              className={cn(ROUND_BUTTON, 'lg:hidden')}
            >
              <Menu size={18} aria-hidden="true" />
            </button>

            <HeaderTitle items={items} />

            <div className="flex-1" />

            {/* Which of the two applications this is, in words. The open sidebar already says it. */}
            {collapsed && (
              <span className="rounded-full bg-accent-surface px-3 py-1 font-semibold text-accent-strong text-xs max-sm:hidden">
                Admin
              </span>
            )}

            <PersonMenu role={role} personName={personName} onSignOut={onSignOut} />
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1600px] flex-1 px-4 pt-2 pb-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
