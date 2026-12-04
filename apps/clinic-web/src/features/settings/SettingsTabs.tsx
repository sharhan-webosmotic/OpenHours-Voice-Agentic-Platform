import { useRef, type KeyboardEvent } from 'react';
import { Building2, CalendarClock, Clock, Stethoscope } from 'lucide-react';
import { Card } from '../../components/ui/Card';
import { cn } from '../../components/ui/cn';

export const SECTIONS = [
  { id: 'profile', label: 'Clinic profile', hint: 'Name, contact and address', Icon: Building2 },
  { id: 'hours', label: 'Opening hours', hint: 'When patients can book', Icon: Clock },
  {
    id: 'doctors',
    label: 'Doctor availability',
    hint: "Each doctor's working week",
    Icon: Stethoscope,
  },
  {
    id: 'booking',
    label: 'Booking preferences',
    hint: 'Notice, grid and limits',
    Icon: CalendarClock,
  },
] as const;

export type SectionId = (typeof SECTIONS)[number]['id'];

export const isSection = (value: string | null): value is SectionId =>
  SECTIONS.some((section) => section.id === value);

export const tabId = (id: SectionId) => `settings-tab-${id}`;
export const panelId = (id: SectionId) => `settings-panel-${id}`;

/** Where each arrow key moves focus, wrapping at both ends, per the WAI-ARIA tabs pattern. */
const targetIndex = (key: string, current: number): number | undefined => {
  const last = SECTIONS.length - 1;

  switch (key) {
    case 'ArrowRight':
      return current === last ? 0 : current + 1;
    case 'ArrowLeft':
      return current === 0 ? last : current - 1;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return undefined;
  }
};

/**
 * The settings sections as one horizontal bar above the panel, replacing the 16rem column
 * that left the form squeezed to one side (2026-12-04). Below `md` the bar scrolls sideways
 * rather than wrapping, so the four tabs keep one row and one height.
 */
export const SettingsTabs = ({
  current,
  onSelect,
}: {
  readonly current: SectionId;
  readonly onSelect: (id: SectionId) => void;
}) => {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = SECTIONS.findIndex((section) => section.id === current);
    const next = targetIndex(event.key, index);
    const target = next === undefined ? undefined : SECTIONS[next];

    if (next === undefined || target === undefined) {
      return;
    }

    event.preventDefault();
    onSelect(target.id);
    tabs.current[next]?.focus();
  };

  return (
    <Card padded={false} className="overflow-x-auto p-1.5">
      <div
        role="tablist"
        aria-label="Settings sections"
        onKeyDown={onKeyDown}
        className="flex min-w-max gap-1 md:grid md:min-w-0 md:grid-cols-4"
      >
        {SECTIONS.map(({ id, label, hint, Icon }, index) => {
          const selected = id === current;

          return (
            <button
              key={id}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              id={tabId(id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId(id)}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                onSelect(id);
              }}
              className={cn(
                'flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors',
                selected ? 'bg-surface-muted' : 'hover:bg-surface-muted',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-8 shrink-0 place-items-center rounded-[10px] transition-colors',
                  selected ? 'bg-ink text-inverse shadow-control' : 'bg-surface-muted text-muted',
                )}
              >
                <Icon size={16} />
              </span>
              <span className="flex min-w-0 flex-col">
                <span
                  className={cn('font-semibold text-sm', selected ? 'text-default' : 'text-muted')}
                >
                  {label}
                </span>
                <span className="truncate text-muted text-xs max-lg:hidden">{hint}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
};
