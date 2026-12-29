import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Play,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import type { CallView, SarvamMappingView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Avatar } from '../../components/ui/Avatar';
import { cn } from '../../components/ui/cn';
import { EmptyState } from '../../components/ui/EmptyState';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { Badge, Cell, Row, Table } from '../../components/ui/Table';
import { DateInput, Pager, SearchInput } from '../../components/ui/Toolbar';
import { errorMessage } from '../../lib/problem';
import { isClinicDay } from '@clinicai/shared';
import { clinicToday, formatDate, formatTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { useCan } from '../../lib/useCan';
import { useNow } from '../../lib/useNow';
import { shownAgent, type ShownAgent } from '../../lib/voiceAgentState';
import { useClinic } from '../clinic/api';
import { useCallQuery, useCallsQuery } from './api';
import { CallDetail } from './CallDetail';
import { PillSelect } from '../../components/ui/PillSelect';
import {
  callerLabel,
  saidOnTheCall,
  directionLabel,
  durationLabel,
  endedByLabel,
  outcomeBadge,
  outcomeLabel,
  statusBadge,
  statusLabel,
} from './status';
import { useLive } from '../../lib/live';

/**
 * Call History, from `docs/prototype/laptop-14-calls-list.png`.
 *
 * The capture's layout is kept: a filter bar above a table of time, caller, type, outcome,
 * duration and an action, newest first.
 *
 * ─── THE FILTERS ARE THE CAPTURE'S, MAPPED ONTO FIELDS THAT EXIST ───────────────
 *
 *   capture            here                  why
 *   "Search caller"    caller's number       there is nothing else to match: a call carries
 *                                            a number, and a name only when the number
 *                                            resolved to exactly one patient
 *   date picker        a From and To range   (2026-12-23) either end may be left open, so
 *                      of clinic days        "from the 15th" alone is every call since
 *   "All call types"   direction             the platform has incoming and outgoing, not
 *                                            "New patient" and "Reschedule"
 *   "All outcomes"     what the OUTCOME      Needs attention (flagged by the agent, or ended
 *                      column shows          unanswered), Answered and Missed (2026-12-11).
 *                                            `calls.outcome` exists and nothing writes it
 *                                            yet, so filtering by it would only ever match
 *                                            "Not classified". Ringing and In progress pass
 *                                            in a minute, so they are not offered either
 *
 * ─── THE PROTOTYPE'S BANNER IS GONE, AND ITS REVIEW COLUMN WITH IT ──────────────
 *
 * The capture carries "AI call records and summaries are fictional", which was true of it and
 * is not true here: these rows are real calls. Its REVIEW column ("Needs review", "Reviewed")
 * has no field behind it, and a column that said the same thing on every row would be
 * decoration. A call has no review state yet, so nothing on this screen offers one.
 */

const DIRECTION_OPTIONS = [
  { value: '', label: 'All call types' },
  { value: 'INBOUND', label: 'Incoming' },
  { value: 'OUTBOUND', label: 'Outgoing' },
];

/**
 * One filter for what came of a call (2026-12-11). "Needs attention" is the same set the
 * overview's card counts (D-037, amended): the calls the agent flagged and the ones nobody
 * answered.
 */
const OUTCOME_OPTIONS = [
  { value: '', label: 'All outcomes' },
  { value: 'NEEDS_ATTENTION', label: 'Needs attention' },
  { value: 'ANSWERED', label: 'Answered' },
  { value: 'MISSED', label: 'Missed' },
];

type OutcomeFilter = '' | 'NEEDS_ATTENTION' | 'ANSWERED' | 'MISSED';

const isOutcomeFilter = (value: string): value is OutcomeFilter =>
  OUTCOME_OPTIONS.some((option) => option.value === value);

/** How a call ended when nobody answered it, all of which read as "Missed" in the filter. */
const UNANSWERED: readonly CallView['status'][] = ['MISSED', 'ABANDONED', 'FAILED'];

/** The filter a link opens, from `?attention=flagged` or `?status=` (the overview's cards). */
const outcomeFromLink = (attention: string, status: string): OutcomeFilter =>
  attention === 'flagged'
    ? 'NEEDS_ATTENTION'
    : status === 'COMPLETED'
      ? 'ANSWERED'
      : (UNANSWERED as readonly string[]).includes(status)
        ? 'MISSED'
        : '';

/** What the API is asked for each choice. */
const outcomeQuery = (outcome: OutcomeFilter) =>
  outcome === 'NEEDS_ATTENTION'
    ? { needsAttention: true }
    : outcome === 'ANSWERED'
      ? { status: ['COMPLETED' as const] }
      : outcome === 'MISSED'
        ? { status: [...UNANSWERED] }
        : {};

/** "20 calls", or "3 calls match" while a filter narrows the log. */
export const callCount = (total: number, filtered: boolean): string =>
  `${String(total)} ${total === 1 ? 'call' : 'calls'}${filtered ? (total === 1 ? ' matches' : ' match') : ''}`;

/**
 * THE AGENT IN ONE LINE (2026-12-01), under the log's heading: the number callers ring and
 * whether the agent is answering it. The dashboard of cards that used to sit above the log is
 * gone, at the clinic's request: the overview carries the counts. The state stays because an
 * agent that is not answering is the one thing reception must not miss here.
 */
const AgentLine = ({
  mapping,
  agent,
}: {
  readonly mapping: SarvamMappingView | null;
  readonly agent: ShownAgent;
}) => {
  return (
    <div className="flex flex-col gap-1">
      <p className="m-0 flex flex-wrap items-center gap-2 text-muted text-sm">
        <Phone size={14} aria-hidden="true" />
        <span>
          Agent number{' '}
          <strong className="font-semibold text-default tabular-nums">
            {mapping?.agentPhone == null ? 'not assigned' : formatPhone(mapping.agentPhone)}
          </strong>
        </span>
        <Badge kind={agent.kind}>{agent.label}</Badge>
      </p>
      {agent.state !== 'LIVE' && (
        <p className="m-0 font-semibold text-default text-xs">{agent.sentence}</p>
      )}
    </div>
  );
};

/**
 * A PATIENT'S CALL OR A NEW CALLER'S (2026-12-01), as a small tag beside the name rather than a
 * column. Squared and outlined, so it never reads as the rounded status pill. The server decides
 * it: the line was a patient's before the call began. Nothing for a platform role, which is not
 * told whether a number is a patient's.
 */
const CallerTag = ({ known }: { readonly known: boolean | null }) => {
  if (known === null) {
    return null;
  }

  const Icon = known ? UserCheck : UserPlus;

  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 font-semibold text-[0.6875rem]',
        known
          ? 'border-accent/25 bg-accent-surface/60 text-accent'
          : 'border-warning/30 bg-warning-surface text-warning',
      )}
    >
      <Icon size={11} strokeWidth={2.5} aria-hidden="true" />
      {/*
        "New" on screen, at the clinic's request (2026-12-03), to keep the tag short. The word
        "caller" stays for a screen reader, which would otherwise announce a bare "New".
      */}
      {known ? (
        'Patient'
      ) : (
        <>
          New<span className="sr-only"> caller</span>
        </>
      )}
    </span>
  );
};

