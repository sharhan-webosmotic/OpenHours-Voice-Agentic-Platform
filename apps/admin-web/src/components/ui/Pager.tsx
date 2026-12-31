import { useState } from 'react';
import { Button } from './Button';

/**
 * Newer and older pages over a cursor. The API pages by cursor, which gives "older" cheaply and
 * nothing else, so "newer" works by remembering the cursors already used.
 */
export type Cursors = {
  readonly cursor: string | undefined;
  readonly page: number;
  readonly newer: () => void;
  readonly older: (nextCursor: string) => void;
};

export const useCursors = (): Cursors => {
  const [used, setUsed] = useState<readonly (string | undefined)[]>([undefined]);

  return {
    cursor: used.at(-1),
    page: used.length,
    newer: () => {
      setUsed((previous) => previous.slice(0, -1));
    },
    older: (nextCursor) => {
      setUsed((previous) => [...previous, nextCursor]);
    },
  };
};

export const Pager = ({
  cursors,
  nextCursor,
  busy,
}: {
  readonly cursors: Cursors;
  readonly nextCursor: string | null;
  readonly busy: boolean;
}) =>
  cursors.page === 1 && nextCursor === null ? null : (
    <div className="flex items-center gap-3">
      <Button kind="secondary" disabled={cursors.page === 1 || busy} onClick={cursors.newer}>
        Newer
      </Button>
      <Button
        kind="secondary"
        disabled={nextCursor === null || busy}
        onClick={() => {
          if (nextCursor !== null) {
            cursors.older(nextCursor);
          }
        }}
      >
        Older
      </Button>
      <span className="text-muted text-xs">Page {cursors.page}</span>
    </div>
  );
