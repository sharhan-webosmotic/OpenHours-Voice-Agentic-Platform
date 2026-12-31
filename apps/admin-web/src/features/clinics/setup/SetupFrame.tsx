import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { SetupRail, type RailItem } from './SetupRail';

/** The path on the left, one question on the right. The same for the first page and the last. */
export const SetupFrame = ({
  title,
  leave,
  items,
  current,
  aside,
  children,
}: {
  readonly title: string;
  readonly leave: { readonly to: string; readonly label: string };
  readonly items: readonly RailItem[];
  readonly current: string | undefined;
  /** Under the path, where there is room beside the question. */
  readonly aside?: ReactNode | undefined;
  readonly children: ReactNode;
}) => (
  <div className="flex flex-col gap-6">
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <h1 className="m-0 font-bold text-2xl text-default tracking-[-0.5px]">{title}</h1>
      <Link
        to={leave.to}
        className="inline-flex min-h-10 items-center font-semibold text-muted text-sm hover:underline"
      >
        {leave.label}
      </Link>
    </div>
    <div className="grid items-start gap-x-6 gap-y-5 lg:grid-cols-[208px_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-28">
        <SetupRail items={items} current={current} />
        {aside}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  </div>
);
