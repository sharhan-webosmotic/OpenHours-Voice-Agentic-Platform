import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { AudioPlayer } from '../../components/ui/AudioPlayer';
import { Button } from '../../components/ui/Button';
import { useCan } from '../../lib/useCan';
import { errorMessage } from '../../lib/problem';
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
}: {
  readonly callId: string;
  readonly hasRecording: boolean;
  /** Open the link and start playing straight away, for a "play" the user already pressed. */
  readonly autoPlay?: boolean;
}) => {
  const canHearRecording = useCan('recordings', 'read');
  const [mintUrl, minting] = useCallRecordingUrlMutation();
  const [audioUrl, setAudioUrl] = useState<string | undefined>(undefined);
  const [audioError, setAudioError] = useState<string | undefined>(undefined);

  const open = (): void => {
    setAudioError(undefined);
    mintUrl(callId)
      .unwrap()
      .then((result) => {
        setAudioUrl(result.url);
      })
      .catch((caught: unknown) => {
        setAudioError(errorMessage(caught, 'The recording could not be opened.'));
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

      {canHearRecording && hasRecording && audioUrl === undefined && (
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
          autoPlay
          onError={() => {
            setAudioError('The recording could not be played. Close this call and try again.');
          }}
        />
      )}

      {audioError !== undefined && <Alert kind="danger">{audioError}</Alert>}
    </>
  );
};
