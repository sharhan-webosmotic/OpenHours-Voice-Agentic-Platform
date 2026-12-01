/**
 * A patient's call or a new caller's (2026-12-01): whether the other party's line was
 * registered to a patient BEFORE the call began. Somebody the agent registered during the call
 * is still a new caller.
 *
 * Pure, so Call History and the call log report (D-029) apply the one rule, and the report's
 * builder stays free of the database and the configuration.
 */

/** What the rule needs of a call. */
export type CallLine = {
  readonly direction: 'INBOUND' | 'OUTBOUND';
  readonly fromE164: string;
  readonly toE164: string;
  readonly startedAt: Date | null;
  readonly createdAt: Date;
};

/** The other party's line: the caller on an incoming call, the person rung on an outgoing one. */
export const otherParty = (row: CallLine): string =>
  row.direction === 'INBOUND' ? row.fromE164 : row.toE164;

/** `registered` holds, per line, when it was first registered to a patient. */
export const isKnownCaller = (row: CallLine, registered: ReadonlyMap<string, Date>): boolean => {
  const since = registered.get(otherParty(row));
  return since !== undefined && since < (row.startedAt ?? row.createdAt);
};
