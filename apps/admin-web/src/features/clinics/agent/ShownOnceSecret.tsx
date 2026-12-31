import { useEffect, useRef, type ReactNode } from 'react';
import { KeyRound } from 'lucide-react';
import { CopyButton } from '../../../components/ui/CopyButton';

/**
 * A secret the platform cannot show again, with the button that copies it.
 *
 * Takes the focus when it appears, which also brings it into view: it answers a save made at
 * the bottom of the page, and one that appeared off screen would be one nobody copied.
 */
export const ShownOnceSecret = ({
  title,
  value,
  copyLabel,
  children,
}: {
  readonly title: string;
  readonly value: string;
  readonly copyLabel: string;
  readonly children: ReactNode;
}) => {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panel.current?.focus();
  }, []);

  return (
    <div
      ref={panel}
      role="group"
      aria-label={title}
      tabIndex={-1}
      className="flex scroll-mt-24 flex-col gap-3 rounded-xl border border-accent-contrast bg-accent-surface-soft p-4"
    >
      <strong className="flex items-center gap-2 font-semibold text-default text-sm">
        <KeyRound size={16} aria-hidden="true" className="text-accent" />
        {title}
      </strong>
      <code className="block break-all rounded-lg bg-surface px-3 py-2.5 font-mono text-default text-sm">
        {value}
      </code>
      <CopyButton value={value} label={copyLabel} />
      <p className="m-0 text-muted text-xs leading-relaxed">{children}</p>
    </div>
  );
};
