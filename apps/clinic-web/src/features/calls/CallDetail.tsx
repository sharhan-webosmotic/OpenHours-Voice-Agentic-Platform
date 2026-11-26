import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Bot, Play, UserRound } from 'lucide-react';
import type { CallView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { AudioPlayer } from '../../components/ui/AudioPlayer';
import { Button } from '../../components/ui/Button';
import { Overlay } from '../../components/ui/Overlay';
import { Spinner } from '../../components/ui/Spinner';
import { MetricRow } from '../../components/ui/Stat';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { useCan } from '../../lib/useCan';
import { errorMessage } from '../../lib/problem';
import { formatDate, formatTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { useCallQuery, useCallRecordingUrlMutation } from './api';
import {
  callerLabel,
  directionLabel,
  durationLabel,
  outcomeBadge,
  outcomeLabel,
  statusBadge,
  statusLabel,
} from './status';

/**
 * One call, from `docs/prototype/laptop-15-call-detail.png`, as a wide modal since the
 * 2026-11-25 redesign (it was a drawer).
 *
 * The capture's pieces are kept: the eyebrow, the caller as the title, a highlighted summary
 * card, labelled detail rows and the actions at full width. They now sit in a left column
 * beside the recording and the transcript.
 *
 * ─── WHAT THE CAPTURE PROMISES THAT THE PLATFORM CANNOT KEEP ────────────────────
 *
 * The prototype's own banner says it: "AI call records and summaries are fictional." Four of
 * the things in that panel are fiction, and each is handled by saying so rather than by
 * leaving a hole or by inventing a value:
 *
 * 1. **The conversation summary.** Nothing generates one. The card keeps its place and says
 *    there is no summary, because a summary of a clinical conversation invented by this
 *    screen would be read as the clinic's own record of the call.
 * 2. **Call type** ("New patient", "Reschedule"). No such field, and deriving one from a
 *    transcript is an inference the clinic would act on. Direction is shown instead.
 * 3. **Required action and "Mark as reviewed".** There is no review state on a call. The
 *    control is rendered as the capture draws it and visibly disabled, which is the same
 *    arrangement as the header's search box: a missing control is a visible difference from
 *    the prototype, a working-looking one is a lie, and disabled is neither.
 * 4. **"Create follow-up".** Follow-ups were left out of this feature entirely, so the same
 *    treatment.
 *
 * ─── WHAT IT ADDS THAT THE CAPTURE DOES NOT HAVE ────────────────────────────────
 *
 * The transcript and the recording, agreed as an addition, built in the same idiom.
 * Both have real states rather than a spinner that never ends: a transcript may be empty
 * because the provider had not written it when the call was ingested, and a recording may be
 * absent because consent was declined or because the copy has not run yet. The screen says
 * which, because "no audio" and "not yet" are different things to a receptionist.
 */

/** A control the prototype draws and the platform cannot yet honour. See the note above. */
const NotYet = ({ label, children }: { readonly label: string; readonly children: string }) => (
  <button
    type="button"
    disabled
    aria-disabled="true"
    title={children}
    className="flex h-10 w-full cursor-not-allowed items-center justify-center gap-2 rounded-full bg-surface-muted px-4 font-semibold text-muted text-sm"
  >
    {label}
    <span className="rounded-full bg-surface px-2 py-0.5 font-semibold text-[0.625rem] text-subtle uppercase">
      Soon
    </span>
  </button>
);

/** A section heading inside the modal, the same size everywhere in it. */
const SectionTitle = ({ children }: { readonly children: ReactNode }) => (
  <h3 className="m-0 font-semibold text-default text-sm">{children}</h3>
);

/**
 * One turn of the conversation as a chat bubble: the agent on the left on the muted surface
 * with its bot mark, the caller on the right on the accent wash. The speaker is also WRITTEN
 * above each bubble, because alignment and colour alone would not say who spoke.
 */
const Turn = ({ role, text }: { readonly role: string; readonly text: string }) => {
  const caller = role === 'CALLER';
  const speaker = role === 'AGENT' ? 'Agent' : caller ? 'Caller' : 'Other';

  return (
    <li className={cn('flex gap-2.5', caller ? 'flex-row-reverse' : 'flex-row')}>
      <span
        aria-hidden="true"
        className={cn(
          'mt-5 grid size-7 shrink-0 place-items-center rounded-full',
          caller ? 'bg-accent-contrast text-accent' : 'bg-ink text-inverse',
        )}
      >
        {caller ? <UserRound size={14} /> : <Bot size={14} />}
      </span>
      <span className={cn('flex max-w-[82%] flex-col gap-1', caller ? 'items-end' : 'items-start')}>
        <span className="font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
          {speaker}
        </span>
        <span
          className={cn(
            'px-3.5 py-2.5 text-default text-sm leading-relaxed',
            caller
              ? 'rounded-2xl rounded-tr-md bg-accent-surface'
              : 'rounded-2xl rounded-tl-md bg-surface-muted',
          )}
        >
          {text}
        </span>
      </span>
    </li>
  );
};

export const CallDetail = ({
  call,
  timeZone,
  onClose,
}: {
  readonly call: CallView;
  readonly timeZone: string;
  readonly onClose: () => void;
}) => {
  const detail = useCallQuery(call.id);
  const canHearRecording = useCan('recordings', 'read');
  const [mintUrl, minting] = useCallRecordingUrlMutation();
  const [audioUrl, setAudioUrl] = useState<string | undefined>(undefined);
  const [audioError, setAudioError] = useState<string | undefined>(undefined);

  const started = call.startedAt ?? call.createdAt;

  return (
    <Overlay
      size="wide"
      scroll="columns"
      title={callerLabel(call)}
      eyebrow="AI call details"
      onClose={onClose}
    >
      {/*
       * ONLY for a call Sarvam's own records do not hold (D-006, checked after the call
       * arrived). Not for one that has not been checked yet, and never for a call that simply
       * has no recording: a clinic that does not record would see it on every call, and staff
       * would learn to ignore the one time it matters.
       */}
      {call.verification === 'NOT_FOUND' && (
        <div className="mb-5">
          <Alert kind="warning">
            Sarvam has no record of this call, so it may not have come through the clinic's voice
            agent. Treat its transcript with caution, and confirm with the caller before acting on
            it.
          </Alert>
        </div>
      )}

      {/*
       * TWO COLUMNS (the 2026-11-25 redesign, when the drawer became a modal): what the call
       * was on the left, what was said on the right, so the conversation is read at a
       * comfortable width instead of squeezed under a list of facts.
       */}
      {/* The facts stay put and only the recording and transcript side scrolls (md up). */}
      <div className="grid grid-cols-1 gap-6 md:h-full md:min-h-0 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex min-w-0 flex-col gap-5 md:overflow-y-auto md:py-6">
          <div className="flex flex-col gap-2 rounded-2xl bg-accent-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <strong className="font-semibold text-default text-sm">Conversation summary</strong>
              <Badge kind={statusBadge(call.status)}>{statusLabel(call.status)}</Badge>
            </div>
            <p className="m-0 text-muted text-xs leading-relaxed">
              {/*
               * Not a summary, and not an empty box pretending to be one. The prototype's own
               * banner admits its summaries are fictional; this says what exists instead.
               */}
              No summary is generated for a call. The transcript below is what was said, as the
              provider recorded it.
            </p>
          </div>

          <div className="flex flex-col">
            <MetricRow
              label="Timestamp"
              value={`${formatDate(started, timeZone)}, ${formatTime(started, timeZone)}`}
            />
            <MetricRow label="Duration" value={durationLabel(call.durationSeconds)} />
            <MetricRow label="Direction" value={directionLabel(call.direction)} />
            <MetricRow
              label="Outcome"
              value={<Badge kind={outcomeBadge(call.outcome)}>{outcomeLabel(call.outcome)}</Badge>}
            />
            <MetricRow
              label="Caller number"
              value={call.fromE164 === null ? 'Hidden' : formatPhone(call.fromE164)}
            />
            {/*
             * Stacked rather than a row: the provider's interaction id is long and has no
             * spaces, so beside its label it ran into it. It is what a support request needs.
             */}
            <div className="flex flex-col gap-1 py-3">
              <span className="text-muted text-sm">Reference</span>
              <code className="break-all rounded-lg bg-surface-muted px-2.5 py-1.5 font-mono text-[0.6875rem] text-muted">
                {call.externalCallId}
              </code>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {call.appointmentId === null ? (
              <p className="m-0 text-muted text-xs">No appointment is linked to this call.</p>
            ) : (
              <Link
                to={`/appointments?appointmentId=${call.appointmentId}`}
                className="flex h-10 items-center justify-center rounded-full bg-accent px-4 font-semibold text-inverse text-sm shadow-accent hover:bg-accent-strong"
              >
                View related appointment
              </Link>
            )}

            <NotYet label="Create follow-up">Follow-ups are not part of this release.</NotYet>
            <NotYet label="Mark as reviewed">
              A call has no review state in the platform yet.
            </NotYet>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-5 md:-mr-4 md:overflow-y-auto md:py-6 md:pr-4">
          <section className="flex flex-col gap-2.5 rounded-2xl border border-border-chrome p-4">
            <SectionTitle>Recording</SectionTitle>

            {!canHearRecording && (
              <p className="m-0 text-muted text-xs">
                {/* The matrix, in words. A doctor and a platform role are denied outright, and
                    staff only while the clinic has switched it on. */}
                Your role cannot play call recordings at this clinic.
              </p>
            )}

            {canHearRecording && !call.hasRecording && (
              <p className="m-0 text-muted text-xs">
                There is no recording for this call yet. It may not have been recorded, or the copy
                from the provider may still be running.
              </p>
            )}

            {canHearRecording && call.hasRecording && audioUrl === undefined && (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  kind="ink"
                  size="sm"
                  disabled={minting.isLoading}
                  onClick={() => {
                    setAudioError(undefined);
                    mintUrl(call.id)
                      .unwrap()
                      .then((result) => {
                        setAudioUrl(result.url);
                      })
                      .catch((caught: unknown) => {
                        setAudioError(errorMessage(caught, 'The recording could not be opened.'));
                      });
                  }}
                >
                  <Play size={13} aria-hidden="true" />
                  {minting.isLoading ? 'Opening…' : 'Play recording'}
                </Button>
                <p className="m-0 min-w-0 flex-1 text-subtle text-xs">
                  {/* Said out loud, because it is true and because it explains the button: the
                      URL is short-lived and every play is recorded against your name. */}
                  Opening a recording is logged against your account, and the link expires shortly
                  after it is opened.
                </p>
              </div>
            )}

            {audioUrl !== undefined && (
              // Starts on the click that asked for it: "Play recording" is the request to hear it.
              <AudioPlayer
                src={audioUrl}
                label="call recording"
                autoPlay
                onError={() => {
                  setAudioError(
                    'The recording could not be played. Close this call and try again.',
                  );
                }}
              />
            )}

            {audioError !== undefined && <Alert kind="danger">{audioError}</Alert>}
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <SectionTitle>Transcript</SectionTitle>
              {detail.data !== undefined && detail.data.transcript.length > 0 && (
                <span className="text-muted text-xs">{detail.data.transcript.length} turns</span>
              )}
            </div>

            {detail.isLoading && <Spinner />}

            {detail.isError && (
              <Alert kind="danger">
                {errorMessage(detail.error, 'The transcript could not be loaded.')}
              </Alert>
            )}

            {detail.data !== undefined && detail.data.transcript.length === 0 && (
              <p className="m-0 rounded-2xl bg-surface-muted p-4 text-muted text-xs">
                {/* Three different reasons, and the screen cannot tell them apart, so it says
                    all three rather than picking one. */}
                No transcript was stored for this call. It may not have been written by the provider
                yet, the call may have ended before anybody spoke, or your role may not be allowed
                to read it.
              </p>
            )}

            {detail.data !== undefined && detail.data.transcript.length > 0 && (
              <ol className="m-0 flex list-none flex-col gap-3 p-0">
                {detail.data.transcript.map((turn, index) => (
                  <Turn key={`${String(index)}-${turn.role}`} role={turn.role} text={turn.text} />
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    </Overlay>
  );
};
