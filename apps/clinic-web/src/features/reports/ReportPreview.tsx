import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ReportDocument } from '@clinicai/api-client';
import { groupReportSummary } from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Badge, type BadgeKind } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';
import { AppointmentOverlay } from '../patients/profile';
import { ReportKpis } from './ReportKpis';
import { GroupHeading, pageSegments } from './reportGroups';
import { REPORT_PAGE_SIZES, ReportPager, type ReportPageSize } from './ReportPager';

/**
 * A report as the PDF will print it: the same header, the same summary cards, the same columns
 * and the same words in every cell (D-029). The column widths are the browser's own here (the
 * project allows no inline styles); the PDF shares its page by each column's weight. The cells are shown as the
 * API wrote them, in the clinic's time zone, and never re-derived here.
 *
 * A denser table than the directory screens use, because a report has up to eleven columns and
 * is read as a document rather than worked from row by row. It scrolls sideways on a narrow
 * screen rather than squeezing every column to a word. A column can carry a second value under
 * its own (a time under its date), and the appointments report's rows sit under each doctor's
 * heading, both as the API wrote them.
 *
 * The rows are shown a page at a time, because a report can hold thousands. The page is the
 * screen's alone: the PDF prints every row, and a new report starts again at page one, as the
 * page that shows it is keyed on the report.
 *
 * An appointments report's last column opens each row's appointment in the same sheet the
 * patient timeline uses, over the report, so closing it leaves the period, the page and the
 * scroll where they were. It opens by the row's id; the PDF links the same cell to the same
 * appointment in the dashboard.
 */

/** The column whose cell opens the row's appointment (the API's `OPEN_COLUMN`). */
const OPEN_COLUMN = 'open';

/**
 * The columns whose value is a tag, shown as a badge in the colour the rest of the dashboard
 * gives it: the visit type, and a call's caller as Call History marks it.
 */
const TAGS: Readonly<Record<string, Readonly<Record<string, BadgeKind>>>> = {
  visitType: { 'First visit': 'success', 'Follow-up': 'info' },
  caller: { Patient: 'info', 'New caller': 'warning' },
};

const Cell = ({ column, value }: { readonly column: string; readonly value: string }) => {
  const kind = TAGS[column]?.[value];
  return kind === undefined ? <>{value}</> : <Badge kind={kind}>{value}</Badge>;
};

/** A cell's value, and the column's second value under it, smaller and muted, when it has one. */
const CellValue = ({
  column,
  row,
}: {
  readonly column: ReportDocument['columns'][number];
  readonly row: Readonly<Record<string, string>>;
}) => {
  const value = row[column.key] ?? '';
  const second = column.secondary === undefined ? '' : (row[column.secondary] ?? '');
  if (column.secondary === undefined || second === '') {
    return <Cell column={column.key} value={value} />;
  }
  return (
    <div className="flex flex-col items-start gap-1">
      {value !== '' && (
        <span>
          <Cell column={column.key} value={value} />
        </span>
      )}
      <span className="text-[11px] text-muted">
        <Cell column={column.secondary} value={second} />
      </span>
    </div>
  );
};

/**
 * Opens one row's appointment. Named by the appointment's day and time, never the patient,
 * so a screen reader's list of buttons tells the rows apart without reading names out. 40px
 * tall below md, as every touch target there is, where the table becomes cards.
 */
const OpenButton = ({
  label,
  name,
  onOpen,
}: {
  readonly label: string;
  readonly name: string;
  readonly onOpen: () => void;
}) => (
  <button
    type="button"
    aria-label={name}
    onClick={onOpen}
    className="-my-1 inline-flex h-7 items-center gap-0.5 rounded-full px-2 font-semibold text-accent text-xs transition-colors hover:bg-accent-surface max-md:-mx-2 max-md:h-10"
  >
    {label}
    <ChevronRight size={14} aria-hidden="true" />
  </button>
);

