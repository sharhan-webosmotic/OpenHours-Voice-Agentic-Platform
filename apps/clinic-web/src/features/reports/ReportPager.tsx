import { useId } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { cn } from '../../components/ui/cn';

/**
 * Pages through a previewed report's rows, 25 or 50 at a time. On screen only: the report
 * arrives whole and the PDF prints every row (D-029), so this changes how much is shown at
 * once, never what the report holds.
 */

export const REPORT_PAGE_SIZES = [25, 50] as const;

export type ReportPageSize = (typeof REPORT_PAGE_SIZES)[number];

export const ReportPager = ({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  readonly page: number;
  readonly pageSize: ReportPageSize;
  readonly total: number;
  readonly onPage: (page: number) => void;
  readonly onPageSize: (size: ReportPageSize) => void;
}) => {
  const sizeLabelId = useId();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <nav
      aria-label="Report pages"
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3"
    >
      <p className="m-0 text-muted text-xs tabular-nums" aria-live="polite">
        Rows {first} to {last} of {total}
      </p>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex items-center gap-2">
          <span id={sizeLabelId} className="text-muted text-xs">
            Rows per page
          </span>
          <div role="group" aria-labelledby={sizeLabelId} className="flex gap-1">
            {REPORT_PAGE_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                aria-pressed={pageSize === size}
                onClick={() => {
                  onPageSize(size);
                }}
                className={cn(
                  'h-10 min-w-10 rounded-full border px-3 font-semibold text-xs tabular-nums transition-colors',
                  pageSize === size
                    ? 'border-accent bg-accent-surface text-accent'
                    : 'border-transparent text-muted hover:bg-surface-muted hover:text-default',
                )}
              >
                {size}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            kind="secondary"
            disabled={page <= 1}
            onClick={() => {
              onPage(page - 1);
            }}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            Previous
          </Button>
          <span className="text-muted text-xs tabular-nums">
            Page {page} of {pages}
          </span>
          <Button
            kind="secondary"
            disabled={page >= pages}
            onClick={() => {
              onPage(page + 1);
            }}
          >
            Next
            <ChevronRight size={16} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </nav>
  );
};
