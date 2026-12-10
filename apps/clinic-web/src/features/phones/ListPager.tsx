import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * One page of a list already in the browser, and the page to start on.
 *
 * CLAMPED, NOT RESET: when the list shrinks under the open page (a search, a delete) the page
 * falls back to the last one there is rather than showing an empty page.
 */
export const usePage = <T,>(items: readonly T[], size: number, startAt = 0) => {
  const [requested, setPage] = useState(Math.floor(Math.max(startAt, 0) / size));
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(requested, pageCount - 1);
  return {
    page,
    pageCount,
    setPage,
    first: page * size,
    shown: items.slice(page * size, page * size + size),
  };
};

/**
 * "6 to 8 of 8" with a previous and a next arrow: the pager for a short list inside a card.
 *
 * Beside the cursor `Pager` under the big tables, which knows no total because the API gives
 * none. These lists are in the browser whole, so the total is known and worth saying. Hidden
 * when everything fits on one page.
 */
export const ListPager = ({
  label,
  first,
  shownCount,
  total,
  page,
  pageCount,
  onPage,
}: {
  /** What the list holds, for the arrows' names: "phones", "AI hours on SIM 1". */
  readonly label: string;
  readonly first: number;
  readonly shownCount: number;
  readonly total: number;
  readonly page: number;
  readonly pageCount: number;
  readonly onPage: (page: number) => void;
}) => {
  if (pageCount <= 1) {
    return null;
  }
  const arrow =
    'grid size-8 place-items-center rounded-full border border-border-chrome bg-surface text-default shadow-control hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-40 max-md:size-10';
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted text-xs tabular-nums" aria-live="polite">
        {first + 1} to {first + shownCount} of {total}
      </span>
      <span className="flex items-center gap-1.5">
        <button
          type="button"
          className={arrow}
          aria-label={`Previous ${label}`}
          disabled={page === 0}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={arrow}
          aria-label={`Next ${label}`}
          disabled={page >= pageCount - 1}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </span>
    </div>
  );
};
