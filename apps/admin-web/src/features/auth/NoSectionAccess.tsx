import { Lock } from 'lucide-react';

/** A page or section inside the console that this person was not given. */
export const NoSectionAccess = () => (
  <div className="flex flex-col items-center gap-2 rounded-card border border-border-chrome/70 bg-surface px-6 py-14 text-center shadow-card">
    <span
      aria-hidden="true"
      className="mb-2 grid size-12 place-items-center rounded-2xl bg-accent-surface text-accent"
    >
      <Lock size={22} />
    </span>
    <h2 className="m-0 font-semibold text-default text-md">No access</h2>
    <p className="m-0 max-w-prose text-muted text-sm">
      Your access does not include this. Ask a super admin if you need it.
    </p>
  </div>
);