export const ReportPreview = ({
  report,
  timeZone,
}: {
  readonly report: ReportDocument;
  readonly timeZone: string;
}) => {
  const [pageSize, setPageSize] = useState<ReportPageSize>(REPORT_PAGE_SIZES[0]);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | undefined>(undefined);
  const tableRef = useRef<HTMLDivElement>(null);
  const rows = report.rows.slice((page - 1) * pageSize, page * pageSize);
  const paged = report.rows.length > REPORT_PAGE_SIZES[0];

  /** A new page starts at its first row, not wherever the last page's Next button was. */
  const goTo = (next: number): void => {
    setPage(next);
    tableRef.current?.scrollIntoView({ block: 'start' });
  };

  return (
    <article
      aria-label={`${report.title} preview`}
      className="flex flex-col gap-5 rounded-card border border-border-chrome/70 bg-surface p-6 shadow-card"
    >
      <header className="flex flex-col gap-1">
        <span className="font-bold text-default text-lg">{report.clinicName}</span>
        <h2 className="m-0 font-bold text-accent text-base">{report.title}</h2>
        <p className="m-0 text-muted text-xs">
          Period: {report.rangeLabel} · Generated: {report.generatedAtLabel} · Times are in{' '}
          {report.timeZone}
        </p>
      </header>

      <ReportKpis cards={groupReportSummary(report.type, report.summary)} />

      {report.truncated && (
        <Alert kind="warning">
          This period holds more rows than one report takes, so the report stops at{' '}
          {report.rowCount}. Choose a shorter period to see the rest.
        </Alert>
      )}

      {report.rows.length === 0 ? (
        <p className="m-0 rounded-2xl bg-surface-muted px-4 py-6 text-center text-muted text-sm">
          Nothing in this period. Try a wider date range.
        </p>
      ) : (
        <div
          ref={tableRef}
          className="scroll-mt-24 overflow-x-auto rounded-2xl border border-border-chrome/70"
        >
          <table className="w-full border-collapse text-xs max-md:block md:min-w-[960px]">
            <caption className="sr-only">
              {report.title}, {report.rangeLabel}
            </caption>
            <thead className="max-md:hidden">
              <tr>
                {report.columns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className="bg-accent px-3 py-2.5 text-left font-semibold text-inverse"
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            {pageSegments(report, (page - 1) * pageSize, rows).map((segment) => (
              <tbody key={segment.start} className="max-md:block">
                {segment.group !== undefined && (
                  <GroupHeading
                    group={segment.group}
                    continued={segment.continued}
                    span={report.columns.length}
                  />
                )}
                {segment.rows.map((row, index) => {
                  const rowId = report.rowIds?.[segment.start + index];
                  return (
                    <tr
                      // Rows have no id of their own in a report; the order is the report's.
                      key={segment.start + index}
                      className={cn(
                        'border-border-chrome/70 border-b last:border-b-0 max-md:block max-md:px-4 max-md:py-3',
                        index % 2 === 1 && 'bg-surface-muted/60',
                      )}
                    >
                      {report.columns.map((column) => (
                        <td
                          key={column.key}
                          data-label={column.label}
                          className="px-3 py-2 align-top text-default max-md:flex max-md:gap-3 max-md:px-0 max-md:py-1 max-md:before:w-28 max-md:before:shrink-0 max-md:before:text-subtle max-md:before:content-[attr(data-label)]"
                        >
                          {column.key === OPEN_COLUMN && rowId !== undefined ? (
                            <OpenButton
                              label={row[column.key] ?? ''}
                              name={`View appointment, ${row.date ?? ''} ${row.time ?? ''}`.trim()}
                              onOpen={() => {
                                setOpenId(rowId);
                              }}
                            />
                          ) : (
                            <CellValue column={column} row={row} />
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}

      {paged && (
        <ReportPager
          page={page}
          pageSize={pageSize}
          total={report.rows.length}
          onPage={goTo}
          onPageSize={(size) => {
            setPageSize(size);
            goTo(1);
          }}
        />
      )}

      {openId !== undefined && (
        <AppointmentOverlay
          appointmentId={openId}
          timeZone={timeZone}
          onClose={() => {
            setOpenId(undefined);
          }}
        />
      )}
    </article>
  );
};