export const CallsPage = () => {
  // Re-read, so new calls and the agent's Live or Offline line appear without a reload.
  const live = useLive();
  const { data: clinic, isLoading: clinicLoading } = useClinic(live);
  const now = useNow();
  const timeZone = clinic?.organisation.timezone ?? 'UTC';

  /**
   * The overview's cards open this page already filtered (2026-11-27): "Calls Answered" with
   * `?day=&direction=INBOUND&status=COMPLETED`, "Needs Attention" with `?attention=flagged`, on any date.
   * Read once as the filters' starting values, each checked, so a hand-edited link that names
   * no real value is ignored rather than sent.
   */
  const [params, setParams] = useSearchParams();
  const dayParam = params.get('day') ?? '';
  const directionParam = params.get('direction') ?? '';
  const statusParam = params.get('status') ?? '';
  const attentionParam = params.get('attention') ?? '';

  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  /**
   * A RANGE OF CLINIC DAYS (2026-12-23, at the clinic's request), either end open. A link's
   * `?day=` opens that one day, as both ends, so the overview's cards still land on it.
   */
  const linkedDay = isClinicDay(dayParam) ? dayParam : '';
  const [from, setFrom] = useState(linkedDay);
  const [to, setTo] = useState(linkedDay);
  const [direction, setDirection] = useState(
    DIRECTION_OPTIONS.some((option) => option.value === directionParam) ? directionParam : '',
  );
  const [outcome, setOutcome] = useState<OutcomeFilter>(() =>
    outcomeFromLink(attentionParam, statusParam),
  );
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined]);
  const [selected, setSelected] = useState<CallView | undefined>(undefined);
  const [playRecording, setPlayRecording] = useState(false);
  /** Cosmetic, as every UI check is: the API refuses a recording link to a role without it. */
  const canHearRecording = useCan('recordings', 'read');

  /** `?open=<id>` opens one call, which is how the top bar's search lands here. ID only. */
  const openParam = params.get('open') ?? '';
  const linked = useCallQuery(openParam, { skip: openParam === '' });
  const shown = selected ?? (openParam === '' ? undefined : linked.data?.call);

  const closeDetail = (): void => {
    setSelected(undefined);
    if (openParam !== '') {
      const next = new URLSearchParams(params);
      next.delete('open');
      setParams(next, { replace: true });
    }
  };

  /**
   * Debounced, and the search goes to the SERVER.
   *
   * Filtering the page that happens to be loaded would search twenty-five calls and tell a
   * receptionist their patient never rang.
   */
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search.trim());
      setCursors([undefined]);
    }, 300);

    return () => {
      clearTimeout(timer);
    };
  }, [search]);

  const { data, isLoading, isFetching, isError, error, refetch } = useCallsQuery(
    {
      ...(debounced === '' ? {} : { q: debounced }),
      // Clinic days, which the API resolves to the clinic's own midnights rather than UTC's.
      ...(from === '' ? {} : { from }),
      ...(to === '' ? {} : { to }),
      ...(direction === '' ? {} : { direction: direction as CallView['direction'] }),
      ...outcomeQuery(outcome),
      ...(cursors.at(-1) === undefined ? {} : { cursor: cursors.at(-1) }),
      limit: 25,
    },
    { skip: clinicLoading, ...live },
  );

  const dated = from !== '' || to !== '';
  const filtered = debounced !== '' || dated || direction !== '' || outcome !== '';

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="m-0 font-bold text-default text-lg tracking-[-0.3px]">Call log</h2>
            {/*
             * EVERY MATCHING CALL, from the server, not the 25 on this page. It follows the
             * filters, so it never claims a total the list below cannot show.
             */}
            {data !== undefined && (
              <span className="rounded-full bg-accent-surface px-2.5 py-0.5 font-semibold text-accent text-xs tabular-nums">
                {callCount(data.total, filtered)}
              </span>
            )}
          </div>
          {clinic !== undefined && (
            <AgentLine
              mapping={clinic.sarvamMapping}
              agent={shownAgent(
                clinic.voiceAgent,
                clinic.aiHours,
                now,
                clinic.organisation.timezone,
              )}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <SearchInput
            label="Search calls"
            placeholder="Search caller number"
            value={search}
            onChange={setSearch}
          />
          <DateInput
            label="From"
            hideLabel
            placeholder="From date"
            value={from}
            today={clinicToday(timeZone)}
            onChange={(value) => {
              setFrom(value);
              // A start after the chosen end leaves a range with nothing in it: the end goes.
              if (value !== '' && to !== '' && to < value) {
                setTo('');
              }
              setCursors([undefined]);
            }}
          />
          <DateInput
            label="To"
            hideLabel
            placeholder="To date"
            value={to}
            today={clinicToday(timeZone)}
            min={from === '' ? undefined : from}
            onChange={(value) => {
              setTo(value);
              setCursors([undefined]);
            }}
          />
          <PillSelect
            label="Call type"
            value={direction}
            onChange={(value) => {
              setDirection(value);
              setCursors([undefined]);
            }}
            options={DIRECTION_OPTIONS}
          />
          <PillSelect
            label="Outcome"
            value={outcome}
            onChange={(value) => {
              setOutcome(isOutcomeFilter(value) ? value : '');
              setCursors([undefined]);
            }}
            options={OUTCOME_OPTIONS}
          />
          {dated && (
            <Button
              kind="ghost"
              onClick={() => {
                setFrom('');
                setTo('');
                setCursors([undefined]);
              }}
            >
              Clear dates
            </Button>
          )}
        </div>
      </div>

      {(isLoading || clinicLoading) && <TableSkeleton label="Loading the calls" columns={7} />}

      {isError && (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">
            {errorMessage(error, 'The call history could not be loaded.')}
          </Alert>
          <Button
            kind="secondary"
            onClick={() => {
              void refetch();
            }}
          >
            Try again
          </Button>
        </div>
      )}

      {data !== undefined && data.items.length === 0 && (
        /**
         * TWO DIFFERENT EMPTY STATES, because they mean different things. A clinic with no
         * calls at all is waiting for its agent to take one; a filter that matched nothing is
         * a filter to clear. Telling the first reader to "try a different search" would be
         * nonsense, and telling the second that no calls exist would be false.
         */
        <EmptyState
          title={filtered ? 'Nothing matched those filters' : 'No calls yet'}
          body={
            filtered
              ? 'No call matches what you have selected. Clearing the dates or the filters will show the rest.'
              : 'Calls answered by the AI receptionist appear here, with their transcript and recording, as soon as the first one arrives.'
          }
          action={
            filtered ? (
              <Button
                kind="secondary"
                onClick={() => {
                  setSearch('');
                  setFrom('');
                  setTo('');
                  setDirection('');
                  setOutcome('');
                  setCursors([undefined]);
                }}
              >
                Clear the filters
              </Button>
            ) : undefined
          }
        />
      )}

      {data !== undefined && data.items.length > 0 && (
        <>
          <Table
            caption="Calls at this clinic, newest first"
            head={[
              'Time & date',
              'Caller',
              'Call type',
              'Outcome',
              'Duration',
              'Ended by',
              'Actions',
            ]}
            stacked
          >
            {data.items.map((call) => {
              const at = call.startedAt ?? call.createdAt;
              const missed = call.status !== 'COMPLETED';
              const DirectionIcon =
                call.status === 'MISSED'
                  ? PhoneMissed
                  : call.direction === 'INBOUND'
                    ? PhoneIncoming
                    : PhoneOutgoing;

              return (
                <Row key={call.id}>
                  <Cell className="max-md:order-3">
                    {/*
                     * Kept on two fixed lines, date then time. Left to wrap, the table squeezed
                     * this column first at tablet width and set it one word per line.
                     */}
                    <span className="flex flex-col gap-0.5 whitespace-nowrap">
                      <strong className="font-semibold text-default">
                        {formatDate(at, timeZone)}
                      </strong>
                      <small className="text-muted text-xs tabular-nums">
                        {formatTime(at, timeZone)}
                      </small>
                    </span>
                  </Cell>
                  <Cell className="max-md:order-1">
                    <span className="flex items-center gap-3">
                      {call.patient === null ? (
                        <span
                          aria-hidden="true"
                          className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-muted text-muted"
                        >
                          <Phone size={15} />
                        </span>
                      ) : (
                        <Avatar name={call.patient.fullName} />
                      )}
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-semibold text-default">
                            {callerLabel(call)}
                          </span>
                          <CallerTag known={call.knownCaller} />
                        </span>
                        {(call.patient !== null || saidOnTheCall(call)) &&
                          call.fromE164 !== null && (
                            <small className="text-muted text-xs tabular-nums">
                              {formatPhone(call.fromE164)}
                              {saidOnTheCall(call) && ' · name said on the call'}
                            </small>
                          )}
                      </span>
                    </span>
                  </Cell>
                  <Cell className="max-md:order-5">
                    <span
                      className={cn(
                        'inline-flex items-center gap-2',
                        call.status === 'MISSED' ? 'text-warning' : 'text-muted',
                      )}
                    >
                      <DirectionIcon size={15} aria-hidden="true" />
                      <span className="text-default">{directionLabel(call.direction)}</span>
                    </span>
                  </Cell>
                  <Cell className="max-md:order-2 max-md:justify-self-end">
                    {/*
                     * One badge, the thing to act on: how the call ended when it did not end
                     * normally, otherwise what came of it.
                     */}
                    {/*
                     * A call the AI receptionist could not handle comes first (D-037): it is the
                     * one reception has to act on.
                     */}
                    {call.needsAttention ? (
                      <Badge kind="danger">Needs attention</Badge>
                    ) : missed ? (
                      <Badge kind={statusBadge(call.status)}>{statusLabel(call.status)}</Badge>
                    ) : (
                      <Badge kind={outcomeBadge(call.outcome)}>{outcomeLabel(call.outcome)}</Badge>
                    )}
                  </Cell>
                  <Cell className="max-md:order-4 max-md:justify-self-end">
                    <span className="tabular-nums">{durationLabel(call.durationSeconds)}</span>
                  </Cell>
                  <Cell className="max-md:order-5">
                    <span className="whitespace-nowrap text-default">
                      {endedByLabel(call.endedBy)}
                    </span>
                  </Cell>
                  <Cell className="max-md:order-6 max-md:justify-self-end">
                    <span className="flex items-center gap-2">
                      {/*
                       * A fixed slot for the play button on every row (2026-12-01), so "Open
                       * details" lines up whether or not a call was recorded.
                       */}
                      <span className="flex w-8 shrink-0 justify-center">
                        {call.hasRecording && canHearRecording && (
                          <button
                            type="button"
                            aria-label={`Play the call from ${callerLabel(call)}`}
                            title="Play the call"
                            onClick={() => {
                              setPlayRecording(true);
                              setSelected(call);
                            }}
                            className="grid size-8 shrink-0 place-items-center rounded-full bg-[image:var(--ca-gradient-brand)] text-inverse shadow-accent transition-transform hover:scale-105"
                          >
                            <Play
                              size={13}
                              aria-hidden="true"
                              className="translate-x-px fill-current"
                            />
                          </button>
                        )}
                      </span>
                      <Button
                        kind="ghost"
                        size="sm"
                        onClick={() => {
                          setPlayRecording(false);
                          setSelected(call);
                        }}
                      >
                        Open details
                      </Button>
                    </span>
                  </Cell>
                </Row>
              );
            })}
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Pager
              page={cursors.length}
              hasNext={data.nextCursor !== null}
              busy={isFetching}
              onPrevious={() => {
                setCursors((previous) => previous.slice(0, -1));
              }}
              onNext={() => {
                setCursors((previous) => [...previous, data.nextCursor ?? undefined]);
              }}
            />
          </div>
        </>
      )}

      {openParam !== '' && linked.isError && (
        <Alert kind="danger">{errorMessage(linked.error, 'That call could not be opened.')}</Alert>
      )}

      {shown !== undefined && (
        <CallDetail
          call={shown}
          timeZone={timeZone}
          playRecording={playRecording}
          onClose={closeDetail}
        />
      )}
    </>
  );
};
