import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import {
  AudioPlayer,
  type AudioPlayerProps,
  type PlaybackProgress,
} from '../../components/ui/AudioPlayer';
import { Button } from '../../components/ui/Button';
import { useCan } from '../../lib/useCan';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { useCallRecordingUrlMutation } from './api';

/**
 * A call's recording: who may hear it, whether there is one, and the player.
 *
 * SHARED (2026-11-30) by the call sheet and the appointment sheet, which shows the recording of
 * the call an AI booking was made on. One place decides what each role is told and how the
 * short-lived link is opened, so the two cannot drift.
 *
 * The permission here is cosmetic, as every UI check is: the API refuses to mint a link for a
 * role without `recordings: read`, and logs every one it mints.
 */
export const CallRecording = ({
  callId,
  hasRecording,
  autoPlay = false,
  compact = false,
  onProgress,
  seek,
  onSource,
}: {
  readonly callId: string;
  readonly hasRecording: boolean;
  /** Open the link and start playing straight away, for a "play" the user already pressed. */
  readonly autoPlay?: boolean;
  /** One slim line inside another card, such as the appointment's own (2026-11-30). */
  readonly compact?: boolean;
  /** Where playback is, for a transcript that follows along (2026-12-23). */
  readonly onProgress?: AudioPlayerProps['onProgress'];
  /** A request to play from a moment, such as a transcript line that was clicked. */
  readonly seek?: AudioPlayerProps['seek'];
  /** The link now playing, for a transcript that measures the recording's speech (2026-12-23). */
  readonly onSource?: ((url: string) => void) | undefined;
}) => {
  const canHearRecording = useCan('recordings', 'read');
  const [mintUrl, minting] = useCallRecordingUrlMutation();
  const toast = useToast();
  const [audioUrl, setAudioUrl] = useState<string | undefined>(undefined);
  const [audioError, setAudioError] = useState<string | undefined>(undefined);

  /**
   * A LINK THAT STOPS WORKING IS REPLACED, NOT REPORTED (2026-12-23).
   *
   * The link lives five minutes (PRESIGNED_URL_TTL_SECONDS), and the browser fetches a recording
   * in pieces as it plays, pauses and skips. So a call listened to for longer than that, or
   * paused and resumed later, met an expired link and the error "could not be played". Now a
   * failure fetches one fresh link and carries on from the same second. Only a fresh link that
   * fails too is shown, with a way to try again. Each fresh link is minted, and so audited, like
   * the first.
   *
   * `retried` allows one refresh per failure: a recording that plays again clears it, so an hour
   * of listening refreshes as often as it needs to, while a file that never loads stops after one.
   */
  const retried = useRef(false);
  const position = useRef(0);
  const [seekTo, setSeekTo] = useState<AudioPlayerProps['seek']>(undefined);

  // A line clicked in the transcript, passed on with a sequence of this player's own.
  useEffect(() => {
    if (seek !== undefined) {
      setSeekTo((previous) => ({ seconds: seek.seconds, seq: (previous?.seq ?? 0) + 1 }));
    }
  }, [seek]);

  const progressed = (progress: PlaybackProgress): void => {
    if (progress.playing && progress.current > position.current) {
      retried.current = false;
    }
    position.current = progress.current;
    onProgress?.(progress);
  };

  const open = (): void => {
    setAudioError(undefined);
    retried.current = false;
    mintUrl(callId)
      .unwrap()
      .then((result) => {
        setAudioUrl(result.url);
        onSource?.(result.url);
      })
      .catch((caught: unknown) => {
        toast.error(errorMessage(caught, 'The recording could not be opened.'));
      });
  };

  const refresh = (): void => {
    if (retried.current) {
      setAudioError('The recording could not be loaded right now.');
      return;
    }
    retried.current = true;
    const resumeAt = position.current;
    mintUrl(callId)
      .unwrap()
      .then((result) => {
        setAudioUrl(result.url);
        setSeekTo((previous) => ({ seconds: resumeAt, seq: (previous?.seq ?? 0) + 1 }));
      })
      .catch(() => {
        setAudioError('The recording could not be loaded right now.');
      });
  };

  /**
   * Opened at most once for an `autoPlay`, which is a play the user already pressed. The ref,
   * not the effect's dependencies, is what keeps it to once: React's development double-run of
   * an effect would otherwise mint, and log, two links.
   */
  const autoPlayed = useRef(false);

  useEffect(() => {
    if (autoPlayed.current || !autoPlay || !canHearRecording || !hasRecording) {
      return;
    }
    autoPlayed.current = true;
    open();
  }, [autoPlay, canHearRecording, hasRecording, open]);

  return (
    <>
      {!canHearRecording && (
        <p className="m-0 text-muted text-xs">
          {/* The matrix, in words. A doctor and a platform role are denied outright, and
              staff only while the clinic has switched it on. */}
          Your role cannot play call recordings at this clinic.
        </p>
      )}

      {canHearRecording && !hasRecording && (
        <p className="m-0 text-muted text-xs">
          There is no recording for this call yet. It may not have been recorded, or the copy from
          the provider may still be running.
        </p>
      )}

      {canHearRecording && hasRecording && audioUrl === undefined && compact && (
        <button
          type="button"
          disabled={minting.isLoading}
          onClick={open}
          // Every play is logged against the user and the link is short-lived: said on hover.
          title="Opening a recording is logged against your account."
          className="inline-flex h-8 w-fit items-center gap-2 rounded-full bg-surface/80 pr-3.5 pl-1 font-semibold text-accent text-xs transition-colors hover:bg-surface"
        >
          <span className="grid size-6 place-items-center rounded-full bg-accent text-inverse">
            <Play size={11} fill="currentColor" className="ml-px" aria-hidden="true" />
          </span>
          {minting.isLoading ? 'Opening…' : 'Play the call'}
        </button>
      )}

      {canHearRecording && hasRecording && audioUrl === undefined && !compact && (
        <div className="flex flex-wrap items-center gap-3">
          <Button kind="ink" size="sm" disabled={minting.isLoading} onClick={open}>
            <Play size={13} aria-hidden="true" />
            {minting.isLoading ? 'Opening…' : 'Play recording'}
          </Button>
          <p className="m-0 min-w-0 flex-1 text-subtle text-xs">
            {/* Said out loud, because it is true and because it explains the button: the URL is
                short-lived and every play is recorded against your name. */}
            Opening a recording is logged against your account, and the link expires shortly after
            it is opened.
          </p>
        </div>
      )}

      {audioUrl !== undefined && (
        // Starts on the click that asked for it: "Play recording" is the request to hear it.
        <AudioPlayer
          src={audioUrl}
          label="call recording"
          compact={compact}
          onProgress={progressed}
          seek={seekTo}
          autoPlay
          onError={refresh}
        />
      )}

      {audioError !== undefined && (
        <div className="flex flex-wrap items-center gap-3">
          <Alert kind="danger">{audioError}</Alert>
          <Button kind="secondary" size="sm" disabled={minting.isLoading} onClick={open}>
            Try again
          </Button>
        </div>
      )}
    </>
  );
};
