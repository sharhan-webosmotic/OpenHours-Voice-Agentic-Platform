import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Bot, UserRound } from 'lucide-react';
import type { CallView } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Overlay } from '../../components/ui/Overlay';
import { ListSkeleton } from '../../components/ui/Skeleton';
import { Badge } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { errorMessage } from '../../lib/problem';
import { formatDate, formatTime } from '../../lib/clinicTime';
import { formatPhone } from '../../lib/phone';
import { useCallQuery } from './api';
import { CallRecording } from './CallRecording';
import type { PlaybackProgress } from '../../components/ui/AudioPlayer';
import { turnAt, turnTimeline } from './transcriptSync';
import { findSpeech, speechTimeline, type SpeechMap } from './speechSync';
import { decodeRecording } from '../../lib/recordingAudio';
import {
  callerLabel,
  saidOnTheCall,
  directionLabel,
  durationLabel,
  endedByLabel,
  statusBadge,
  statusLabel,
} from './status';

/**
 * One call, as a drawer from the right (2026-12-01), as the appointment is.
 *
 * Read top to bottom: a short overview (the summary, how the call ended and its facts on two
 * lines), then the transcript, with the recording player in a bar fixed to the foot, so it
 * stays in reach while the conversation is read along with it.
 *
 * ─── WHAT WENT, AND WHY ─────────────────────────────────────────────────────────
 *
 * The prototype's "Create follow-up" and "Mark as reviewed" were drawn disabled, marked
 * "Soon", because the platform has neither. The clinic asked for them gone: a control that can
 * never be pressed is noise on a screen read many times a day. The outcome row went too, as it
 * read "Not classified" on every call. "No appointment is linked" is no longer said: an absent
 * link says it.
 *
 * ─── HONESTY THAT STAYS ─────────────────────────────────────────────────────────
 *
 * The summary is Sarvam's model's, and says so. A missing summary, transcript or recording each
 * says which of its reasons may apply, because "no audio" and "not yet" are different things to
 * a receptionist.
 */

/** One fact in the overview: a small label over its value. */
const Fact = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-0.5">
    <dt className="font-semibold text-[0.6875rem] text-muted uppercase tracking-[0.5px]">
      {label}
    </dt>
    <dd className="m-0 font-semibold text-default text-xs tabular-nums">{children}</dd>
  </div>
);

/** A section heading inside the drawer, the same size everywhere in it. */
const SectionTitle = ({ children }: { readonly children: ReactNode }) => (
  <h3 className="m-0 font-semibold text-default text-sm">{children}</h3>
);

/**
 * One turn of the conversation as a chat bubble: the agent on the left on the muted surface
 * with its bot mark, the caller on the right on the accent wash. The speaker is also WRITTEN
 * above each bubble, because alignment and colour alone would not say who spoke.
 */
const Turn = ({
  role,
  text,
  active = false,
  onSelect,
  itemRef,
}: {
  readonly role: string;
  readonly text: string;
  /** The line the recording is on now, as far as it can be told (2026-12-23). */
  readonly active?: boolean;
  /** Plays the recording from about this line. Absent until the recording is open. */
  readonly onSelect?: (() => void) | undefined;
  readonly itemRef?: ((element: HTMLLIElement | null) => void) | undefined;
}) => {
  const caller = role === 'CALLER';
  const speaker = role === 'AGENT' ? 'Agent' : caller ? 'Caller' : 'Other';
  const bubble = cn(
    'px-3.5 py-2.5 text-left text-default text-sm leading-relaxed transition-shadow',
    caller
      ? 'rounded-2xl rounded-tr-md bg-accent-surface'
      : 'rounded-2xl rounded-tl-md bg-surface-muted',
    active && 'ring-2 ring-accent',
  );

  return (
    <li
      ref={itemRef}
      aria-current={active ? 'true' : undefined}
      className={cn('flex gap-2.5', caller ? 'flex-row-reverse' : 'flex-row')}
    >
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
        <span
          className={cn(
            'font-semibold text-[0.6875rem] uppercase tracking-[0.6px]',
            active ? 'text-accent' : 'text-subtle',
          )}
        >
          {speaker}
        </span>
        {onSelect === undefined ? (
          <span className={bubble}>{text}</span>
        ) : (
          <button
            type="button"
            title="Play from about here"
            onClick={onSelect}
            className={cn(bubble, 'cursor-pointer hover:ring-1 hover:ring-accent/40')}
          >
            {text}
          </button>
        )}
      </span>
    </li>
  );
};

/** How far ahead of the voice the transcript marks the next line. */
const LEAD_SECONDS = 0.3;

