import { Link, NavLink, useNavigate } from 'react-router';
import type { ReadinessView } from '@clinicai/api-client';
import { SelectField } from '../../components/ui/Input';
import { SourceFlag } from '../../components/ui/SourceFlag';
import { cn } from '../../components/ui/cn';
import { useAllows } from '../../lib/useCan';
import {
  missingIn,
  readableTabs,
  sectionPath,
  type ClinicSection,
  type ClinicTab,
  type SectionSlug,
} from './clinicSections';

/**
 * Moves around one clinic: a row of tabs, and under it the sections of the tab that is open.
 *
 * TWO SHORT ROWS IN PLACE OF ONE LONG LIST (2026-12-30). A column with every section of a clinic
 * was twenty-one links in a scrolling box, too much to read at a glance. Only what is still
 * missing is marked, because a tick on everything that is fine is one more thing to look at.
 *
 * Below `lg` both rows become one menu, where tabs would run off the screen.
 */

const countIn = (readiness: ReadinessView, sections: readonly ClinicSection[]): number =>
  sections.reduce((count, section) => count + missingIn(readiness, section).length, 0);

/** How many answers are still needed, or nothing. */
const Needed = ({ count }: { readonly count: number }) =>
  count === 0 ? null : (
    <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-warning-surface px-1.5 font-semibold text-warning text-xs">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{count} still needed</span>
    </span>
  );

const tabClasses = (open: boolean): string =>
  cn(
    '-mb-px flex h-12 items-center gap-2 whitespace-nowrap border-b-2 text-sm transition-colors',
    open
      ? 'border-accent font-semibold text-accent-strong'
      : 'border-transparent font-medium text-muted hover:text-default',
  );

/** The same bar as the clinic dashboard's settings. The hint goes when there are many. */
const SectionBar = ({
  tab,
  clinicId,
  readiness,
}: {
  readonly tab: ClinicTab;
  readonly clinicId: string;
  readonly readiness: ReadinessView;
}) => (
  <nav
    aria-label={tab.label}
    className="flex gap-1 rounded-card border border-border-chrome/70 bg-surface p-1.5 shadow-card max-lg:hidden"
  >
    {tab.sections.map((section) => (
      <NavLink
        key={section.slug}
        to={sectionPath(clinicId, section.slug)}
        className={({ isActive }) =>
          cn(
            'flex min-h-11 min-w-0 flex-auto items-center gap-3 rounded-xl px-3 py-2 transition-colors',
            isActive ? 'bg-surface-muted' : 'hover:bg-surface-muted',
          )
        }
      >
        {({ isActive }) => (
          <>
            <span
              aria-hidden="true"
              className={cn(
                'grid size-8 shrink-0 place-items-center rounded-[10px] transition-colors',
                isActive ? 'bg-ink text-inverse shadow-control' : 'bg-surface-muted text-muted',
                tab.sections.length > 4 && 'max-xl:hidden',
              )}
            >
              <section.Icon size={16} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span
                className={cn(
                  'truncate font-semibold text-sm',
                  isActive ? 'text-default' : 'text-muted',
                )}
              >
                {section.title}
              </span>
              {tab.sections.length <= 4 && (
                <span className="truncate text-muted text-xs max-xl:hidden">{section.hint}</span>
              )}
            </span>
            <Needed count={missingIn(readiness, section).length} />
          </>
        )}
      </NavLink>
    ))}
  </nav>
);

const PhoneMenu = ({
  tabs,
  clinicId,
  readiness,
  current,
}: {
  readonly tabs: readonly ClinicTab[];
  readonly clinicId: string;
  readonly readiness: ReadinessView;
  readonly current: SectionSlug | undefined;
}) => {
  const navigate = useNavigate();

  return (
    <div className="lg:hidden">
      <SelectField
        label="Section"
        value={current ?? ''}
        placeholder="Overview"
        options={tabs.flatMap((tab) =>
          tab.sections.map((section) => {
            const count = missingIn(readiness, section).length;
            const name =
              section.title === tab.label ? section.title : `${tab.label}: ${section.title}`;
            return {
              value: section.slug,
              label: count > 0 ? `${name} (${String(count)} needed)` : name,
            };
          }),
        )}
        onChange={(slug) => {
          void navigate(slug === '' ? sectionPath(clinicId) : `${sectionPath(clinicId)}/${slug}`);
        }}
      />
    </div>
  );
};

export const ClinicTabs = ({
  clinicId,
  readiness,
  current,
}: {
  readonly clinicId: string;
  readonly readiness: ReadinessView;
  readonly current: SectionSlug | undefined;
}) => {
  const tabs = readableTabs(useAllows());
  const open = tabs.find(({ sections }) => sections.some(({ slug }) => slug === current));

  return (
    <div className="relative flex flex-col gap-4">
      <PhoneMenu tabs={tabs} clinicId={clinicId} readiness={readiness} current={current} />

      <nav
        aria-label="Clinic"
        className="flex gap-7 border-border-chrome border-b max-lg:hidden xl:gap-9"
      >
        <NavLink to={sectionPath(clinicId)} end className={({ isActive }) => tabClasses(isActive)}>
          Overview
        </NavLink>
        {tabs.map((tab) => (
          <Link
            key={tab.label}
            // A tab opens on its first section, or the first one this person may read.
            to={sectionPath(clinicId, tab.sections[0]?.slug)}
            aria-current={tab === open ? 'true' : undefined}
            className={tabClasses(tab === open)}
          >
            {tab.label}
            <Needed count={countIn(readiness, tab.sections)} />
          </Link>
        ))}
      </nav>

      {open !== undefined && open.sections.length > 1 && (
        <SectionBar tab={open} clinicId={clinicId} readiness={readiness} />
      )}
      {open?.sameAs !== undefined && (
        // At the end of the row of tabs where there is room, so that it takes no line of its own.
        <p
          title="A change in either place shows in both."
          className="m-0 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-muted text-xs 2xl:absolute 2xl:top-0 2xl:right-0 2xl:h-12"
        >
          <SourceFlag source="records" />
          <span>
            Same as <strong className="font-semibold text-default">{open.sameAs}</strong> on the
            clinic&apos;s own dashboard
          </span>
        </p>
      )}
    </div>
  );
};
