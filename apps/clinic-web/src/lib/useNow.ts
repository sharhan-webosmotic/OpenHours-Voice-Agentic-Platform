import { useEffect, useState } from 'react';

/**
 * The current time, re-read at the start of every minute.
 *
 * A screen that shows a state depending on the clock, such as whether the AI receptionist is
 * live by the clinic's AI hours, must change when the hours start or end without the user
 * reloading. A `new Date()` in the render body is read once and then goes stale.
 *
 * ON THE MINUTE, NOT EVERY 60 SECONDS FROM WHEN THE PAGE OPENED. AI hours start and end on a
 * whole minute, so a tick counted from page load could leave the badge up to a minute late.
 * A tab coming back into view reads the time at once too, because browsers slow the timers of
 * a hidden tab. Nothing here asks the server: the hours are already in the store.
 */

/** A few milliseconds past the minute, so the tick never lands just before it. */
const PAST_THE_MINUTE_MS = 50;

const untilNextMinute = (from: Date): number =>
  60_000 - (from.getTime() % 60_000) + PAST_THE_MINUTE_MS;

export const useNow = (): Date => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;

    const tick = (): void => {
      const current = new Date();
      setNow(current);
      timer = setTimeout(tick, untilNextMinute(current));
    };

    const onVisible = (): void => {
      if (document.visibilityState !== 'hidden') {
        clearTimeout(timer);
        tick();
      }
    };

    timer = setTimeout(tick, untilNextMinute(new Date()));
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return now;
};
