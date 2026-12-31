import { useState } from 'react';
import { Check, ChevronDown, LayoutDashboard, type LucideIcon } from 'lucide-react';
import { NavLink } from 'react-router';
import type { ReadinessView } from '@clinicai/api-client';
import { cn } from '../../components/ui/cn';
import { countIn, missingIn, sectionPath, type ClinicTab } from './clinicSections';
import { Needed } from './Needed';

const ROW = 'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm';

const MenuLink = ({
  to,
  title,
  Icon,
  needed,
  onOpen,
}: {
  readonly to: string;
  readonly title: string;
  readonly Icon: LucideIcon;
  readonly needed: number;
  readonly onOpen: () => void;
}) => (
  <NavLink
    to={to}
    end
    onClick={onOpen}
    className={({ isActive }) =>
      cn(
        ROW,
        isActive
          ? 'bg-accent-surface font-semibold text-accent-strong'
          : 'text-default hover:bg-surface-muted',
      )
    }
  >
    {({ isActive }) => (
      <>
        <Icon size={16} aria-hidden="true" className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <Needed count={needed} />
        {isActive && <Check size={14} aria-hidden="true" className="shrink-0" />}
      </>
    )}
  </NavLink>
);

/** What `ClinicMenu` opens: a tab with several sections opens to them, any other is a link. */
export const ClinicMenuPanel = ({
  id,
  tabs,
  clinicId,
  readiness,
  startOn,
  onClose,
}: {
  readonly id: string;
  readonly tabs: readonly ClinicTab[];
  readonly clinicId: string;
  readonly readiness: ReadinessView;
  /** The tab the page is in, which is open to begin with. */
  readonly startOn: string | undefined;
  readonly onClose: () => void;
}) => {
  const [expanded, setExpanded] = useState(startOn);

  return (
    <nav
      id={id}
      aria-label="Clinic sections"
      className="absolute inset-x-0 top-full z-30 mt-1 max-h-[70dvh] overflow-y-auto rounded-xl border border-border-chrome bg-surface p-1.5 shadow-popover"
    >
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        <li>
          <MenuLink
            to={sectionPath(clinicId)}
            title="Overview"
            Icon={LayoutDashboard}
            needed={0}
            onOpen={onClose}
          />
        </li>
        {tabs.map(({ label, sections }) => {
          const [first] = sections;
          const isExpanded = label === expanded;
          const count = countIn(readiness, sections);

          if (first !== undefined && sections.length === 1) {
            return (
              <li key={label}>
                <MenuLink
                  to={sectionPath(clinicId, first.slug)}
                  title={label}
                  Icon={first.Icon}
                  needed={count}
                  onOpen={onClose}
                />
              </li>
            );
          }
          const Icon = first?.Icon;

          return (
            <li key={label}>
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() => {
                  setExpanded(isExpanded ? undefined : label);
                }}
                className={cn(ROW, 'font-semibold text-default hover:bg-surface-muted')}
              >
                {Icon !== undefined && (
                  <Icon size={16} aria-hidden="true" className="shrink-0 text-muted" />
                )}
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {!isExpanded && <Needed count={count} />}
                <ChevronDown
                  size={16}
                  aria-hidden="true"
                  className={cn(
                    'shrink-0 text-muted transition-transform',
                    isExpanded && 'rotate-180',
                  )}
                />
              </button>
              {isExpanded && (
                <ul
                  aria-label={label}
                  className="mt-0.5 mb-1 ml-5 flex list-none flex-col gap-0.5 border-border-chrome border-l p-0 pl-2"
                >
                  {sections.map((entry) => (
                    <li key={entry.slug}>
                      <MenuLink
                        to={sectionPath(clinicId, entry.slug)}
                        title={entry.title}
                        Icon={entry.Icon}
                        needed={missingIn(readiness, entry).length}
                        onOpen={onClose}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
};
