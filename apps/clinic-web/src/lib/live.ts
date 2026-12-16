import { useSyncExternalStore } from 'react';

/**
 * How screens keep up with what other people and devices change, without a reload
 * (2026-12-16): a call the AI receptionist took, a booking made at the desk or on the phone,
 * AI hours saved on another computer.
 *
 * EVERY SCREEN THAT SHOWS SHARED DATA RE-READS IT EVERY FEW SECONDS WHILE THE TAB IS VISIBLE.
 * Visible, not focused: a dashboard left open on a second screen, or behind DevTools, is still
 * being looked at, and RTK Query's `skipPollingIfUnfocused` stopped it there. A hidden tab
 * (minimised, or another tab in front) asks for nothing, and coming back to it re-reads at
 * once (`refetchOnFocus`, which also listens for the tab becoming visible).
 *
 * Re-reading only refreshes what is shown. A form keeps what was typed into it: forms copy
 * their values when they open, never on every new read.
 */

export const LIVE_MS = 15_000;

const subscribe = (onChange: () => void): (() => void) => {
  document.addEventListener('visibilitychange', onChange);
  return () => {
    document.removeEventListener('visibilitychange', onChange);
  };
};

const isVisible = (): boolean => document.visibilityState !== 'hidden';

/** Whether the tab is on screen. Server rendering does not apply here, so it starts visible. */
export const useTabVisible = (): boolean => useSyncExternalStore(subscribe, isVisible, () => true);

/**
 * The polling option for a query that shows shared data: every LIVE_MS while the tab is
 * visible, and none while it is hidden. Spread it into the query's options.
 */
export const useLive = (): { readonly pollingInterval: number } => ({
  pollingInterval: useTabVisible() ? LIVE_MS : 0,
});
