import { ClipboardPaste, CloudDownload, Database, Server, type LucideIcon } from 'lucide-react';
import { cn } from './cn';

/**
 * Where a value on the screen comes from.
 *
 * THE TWO SYSTEMS MEET ON THESE PAGES, and somebody deciding where to fix a wrong value has to
 * know which one holds it: a number is changed in Sarvam, a greeting is changed here. Square
 * corners and an icon, so a flag never reads as a status pill.
 */
export type Source = 'sarvam' | 'server' | 'pasted' | 'records';

export const SOURCES: Readonly<
  Record<
    Source,
    {
      readonly text: string;
      readonly meaning: string;
      readonly Icon: LucideIcon;
      readonly look: string;
    }
  >
> = {
  sarvam: {
    text: 'From Sarvam',
    meaning: 'Read from Sarvam. It is changed there, never here.',
    Icon: CloudDownload,
    look: 'border-transparent bg-accent-surface text-accent-strong',
  },
  server: {
    text: 'Seen by our server',
    meaning: 'Sarvam sends every tool call and call result to our server, which keeps count.',
    Icon: Server,
    look: 'border-border-strong bg-surface text-default',
  },
  pasted: {
    text: 'Pasted by admin',
    meaning: 'Copied from the Sarvam website by hand. Sarvam has no API that returns it.',
    Icon: ClipboardPaste,
    look: 'border-dashed border-border-strong bg-surface text-default',
  },
  records: {
    text: 'Our records',
    meaning: 'Saved in our own database.',
    Icon: Database,
    look: 'border-transparent bg-surface-muted text-muted',
  },
};

export const SourceFlag = ({
  source,
  tight = false,
}: {
  readonly source: Source;
  /** In a table's heading, where a tablet has room for the icon and not for the words. */
  readonly tight?: boolean | undefined;
}) => {
  const { text, meaning, Icon, look } = SOURCES[source];

  return (
    <span
      data-source={source}
      title={meaning}
      className={cn(
        'inline-flex h-[22px] w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 font-semibold text-[0.6875rem] normal-case tracking-normal',
        look,
      )}
    >
      <Icon size={12} aria-hidden="true" />
      <span className={cn(tight && 'md:max-lg:sr-only')}>{text}</span>
    </span>
  );
};
