import type { ReactNode } from 'react';
import { SourceFlag, type Source } from './SourceFlag';

/** Label and value pairs, one per line, under a flag that says where they all come from. */
export const Facts = ({
  source,
  children,
}: {
  readonly source?: Source | undefined;
  readonly children: ReactNode;
}) => (
  <div className="flex flex-col gap-1.5">
    {source !== undefined && <SourceFlag source={source} />}
    <dl className="m-0">{children}</dl>
  </div>
);

export const Fact = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) => (
  <div className="flex items-baseline justify-between gap-4 border-border-chrome border-b py-2.5 last:border-b-0">
    <dt className="shrink-0 text-muted text-xs">{label}</dt>
    <dd className="m-0 min-w-0 break-words text-right font-semibold text-default text-sm">
      {children}
    </dd>
  </div>
);
