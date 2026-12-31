import { useState } from 'react';

const same = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

type Fields = Readonly<Record<string, unknown>>;
const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The newest answers, with what has been typed kept on top. A list counts as one answer. */
const keepingTyped = <T>(draft: T, saved: T, latest: T): T => {
  if (isFields(draft) && isFields(saved) && isFields(latest)) {
    return Object.fromEntries(
      Object.keys(latest).map((key) => [
        key,
        same(draft[key], saved[key]) ? latest[key] : draft[key],
      ]),
    ) as T;
  }
  return same(draft, saved) ? latest : draft;
};

/**
 * A form's working copy for the sections that are not flat: a week of hours, a list of
 * answers. Holds what is being edited beside what was last saved, so the page can say there
 * are unsaved changes, put them back, and settle once a save succeeds.
 *
 * WHAT SOMEBODY ELSE SAVES IS TAKEN IN (2026-12-31), because the clinic changes the same answers on
 * its own dashboard. An untouched field shows it at once, so a save never puts an old answer back
 * over a newer one. Half-finished typing is never wiped. Compared as JSON, because every draft here
 * is plain strings, booleans and lists of them.
 */
export const useDraft = <T>(
  initial: () => T,
): {
  readonly draft: T;
  readonly saved: T;
  readonly dirty: boolean;
  readonly setDraft: (update: (previous: T) => T) => void;
  readonly discard: () => void;
  /** Records what was stored, which can differ from what was typed. */
  readonly settle: (stored: T) => void;
} => {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(saved);
  const [read, setRead] = useState(saved);

  const latest = initial();
  if (!same(latest, read)) {
    setRead(latest);
    setSaved(latest);
    setDraft(keepingTyped(draft, saved, latest));
  }

  return {
    draft,
    saved,
    dirty: !same(draft, saved),
    setDraft,
    discard: () => {
      setDraft(saved);
    },
    settle: (stored) => {
      setSaved(stored);
      setDraft(stored);
    },
  };
};
