import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import { cn } from './cn';

/**
 * A call recording player in the design system's own look.
 *
 * THE BROWSER STILL DOES THE PLAYING. A hidden `<audio>` element owns decoding, buffering and
 * time, and the controls here only drive it. The scrubber is a real `<input type="range">`,
 * laid invisibly over the drawn bar, so arrow keys, Home and End, and a screen reader's
 * slider announcements all work without being reimplemented. That was the reason the native
 * player was used before; this keeps those behaviours and replaces only the look.
 *
 * `autoPlay` is for the one case where a person has just pressed "Play recording": playback
 * then starts on their click. It is never set on a recording nobody asked to hear.
 */

const SPEEDS = [1, 1.25, 1.5, 2] as const;
const SKIP_SECONDS = 10;

/** 75 seconds as "1:15", and an unknown length as "--:--" rather than "NaN:NaN". */
/**
 * Starts playback and swallows a refusal. `play()` returns a promise in current browsers and
 * nothing in older ones (and in jsdom), so it is wrapped rather than chained on directly. A
 * refused play leaves the controls paused and usable, and a broken file reports through the
 * element's `error` event.
 */
const startPlaying = (element: HTMLAudioElement): void => {
  Promise.resolve()
    .then(() => element.play())
    .catch(() => undefined);
};

const clock = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '--:--';
  }

  const whole = Math.floor(seconds);
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
};

export type AudioPlayerProps = {
  readonly src: string;
  /** What is playing, for the controls' accessible names: "Call recording". */
  readonly label: string;
  readonly autoPlay?: boolean | undefined;
  /** The browser could not load or play the file. */
  readonly onError?: (() => void) | undefined;
  /**
   * One slim line (2026-11-30): play, the bar and the time, no skip or speed, for a recording
   * that sits inside another card rather than in a section of its own.
   */
  readonly compact?: boolean | undefined;
  /**
   * Where playback is, whenever it moves, starts or stops (2026-12-23), for a screen that follows
   * along, such as a call's transcript.
   */
  readonly onProgress?: ((progress: PlaybackProgress) => void) | undefined;
  /**
   * A request to play from a moment. A new `seq` asks again for the same moment, so clicking the
   * same line twice plays from it twice.
   */
  readonly seek?: { readonly seconds: number; readonly seq: number } | undefined;
};

export type PlaybackProgress = {
  readonly current: number;
  /** NaN until the browser has read the file's length. */
  readonly duration: number;
  readonly playing: boolean;
};

/** Where an element is, for `onProgress`. */
const progressOf = (element: HTMLAudioElement): PlaybackProgress => ({
  current: element.currentTime,
  duration: element.duration,
  playing: !element.paused && !element.ended,
});

