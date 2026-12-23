/**
 * Where each transcript line falls in a call's recording, ESTIMATED (2026-12-23).
 *
 * Sarvam's transcript carries the speaker and the words and no times (checked against the
 * stored webhook payloads: `role`, `en_text`, `indic_text` only). So the recording's length is
 * shared out across the lines by how long each one is, plus a fixed allowance per line for the
 * silence and turn-taking around it. That follows a normal call closely, and drifts where a
 * caller pauses for long or talks over the agent, which is why the screen says "approximately".
 * If Sarvam ever sends turn times, they replace this and nothing else changes.
 */

/** The silence and turn-taking around each line, counted as this many characters of speech. */
const PAUSE_WEIGHT = 15;

export type TurnSpan = { readonly start: number; readonly end: number };

/** Each line's estimated start and end, in seconds, covering the whole recording in order. */
export const turnTimeline = (texts: readonly string[], duration: number): readonly TurnSpan[] => {
  if (!Number.isFinite(duration) || duration <= 0 || texts.length === 0) {
    return [];
  }

  const weights = texts.map((text) => text.trim().length + PAUSE_WEIGHT);
  const total = weights.reduce((sum, weight) => sum + weight, 0);

  let at = 0;
  return weights.map((weight) => {
    const start = at;
    at += (weight / total) * duration;
    return { start, end: at };
  });
};

/** The line being spoken at a moment of the recording, or undefined with no timeline. */
export const turnAt = (timeline: readonly TurnSpan[], seconds: number): number | undefined => {
  if (timeline.length === 0 || !Number.isFinite(seconds)) {
    return undefined;
  }

  const index = timeline.findIndex((span) => seconds < span.end);
  return index === -1 ? timeline.length - 1 : index;
};
