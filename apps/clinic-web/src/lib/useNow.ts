import { useEffect, useState } from 'react';

/**
 * The current time, re-read every `everyMs`.
 *
 * A screen that shows a state depending on the clock, such as whether the AI receptionist is
 * live by the clinic's AI hours, must change when the hours start or end without the user
 * reloading. A `new Date()` in the render body is read once and then goes stale.
 */
export const useNow = (everyMs = 60_000): Date => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, everyMs);
    return () => {
      clearInterval(timer);
    };
  }, [everyMs]);

  return now;
};
