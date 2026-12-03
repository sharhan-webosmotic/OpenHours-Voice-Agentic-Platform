import { useState } from 'react';
import type { PatientDetail } from '@clinicai/api-client';
import { Check, ChevronRight, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { formatTime } from '../../lib/clinicTime';
import { sourceLabel, statusBadge, statusLabel } from '../appointments/status';

/**
 * The patient timeline on the profile: every appointment on the record, newest first, on a
 * line. Its own file since 2026-12-03, when it outgrew the profile's other cards.
 */

type HistoryItem = PatientDetail['appointments'][number];

const MISSED = new Set(['CANCELLED', 'NO_SHOW']);

/** Months shown before the rest fold behind one button, so a regular's record stays short. */
const OPEN_MONTHS = 3;

/** The ring and centre of an open visit's marker, in its status's own colour. */
const OPEN_MARKER: Readonly<Record<string, { readonly ring: string; readonly dot: string }>> = {
  success: { ring: 'border-success', dot: 'bg-success' },
  warning: { ring: 'border-warning', dot: 'bg-warning' },
  info: { ring: 'border-accent', dot: 'bg-accent' },
  neutral: { ring: 'border-border-strong', dot: 'bg-border-strong' },
};

/**
 * Pills that sit ON the line (the months, today, the fold): centred from `md` up, over the
 * line's column below it. Shared so the three can never drift apart.
 */
const ON_LINE = 'relative z-10 ml-[84px] flex w-fit max-sm:ml-0 md:mx-auto';

/**
 * The marker on the line, coloured as the status (2026-11-30): a tick is a visit that
 * happened, a cross one that did not, a ring one still to come. Decoration since 2026-12-03:
 * the card beside it names the status in words, so a screen reader hears it once, not twice.
 */
const Marker = ({ item }: { readonly item: HistoryItem }) => {
  const label = statusLabel(item.status, item.source);
  const kind = statusBadge(item.status, item.source);

  if (item.status === 'COMPLETED') {
    return (
      <span
        aria-hidden="true"
        title={label}
        className="grid size-5 place-items-center rounded-full bg-ink text-inverse ring-4 ring-surface"
      >
        <Check size={11} strokeWidth={3} />
      </span>
    );
  }

  if (MISSED.has(item.status)) {
    return (
      <span
        aria-hidden="true"
        title={label}
        className="grid size-5 place-items-center rounded-full border border-danger/40 bg-danger-surface text-danger ring-4 ring-surface"
      >
        <X size={10} strokeWidth={2.75} />
      </span>
    );
  }

  const colour = OPEN_MARKER[kind] ?? OPEN_MARKER.neutral;

  return (
    <span
      aria-hidden="true"
      title={label}
      className={cn(
        'grid size-5 place-items-center rounded-full border-2 bg-surface ring-4 ring-surface',
        colour?.ring,
      )}
    >
      <span className={cn('size-1.5 rounded-full', colour?.dot)} />
    </span>
  );
};

const dayPart = (startAt: string, timeZone: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(new Date(startAt));

/** The day and time beside the line, in the clinic's own clock: "30 Nov", then "Mon · 11:15". */
const WhenColumn = ({
  startAt,
  timeZone,
  inline = false,
  rightOfLine = false,
}: {
  readonly startAt: string;
  readonly timeZone: string;
  /** On one line inside the visit's card, for a phone, where the column has no room. */
  readonly inline?: boolean;
  /** From `md` up, the column sits right of the line and reads from it, so it aligns left. */
  readonly rightOfLine?: boolean;
}) => {
  const part = (options: Intl.DateTimeFormatOptions): string => dayPart(startAt, timeZone, options);

  if (inline) {
    return (
      <span aria-hidden="true" className="text-muted text-xs tabular-nums sm:hidden">
        {`${part({ day: 'numeric', month: 'short' })} · ${part({ weekday: 'short' })} · ${formatTime(startAt, timeZone)}`}
      </span>
    );
  }

  return (
    <span
      className={cn(
        'flex flex-col items-end whitespace-nowrap text-right leading-tight max-sm:sr-only',
        rightOfLine && 'md:col-start-3 md:row-start-1 md:items-start md:text-left',
      )}
    >
      <span className="font-semibold text-default text-sm tabular-nums">
        {part({ day: 'numeric', month: 'short' })}
      </span>
      <span className="text-muted text-xs tabular-nums">
        {`${part({ weekday: 'short' })} · ${formatTime(startAt, timeZone)}`}
      </span>
    </span>
  );
};

/**
 * One visit on the line: its date on one side, its marker on the line, and a card for what it
 * was, who it was with and what became of it on the other.
 *
 * From `md` up the line runs down the middle and `cardOnLeft` swaps the two sides, by grid
 * placement only: the DOM keeps date, marker, card, so a screen reader hears every visit the
 * same way whichever side it is drawn on. Below `md` both sides sit right of a line on the left.
 *
 * The card is capped and pulled against the line (2026-12-03), so on a wide screen it reads as
 * one unit rather than two lines of text with a button far away, and a short stub joins it to
 * its marker. A badge carries the status in words.
 */
const TimelineEntry = ({
  item,
  timeZone,
  onOpen,
  cardOnLeft,
}: {
  readonly item: HistoryItem;
  readonly timeZone: string;
  readonly onOpen: (appointmentId: string) => void;
  readonly cardOnLeft: boolean;
}) => {
  const missed = MISSED.has(item.status);
  const kind = statusBadge(item.status, item.source);

  return (
    <li className="grid grid-cols-[72px_20px_minmax(0,1fr)] items-center gap-x-4 pb-3 last:pb-0 max-sm:grid-cols-[20px_minmax(0,1fr)] max-sm:gap-x-3 md:grid-cols-[minmax(0,1fr)_20px_minmax(0,1fr)]">
      <WhenColumn startAt={item.startAt} timeZone={timeZone} rightOfLine={cardOnLeft} />

      <span
        className={cn(
          'relative z-10 flex justify-center',
          cardOnLeft && 'md:col-start-2 md:row-start-1',
        )}
      >
        <Marker item={item} />
      </span>

      <div
        className={cn(
          // The stub: a short rule from the card's edge back to the marker, across the gap.
          // The pale accent tint is every card's own background (2026-12-03, at the clinic's
          // request), so hover only firms up the border.
          'relative w-full rounded-xl border border-border-chrome bg-accent-surface/30 px-4 py-2.5 transition-colors hover:border-accent/40 max-sm:px-3 md:max-w-xl',
          "before:-left-[17px] before:absolute before:top-1/2 before:h-px before:w-4 before:bg-border-chrome before:content-[''] max-sm:before:-left-[13px] max-sm:before:w-3",
          cardOnLeft
            ? 'md:col-start-1 md:row-start-1 md:justify-self-end md:before:-right-[17px] md:before:left-auto'
            : 'md:justify-self-start',
        )}
      >
        {/* Mirrored on a card left of the line, from md up, so its details sit against the
            line and its action at the outer edge. The DOM order, and so what a screen reader
            hears, is the same on both sides. */}
        <div
          className={cn(
            'flex flex-wrap items-center gap-x-3 gap-y-1.5',
            cardOnLeft && 'md:flex-row-reverse',
          )}
        >
          <span
            className={cn(
              'flex min-w-0 flex-1 basis-40 flex-col gap-0.5',
              cardOnLeft && 'md:items-end md:text-right',
            )}
          >
            <WhenColumn startAt={item.startAt} timeZone={timeZone} inline />
            <span className="flex min-w-0 max-w-full items-center gap-2">
              <strong
                className={cn(
                  'truncate font-semibold text-sm',
                  missed ? 'text-muted line-through decoration-border' : 'text-default',
                )}
              >
                {item.serviceName ?? 'Appointment'}
              </strong>
              <Badge kind={kind}>{statusLabel(item.status, item.source)}</Badge>
            </span>
            <span className="max-w-full truncate text-muted text-xs">
              {`${item.doctorName} · ${sourceLabel(item.source)}`}
            </span>
          </span>

          {/* A quiet text action, so six of them do not outweigh the visits' names. Its name
              is unchanged, and it is 40px tall below md, as every touch target there is. */}
          <button
            type="button"
            onClick={() => {
              onOpen(item.id);
            }}
            className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full px-2.5 font-semibold text-accent text-xs transition-colors hover:bg-accent-surface max-md:h-10"
          >
            View appointment
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  );
};

/** A month on the line, with how many appointments it holds. */
const MonthPill = ({ month, count }: { readonly month: string; readonly count: number }) => (
  <h4
    className={cn(
      ON_LINE,
      'm-0 mb-3 items-baseline gap-1.5 rounded-full border border-border-chrome bg-surface px-3 py-1 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]',
    )}
  >
    {month}
    <span className="font-medium normal-case tracking-normal">
      {`· ${String(count)} ${count === 1 ? 'appointment' : 'appointments'}`}
    </span>
  </h4>
);

/**
 * Where now falls on the line: what is above it is still to come, what is below has
 * happened. A separator rather than an item, so the list still counts only appointments.
 */
const TodayMarker = ({
  now,
  timeZone,
  asItem,
}: {
  readonly now: number;
  readonly timeZone: string;
  /** Inside a month's list it must be an `li`; between months a plain element. */
  readonly asItem: boolean;
}) => {
  const label = `Today · ${dayPart(new Date(now).toISOString(), timeZone, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })}`;
  const pill = (
    <span className="rounded-full bg-accent px-3 py-1 font-semibold text-inverse text-xs shadow-accent">
      {label}
    </span>
  );

  return asItem ? (
    <li role="separator" aria-label={label} className={cn(ON_LINE, 'mb-3')}>
      {pill}
    </li>
  ) : (
    <div role="separator" aria-label={label} className={cn(ON_LINE, 'mb-3')}>
      {pill}
    </div>
  );
};

/** The visits grouped by month in the clinic's calendar, keeping their newest-first order. */
const byMonth = (
  items: readonly HistoryItem[],
  timeZone: string,
): readonly { readonly month: string; readonly items: readonly HistoryItem[] }[] => {
  const groups: { month: string; items: HistoryItem[] }[] = [];
  const monthOf = (startAt: string): string =>
    new Intl.DateTimeFormat('en-GB', { timeZone, month: 'long', year: 'numeric' }).format(
      new Date(startAt),
    );

  for (const item of items) {
    const month = monthOf(item.startAt);
    const last = groups.at(-1);
    if (last?.month === month) {
      last.items.push(item);
    } else {
      groups.push({ month, items: [item] });
    }
  }

  return groups;
};

/**
 * Every appointment on the record, newest first, as a timeline (2026-11-30): a line with a
 * marker per visit (filled for a visit that happened, a ring for one still to come, a cross
 * for one that did not), its day and time on one side of the line and a card for the visit on
 * the other. The months are labelled on the line, so a long history reads in chapters.
 *
 * From `md` up the line runs down the centre and the visits alternate sides, the newest on the
 * right (2026-12-03). The alternation counts across months, so a month of one visit does not
 * put two cards on the same side in a row. Below `md` two sides do not fit, so the line stays
 * on the left.
 *
 * Also since 2026-12-03: a "Today" pill where now falls, a count on each month, and the
 * months after the first three folded behind one button. The fold never hides today.
 */
export const PatientTimeline = ({
  patient,
  timeZone,
  now,
  onOpen,
}: {
  readonly patient: PatientDetail;
  readonly timeZone: string;
  readonly now: number;
  readonly onOpen: (appointmentId: string) => void;
}) => {
  const [showAll, setShowAll] = useState(false);
  const position = new Map(patient.appointments.map((item, index) => [item.id, index]));
  const groups = byMonth(patient.appointments, timeZone);

  // Newest first, so the first appointment already begun is where now falls.
  const firstPast = patient.appointments.find((item) => Date.parse(item.startAt) < now);
  const todayGroup =
    firstPast === undefined
      ? groups.length - 1
      : groups.findIndex((group) => group.items.includes(firstPast));
  const openCount = Math.max(OPEN_MONTHS, todayGroup + 1);
  const shown = showAll ? groups : groups.slice(0, openCount);
  const folded = groups.slice(openCount).reduce((sum, group) => sum + group.items.length, 0);

  return (
    <Card>
      <CardHeader
        title="Patient timeline"
        description="Every appointment on this record, newest first."
      />

      {patient.appointments.length === 0 ? (
        <p className="m-0 py-8 text-center text-muted text-sm">No appointments yet.</p>
      ) : (
        <div className="relative pt-1">
          {/* The line itself, behind the markers, centred on their column. */}
          <span
            aria-hidden="true"
            className="absolute top-3 bottom-3 left-[97px] w-0.5 max-sm:left-[9px] rounded-full bg-border-chrome md:left-1/2 md:-translate-x-1/2"
          />
          {shown.map((group) => {
            // Before the month when it opens with the past, so the pill reads under today.
            const todayBeforeMonth = firstPast !== undefined && group.items[0] === firstPast;
            return (
              <section key={group.month} aria-label={group.month} className="relative">
                {todayBeforeMonth && <TodayMarker now={now} timeZone={timeZone} asItem={false} />}
                <MonthPill month={group.month} count={group.items.length} />
                <ol className="m-0 mb-4 list-none p-0">
                  {group.items.map((item) => (
                    <TimelineRow
                      key={item.id}
                      item={item}
                      todayBefore={item === firstPast && !todayBeforeMonth}
                      now={now}
                      timeZone={timeZone}
                      onOpen={onOpen}
                      cardOnLeft={(position.get(item.id) ?? 0) % 2 === 1}
                    />
                  ))}
                </ol>
              </section>
            );
          })}
          {/* Nothing has happened yet: today sits under the last booking. */}
          {firstPast === undefined && <TodayMarker now={now} timeZone={timeZone} asItem={false} />}
          {folded > 0 && (
            <div className={cn(ON_LINE, 'pb-1')}>
              <Button
                kind="secondary"
                size="sm"
                aria-expanded={showAll}
                onClick={() => {
                  setShowAll((open) => !open);
                }}
              >
                {showAll
                  ? 'Show fewer'
                  : `Show ${String(folded)} earlier ${folded === 1 ? 'appointment' : 'appointments'}`}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};

/** A visit, with today's pill above it when it is the first that has already begun. */
const TimelineRow = ({
  todayBefore,
  now,
  ...entry
}: {
  readonly item: HistoryItem;
  readonly todayBefore: boolean;
  readonly now: number;
  readonly timeZone: string;
  readonly onOpen: (appointmentId: string) => void;
  readonly cardOnLeft: boolean;
}) => (
  <>
    {todayBefore && <TodayMarker now={now} timeZone={entry.timeZone} asItem />}
    <TimelineEntry {...entry} />
  </>
);
