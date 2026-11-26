/**
 * Whether a name a caller spoke is the same person as a name on record, allowing for how
 * speech recognition spells a surname.
 *
 * WHY. On 2026-11-24 one caller, on one line, became three patients: "Rohit", then
 * "Sahil Sojitra", then "Sahil Suchitra". The last two are one person whose surname the
 * recogniser heard two ways, and an exact match made each a new record.
 *
 * THE RULE, deliberately narrow, and only ever applied to the records on the CALLER'S OWN
 * LINE, so it can never reach anybody else's:
 *   - the first names must agree exactly: siblings on a family's line differ there
 *   - the surnames may differ by a few letters, at most two in five of the longer one
 * Anything looser is a question for the caller, never a guess.
 */

const words = (name: string): readonly string[] =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '');

/** The number of single-letter edits between two words. Names are short, so O(n·m) is fine. */
const editDistance = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);

  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];

    for (let j = 1; j <= b.length; j += 1) {
      const substitution = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      current.push(Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, substitution));
    }

    previous = current;
  }

  return previous[b.length] ?? 0;
};

export const isSameSpokenName = (spoken: string, stored: string): boolean => {
  const said = words(spoken);
  const recorded = words(stored);
  const [saidFirst] = said;
  const [recordedFirst] = recorded;

  if (said.length < 2 || recorded.length < 2 || saidFirst !== recordedFirst) {
    return false;
  }

  const saidLast = said.at(-1) ?? '';
  const recordedLast = recorded.at(-1) ?? '';
  const allowed = Math.ceil((2 / 5) * Math.max(saidLast.length, recordedLast.length));

  return editDistance(saidLast, recordedLast) <= allowed;
};
