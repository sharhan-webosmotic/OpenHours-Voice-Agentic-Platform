import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReadinessView } from '@clinicai/api-client';
import { cn } from '../../components/ui/cn';
import { type ClinicTab, type SectionSlug } from './clinicSections';
import { ClinicMenuPanel } from './ClinicMenuPanel';

/**
 * Moves around one clinic where the tabs do not fit, in two levels: the tabs, and under the one
 * that is opened, its sections.
 *
 * TWO LEVELS, NOT ONE LIST (2026-12-31). One flat list wrote "AI agent:" in front of five lines in
 * a row, so nothing showed what belongs together. One tab is open at a time, starting with the one
 * the page is in, so the whole menu is read without scrolling.
 *
 * LINKS IN A PANEL, NOT A LISTBOX: a listbox cannot hold rows that open, and a link can also be
 * opened in a new window.
 */

export const ClinicMenu = ({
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
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const tab = tabs.find(({ sections }) => sections.some(({ slug }) => slug === current));
  const section = tab?.sections.find(({ slug }) => slug === current);

  const close = (): void => {
    setOpen(false);
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && box.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  return (
    <div
      ref={box}
      className="relative lg:hidden"
      onBlur={({ relatedTarget }) => {
        // Moving on with Tab closes it. A tap on something that takes no focus names no target.
        if (relatedTarget !== null && box.current?.contains(relatedTarget) !== true) {
          close();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setOpen(!open);
        }}
        className={cn(
          'flex min-h-11 w-full items-center gap-2 rounded-xl border border-border-strong bg-surface px-3.5 text-left text-sm',
          open && 'border-accent ring-2 ring-accent/20',
        )}
      >
        <span className="sr-only">Section: </span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {tab !== undefined && section?.title !== tab.label && (
            <>
              <span className="shrink-0 text-muted">{tab.label}</span>
              <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-subtle" />
            </>
          )}
          <span className="truncate font-semibold text-default">
            {section?.title ?? 'Overview'}
          </span>
        </span>
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')}
        />
      </button>

      {open && (
        <ClinicMenuPanel
          id={id}
          tabs={tabs}
          clinicId={clinicId}
          readiness={readiness}
          startOn={tab?.label}
          onClose={close}
        />
      )}
    </div>
  );
};
