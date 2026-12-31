/** How many answers are still needed, or nothing. */
export const Needed = ({ count }: { readonly count: number }) =>
  count === 0 ? null : (
    <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-warning-surface px-1.5 font-semibold text-warning text-xs">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{count} still needed</span>
    </span>
  );
