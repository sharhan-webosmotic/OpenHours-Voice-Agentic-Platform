/**
 * How long one transaction may run before Prisma abandons it and rolls it back.
 *
 * Left out, Prisma's own default applies: 5 seconds. That is right for every request a person
 * or the voice agent makes, because a transaction that runs longer holds a pooled connection
 * and is a fault worth seeing. Only a use case whose work grows with its input, and which
 * caps that input itself, passes a longer limit: the patient import, which creates up to
 * 1,000 patients in one transaction (D-030). A 1,000-row file once took 5,002 ms and was
 * rolled back whole by the default.
 */
export type TransactionLimits = {
  readonly timeoutMs: number;
};

/** Prisma's transaction options for these limits, or none, so its default stays in force. */
export const transactionOptions = (
  limits: TransactionLimits | undefined,
): { readonly timeout: number } | undefined =>
  limits === undefined ? undefined : { timeout: limits.timeoutMs };
