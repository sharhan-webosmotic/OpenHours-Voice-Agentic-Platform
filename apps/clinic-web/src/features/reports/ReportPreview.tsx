import type { ReportDocument } from '@clinicai/api-client';
import { Alert } from '../../components/ui/Alert';
import { Badge, type BadgeKind } from '../../components/ui/Table';
import { cn } from '../../components/ui/cn';

/**
 * A report as the PDF will print it: the same header, the same summary, the same columns and
 * the same words in every cell (D-029). The column widths are the browser's own here (the
 * project allows no inline styles); the PDF shares its page by each column's weight. The cells are shown as the
 * API wrote them, in the clinic's time zone, and never re-derived here.
 *
 * A denser table than the directory screens use, because a report has up to twelve columns and
 * is read as a document rather than worked from row by row. It scrolls sideways on a narrow
 * screen rather than squeezing every column to a word.
 */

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

export const ReportPreview = ({ report }: { readonly report: ReportDocument }) => {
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

      <dl className="m-0 flex flex-wrap gap-x-6 gap-y-2">
        {report.summary
          .filter((item) => item.value !== '')
          .map((item) => (
            <div key={item.label} className="flex items-baseline gap-1.5">
              <dt className="text-muted text-xs">{item.label}</dt>
              <dd className="m-0 font-bold text-default text-sm">{item.value}</dd>
            </div>
          ))}
      </dl>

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
        <div className="overflow-x-auto rounded-2xl border border-border-chrome/70">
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
            <tbody className="max-md:block">
              {report.rows.map((row, index) => (
                <tr
                  // Rows have no id of their own in a report; the order is the report's.
                  key={index}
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
                      <Cell column={column.key} value={row[column.key] ?? ''} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
};
