import { useState } from 'react';

/**
 * A form's working copy for the sections that are not flat: a week of hours, a list of
 * answers. Holds what is being edited beside what was last saved, so the page can say there
 * are unsaved changes, put them back, and settle once a save succeeds.
 *
 * Not re-synchronised when the clinic is read again, for the reason `useSectionForm` gives: a
 * refetch must never wipe half-finished typing. Compared as JSON, because every draft here is
 * plain strings, booleans and lists of them.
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

  return {
    draft,
    saved,
    dirty: JSON.stringify(draft) !== JSON.stringify(saved),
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
