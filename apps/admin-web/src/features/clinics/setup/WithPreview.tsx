import type { ReactNode } from 'react';

/** A step beside the example call, or above it where there is no room. */
export const WithPreview = ({
  preview,
  children,
}: {
  readonly preview: ReactNode;
  readonly children: ReactNode;
}) => (
  <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
    {children}
    <div className="xl:sticky xl:top-28">{preview}</div>
  </div>
);
