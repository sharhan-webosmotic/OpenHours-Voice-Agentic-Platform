import { useRef, type KeyboardEvent } from 'react';
import { Clock, Download, Smartphone } from 'lucide-react';
import { cn } from '../../components/ui/cn';

export const TABS = [
  { id: 'install', label: 'Install the app', Icon: Download },
  { id: 'phones', label: 'Clinic phones', Icon: Smartphone },
  { id: 'hours', label: 'AI agent', Icon: Clock },
] as const;

export type TabId = (typeof TABS)[number]['id'];

export const isTab = (value: string | null): value is TabId => TABS.some((tab) => tab.id === value);

export const tabId = (id: TabId) => `mobile-app-tab-${id}`;
export const panelId = (id: TabId) => `mobile-app-panel-${id}`;

/** Where each arrow key moves focus, wrapping at both ends, per the WAI-ARIA tabs pattern. */
const targetIndex = (key: string, current: number): number | undefined => {
  const last = TABS.length - 1;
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
 * The Mobile App page's tabs as a short pill switch, its width the tabs' own rather than
 * the page's, with the open tab filled in the accent so it cannot be missed. Keyed as the
 * settings tabs are: arrow keys move between tabs, Home and End jump.
 */
export const MobileAppTabs = ({
  current,
  onSelect,
  phoneCount,
}: {
  readonly current: TabId;
  readonly onSelect: (id: TabId) => void;
  /** Shown on the phones tab once known. */
  readonly phoneCount: number | undefined;
}) => {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((tab) => tab.id === current);
    const next = targetIndex(event.key, index);
    const target = next === undefined ? undefined : TABS[next];
    if (next === undefined || target === undefined) {
      return;
    }
    event.preventDefault();
    onSelect(target.id);
    tabs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Mobile app"
      onKeyDown={onKeyDown}
      className="inline-flex max-w-full gap-1 self-start overflow-x-auto rounded-full border border-border-chrome bg-surface p-1 shadow-card"
    >
      {TABS.map(({ id, label, Icon }, index) => {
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
              'flex h-10 shrink-0 items-center gap-2 rounded-full px-4 font-semibold text-sm transition-colors',
              selected
                ? 'bg-accent text-inverse shadow-accent'
                : 'text-muted hover:bg-surface-muted hover:text-default',
            )}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
            {id === 'phones' && phoneCount !== undefined && (
              <span
                className={cn(
                  'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[0.6875rem] tabular-nums',
                  selected ? 'bg-surface text-accent' : 'bg-accent-surface text-accent',
                )}
              >
                {phoneCount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