export const CallDetail = ({
  call,
  timeZone,
  onClose,
  playRecording = false,
}: {
  readonly call: CallView;
  readonly timeZone: string;
  readonly onClose: () => void;
  /** Opened from a row's play button, so the recording starts without a second press. */
  readonly playRecording?: boolean;
}) => {
  const detail = useCallQuery(call.id);

  /**
   * THE TRANSCRIPT FOLLOWS THE RECORDING (2026-12-23): the line being spoken is marked and
   * scrolled into view while it plays, and a line can be clicked to play from it. Sarvam sends no
   * times per line, so where each falls is estimated (`transcriptSync.ts`) and the screen says so.
   */
  const [progress, setProgress] = useState<PlaybackProgress>();
  const [seek, setSeek] = useState<{ readonly seconds: number; readonly seq: number }>();
  const lines = useRef(new Map<number, HTMLLIElement>());
  const turns = detail.data?.transcript ?? [];
  /**
   * THE RECORDING'S OWN SPEECH, measured once in the background when it first plays (2026-12-23),
   * so the transcript follows the voice and not a guess. Until it is ready, or if the storage
   * will not let the page read the file, the length-based estimate is used.
   */
  const [speech, setSpeech] = useState<SpeechMap>();
  const analysed = useRef(false);
  const measure = (url: string): void => {
    if (analysed.current) {
      return;
    }
    analysed.current = true;
    decodeRecording(url)
      .then((decoded) => {
        setSpeech(findSpeech(decoded.channels, decoded.sampleRate));
      })
      .catch(() => {
        // Kept quiet on purpose: the estimate is still there, and nothing is lost.
      });
  };

  const timeline = useMemo(() => {
    const measured = speech === undefined ? [] : speechTimeline(turns, speech);
    return measured.length > 0
      ? measured
      : turnTimeline(
          turns.map((turn) => turn.text),
          progress?.duration ?? Number.NaN,
        );
  }, [turns, speech, progress?.duration]);
  const measuredSync = speech !== undefined && speech.segments.length > 0;
  const following = timeline.length > 0;
  /**
   * A LINE IS MARKED A LITTLE BEFORE IT IS SPOKEN, as subtitles are, so the eye is on it when the
   * voice starts rather than catching up after.
   */
  const activeTurn =
    following && progress !== undefined && (progress.playing || progress.current > 0)
      ? turnAt(timeline, progress.current + LEAD_SECONDS)
      : undefined;
  const playing = progress?.playing === true;

  useEffect(() => {
    if (activeTurn === undefined || !playing) {
      return;
    }
    const line = lines.current.get(activeTurn);
    // jsdom has no scrolling; a real browser always does.
    if (line === undefined || typeof line.scrollIntoView !== 'function') {
      return;
    }
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    line.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  }, [activeTurn, playing]);

  const started = call.startedAt ?? call.createdAt;

  return (
    <Overlay
      placement="drawer"
      title={callerLabel(call)}
      /*
       * WHEN, IN THE HEADER TOO (2026-12-23, at the clinic's request): the header stays put while
       * the transcript scrolls, so the call's day and time are in view however far down you read.
       */
      subtitle={
        <span className="text-muted text-sm tabular-nums">
          {formatDate(started, timeZone)}, {formatTime(started, timeZone)}
        </span>
      }
      eyebrow="AI call details"
      onClose={onClose}
      footer={
        /*
         * THE PLAYER, FIXED TO THE FOOT: the transcript scrolls above it, so a receptionist can
         * listen and read along without scrolling back up to the controls.
         */
        <div className="flex w-full flex-col gap-2">
          <CallRecording
            callId={call.id}
            hasRecording={call.hasRecording}
            autoPlay={playRecording}
            onProgress={setProgress}
            seek={seek}
            onSource={measure}
          />
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {/*
         * ONLY for a call Sarvam's own records do not hold (D-006, checked after the call
         * arrived). Not for one that has not been checked yet, and never for a call that simply
         * has no recording: a clinic that does not record would see it on every call, and staff
         * would learn to ignore the one time it matters.
         */}
        {call.verification === 'NOT_FOUND' && (
          <Alert kind="warning">
            Sarvam has no record of this call, so it may not have come through the clinic's voice
            agent. Treat its transcript with caution, and confirm with the caller before acting on
            it.
          </Alert>
        )}

        <section
          aria-label="Overview"
          className="flex flex-col gap-3 rounded-2xl bg-accent-surface p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <SectionTitle>Overview</SectionTitle>
            <Badge kind={statusBadge(call.status)}>{statusLabel(call.status)}</Badge>
          </div>

          {call.needsAttention && (
            // "Needs attention." is the label: the kind's "Error" would call a flag a failure.
            <Alert kind="danger" label={null}>
              {/*
               * D-037: the agent flagged a call it could not handle. Its reason is its own words,
               * and says so, as the summary does.
               */}
              <strong className="font-semibold">Needs attention.</strong>{' '}
              {call.attentionReason ?? 'The AI receptionist flagged this call and gave no reason.'}
              {call.attentionReason !== null && (
                <span className="block text-xs">
                  Flagged by the AI receptionist after the call.
                </span>
              )}
            </Alert>
          )}

          {call.summary === null ? (
            <p className="m-0 text-muted text-xs leading-relaxed">
              {/*
               * Not a summary, and not an empty box pretending to be one: a call from before the
               * agent had the variable, or one it returned nothing for.
               */}
              No summary came back for this call. The transcript below is what was said, as the
              provider recorded it.
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              <p className="m-0 whitespace-pre-line text-default text-sm leading-relaxed">
                {call.summary}
              </p>
              {/*
               * SAID WHERE IT CAME FROM (2026-11-30): Sarvam's model wrote it after the call, so
               * it is a pointer to the transcript, never a clinical record.
               */}
              <p className="m-0 text-subtle text-xs">
                Written by the AI receptionist after the call. Check the transcript before acting on
                it.
              </p>
            </div>
          )}

          {saidOnTheCall(call) && (
            <p className="m-0 text-muted text-xs">
              Name said on the call: <strong className="font-semibold">{call.callerName}</strong>.
              It is not linked to a patient record.
            </p>
          )}

          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2.5 border-accent/15 border-t pt-3 sm:grid-cols-3">
            <Fact label="When">
              {formatDate(started, timeZone)}, {formatTime(started, timeZone)}
            </Fact>
            <Fact label="Duration">{durationLabel(call.durationSeconds)}</Fact>
            <Fact label="Direction">{directionLabel(call.direction)}</Fact>
            <Fact label="Ended by">{endedByLabel(call.endedBy)}</Fact>
            <Fact label="Number">
              {call.fromE164 === null ? 'Hidden' : formatPhone(call.fromE164)}
            </Fact>
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* What a support request needs: the provider's own id for the call. */}
            <code className="min-w-0 break-all font-mono text-[0.6875rem] text-subtle">
              Ref {call.externalCallId}
            </code>
            {call.appointmentId !== null && (
              <Link
                to={`/appointments?appointmentId=${call.appointmentId}`}
                className="inline-flex h-8 shrink-0 items-center rounded-full bg-accent px-3.5 font-semibold text-inverse text-xs shadow-accent hover:bg-accent-strong"
              >
                View related appointment
              </Link>
            )}
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <SectionTitle>Transcript</SectionTitle>
            {detail.data !== undefined && detail.data.transcript.length > 0 && (
              <span className="text-muted text-xs">
                {following
                  ? measuredSync
                    ? 'Follows the recording'
                    : 'Follows the recording approximately'
                  : `${String(detail.data.transcript.length)} turns`}
              </span>
            )}
          </div>

          {detail.isLoading && <ListSkeleton label="Loading the call" rows={5} />}

          {detail.isError && (
            <Alert kind="danger">
              {errorMessage(detail.error, 'The transcript could not be loaded.')}
            </Alert>
          )}

          {detail.data !== undefined && detail.data.transcript.length === 0 && (
            <p className="m-0 rounded-2xl bg-surface-muted p-4 text-muted text-xs">
              {/* Three different reasons, and the screen cannot tell them apart, so it says all
                  three rather than picking one. */}
              No transcript was stored for this call. It may not have been written by the provider
              yet, the call may have ended before anybody spoke, or your role may not be allowed to
              read it.
            </p>
          )}

          {detail.data !== undefined && detail.data.transcript.length > 0 && (
            <ol className="m-0 flex list-none flex-col gap-3 p-0">
              {detail.data.transcript.map((turn, index) => (
                <Turn
                  key={`${String(index)}-${turn.role}`}
                  role={turn.role}
                  text={turn.text}
                  active={index === activeTurn}
                  itemRef={(element) => {
                    if (element === null) {
                      lines.current.delete(index);
                    } else {
                      lines.current.set(index, element);
                    }
                  }}
                  onSelect={
                    following
                      ? () => {
                          setSeek((previous) => ({
                            seconds: timeline[index]?.start ?? 0,
                            seq: (previous?.seq ?? 0) + 1,
                          }));
                        }
                      : undefined
                  }
                />
              ))}
            </ol>
          )}
        </section>
      </div>
    </Overlay>
  );
};