export const AudioPlayer = ({
  src,
  label,
  autoPlay = false,
  onError,
  compact = false,
  onProgress,
  seek,
}: AudioPlayerProps) => {
  const audio = useRef<HTMLAudioElement>(null);
  /** The link whose length the element has read, so a jump never lands on the previous file. */
  const loadedSrc = useRef<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(Number.NaN);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);

  /**
   * WHILE PLAYING, THE POSITION IS REPORTED TEN TIMES A SECOND (2026-12-23). The browser's own
   * `timeupdate` comes about four times a second, which left a transcript following the voice up
   * to a quarter of a second behind it. Read on the screen's own refresh, at most every 100 ms,
   * so a long transcript is not re-drawn sixty times a second. Only with a listener.
   */
  const reportProgress = useRef(onProgress);
  reportProgress.current = onProgress;
  const following = onProgress !== undefined;
  useEffect(() => {
    const element = audio.current;
    if (!playing || !following || element === null) {
      return;
    }
    let frame = 0;
    let last = 0;
    const tick = (now: number): void => {
      if (now - last >= 100) {
        last = now;
        reportProgress.current?.(progressOf(element));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [playing, following]);

  useEffect(() => {
    if (autoPlay && audio.current !== null) {
      startPlaying(audio.current);
    }
  }, [autoPlay, src]);

  useEffect(() => {
    const element = audio.current;
    if (seek === undefined || element === null) {
      return;
    }

    const go = (): void => {
      element.currentTime = Math.min(Math.max(seek.seconds, 0), element.duration);
      setCurrent(element.currentTime);
      startPlaying(element);
    };

    // Before this file's length is known a jump has nowhere to land: wait for it. A new link
    // (a refreshed recording) counts as unknown, or the jump would land on the old file.
    if (loadedSrc.current === element.getAttribute('src') && Number.isFinite(element.duration)) {
      go();
      return;
    }
    element.addEventListener('loadedmetadata', go, { once: true });
    return () => {
      element.removeEventListener('loadedmetadata', go);
    };
  }, [seek]);

  const toggle = (): void => {
    const element = audio.current;
    if (element === null) {
      return;
    }

    if (element.paused) {
      startPlaying(element);
    } else {
      element.pause();
    }
  };

  const seekTo = (seconds: number): void => {
    const element = audio.current;
    if (element === null || !Number.isFinite(element.duration)) {
      return;
    }

    element.currentTime = Math.min(Math.max(seconds, 0), element.duration);
    setCurrent(element.currentTime);
  };

  const nextSpeed = (): void => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1;
    setSpeed(next);
    if (audio.current !== null) {
      audio.current.playbackRate = next;
    }
  };

  const known = Number.isFinite(duration) && duration > 0;
  const progress = known ? Math.min(100, (current / duration) * 100) : 0;

  return (
    <div
      className={cn(
        'flex items-center',
        compact
          ? 'gap-2.5 rounded-full bg-surface/80 py-1 pr-3.5 pl-1'
          : 'gap-3 rounded-2xl bg-surface-muted p-3',
      )}
    >
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={(event) => {
          setPlaying(true);
          onProgress?.(progressOf(event.currentTarget));
        }}
        onPause={(event) => {
          setPlaying(false);
          onProgress?.(progressOf(event.currentTarget));
        }}
        onEnded={(event) => {
          setPlaying(false);
          onProgress?.(progressOf(event.currentTarget));
        }}
        onTimeUpdate={(event) => {
          setCurrent(event.currentTarget.currentTime);
          onProgress?.(progressOf(event.currentTarget));
        }}
        onLoadedMetadata={(event) => {
          loadedSrc.current = event.currentTarget.getAttribute('src');
          setDuration(event.currentTarget.duration);
          onProgress?.(progressOf(event.currentTarget));
        }}
        onDurationChange={(event) => {
          setDuration(event.currentTarget.duration);
        }}
        onError={onError}
      >
        <track kind="captions" />
      </audio>

      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? `Pause ${label}` : `Play ${label}`}
        className={cn(
          'grid shrink-0 place-items-center rounded-full bg-accent text-inverse shadow-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-accent-ring focus-visible:outline-offset-2',
          compact ? 'size-8' : 'size-11',
        )}
      >
        {playing ? (
          <Pause size={compact ? 13 : 18} fill="currentColor" aria-hidden="true" />
        ) : (
          <Play
            size={compact ? 13 : 18}
            fill="currentColor"
            className="ml-0.5"
            aria-hidden="true"
          />
        )}
      </button>

      <div
        className={cn(
          'flex min-w-0 flex-1',
          compact ? 'flex-row items-center gap-2.5' : 'flex-col gap-1.5',
        )}
      >
        {/*
         * The drawn bar and, over it, the real slider at zero opacity. The ring shows on the
         * bar when the slider has keyboard focus, so focus is never invisible.
         *
         * `flex-1` ONLY IN THE COMPACT ROW (2026-12-04). In the full player the bar sits in a
         * column, where `flex-1` is a zero flex-basis for the HEIGHT: it overrode `h-2`, the
         * track collapsed to nothing, and only the dot showed. There the bar takes the full
         * width instead, on the stronger border colour, since it sits on a muted surface.
         */}
        <div
          className={cn(
            'relative h-2 min-w-0 rounded-full has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent-ring has-[:focus-visible]:outline-offset-2',
            compact ? 'flex-1 bg-border' : 'w-full shrink-0 bg-border-strong',
          )}
          // The one value no class can hold: how far through the recording playback is. It is
          // passed as a variable, and the classes below do the styling with it.
          style={{ '--progress': `${String(progress)}%` } as CSSProperties}
        >
          <div className="absolute inset-y-0 left-0 w-(--progress) rounded-full bg-accent" />
          <div className="-translate-x-1/2 -translate-y-1/2 pointer-events-none absolute top-1/2 left-(--progress) size-3.5 rounded-full border-2 border-surface bg-accent shadow-sm" />
          <input
            type="range"
            min={0}
            max={known ? duration : 0}
            step={0.1}
            value={current}
            disabled={!known}
            aria-label={`Position in ${label}`}
            aria-valuetext={`${clock(current)} of ${clock(duration)}`}
            onChange={(event) => {
              seekTo(Number(event.target.value));
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
          />
        </div>

        {compact ? (
          <span className="shrink-0 font-medium text-muted text-xs tabular-nums">
            {clock(current)} / {clock(duration)}
          </span>
        ) : (
          <div className="flex items-center justify-between font-medium text-muted text-xs tabular-nums">
            <span>{clock(current)}</span>
            <span>{clock(duration)}</span>
          </div>
        )}
      </div>

      {!compact && (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              seekTo(current - SKIP_SECONDS);
            }}
            disabled={!known}
            aria-label={`Back ${String(SKIP_SECONDS)} seconds`}
            className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-default disabled:opacity-40"
          >
            <RotateCcw size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              seekTo(current + SKIP_SECONDS);
            }}
            disabled={!known}
            aria-label={`Forward ${String(SKIP_SECONDS)} seconds`}
            className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-default disabled:opacity-40"
          >
            <RotateCw size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={nextSpeed}
            aria-label={`Playback speed ${String(speed)} times, change speed`}
            className={cn(
              'h-8 min-w-[3.25rem] rounded-full border px-2.5 font-semibold text-xs tabular-nums transition-colors',
              speed === 1
                ? 'border-border-chrome bg-surface text-muted hover:text-default'
                : 'border-ink bg-ink text-inverse',
            )}
          >
            {speed}×
          </button>
        </div>
      )}
    </div>
  );
};
