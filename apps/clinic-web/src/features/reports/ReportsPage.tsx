import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarRange, Download, FileSpreadsheet } from 'lucide-react';
import type { ReportBookedBy, ReportKind } from '@clinicai/api-client';
import { REPORT_BOOKED_BY, REPORT_TYPES, addDays, reportRangeSchema } from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { PageSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import { DateInput, FilterSelect } from '../../components/ui/Toolbar';
import { cn } from '../../components/ui/cn';
import { clinicToday } from '../../lib/clinicTime';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { useClinic } from '../clinic/api';
import {
  useReportExcelMutation,
  useReportPdfMutation,
  useReportQuery,
  type ReportRequest,
} from './api';
import { EXCEL_TYPE, PDF_TYPE, saveReportFile } from './download';
import { ReportPreview } from './ReportPreview';

/**
 * Reports (D-029): pick a report and a period, preview it, download it as a PDF or Excel.
 *
 * THE PREVIEWED REPORT LIVES IN THE ADDRESS (`?type=&from=&to=&bookedBy=`), as every screen's
 * filters do, so a reload or a shared link shows the same report. Days and a report type only, never
 * patient data.
 *
 * Appointments for this month preview when the page opens. Choosing a report, a quick period or
 * a date previews it at once, so there is no Preview button (2026-12-08). The quick period in use
 * is shown as chosen. A date only changes when a whole day is picked from the calendar or the
 * date is cleared, never per keystroke, so each change is one request at most. A period that
 * is not valid (an end before its start, a cleared date) says so and asks for nothing, and the
 * report last shown stays, with its download held until the period is valid again.
 *
 * THE FILE IS THE PREVIEWED REPORT. "Download PDF" and "Download Excel" ask for exactly the
 * type, period and "Booked by" on screen, so a file cannot be a different report from the one the person
 * checked. The PDF is laid out as the preview is. The Excel file gives every value a column of
 * its own, so it can be sorted and filtered.
 */

const LABELS: Readonly<Record<ReportKind, string>> = {
  patients: 'Patients',
  appointments: 'Appointments',
  calls: 'Call logs',
};

const isReportKind = (value: string | null): value is ReportKind =>
  REPORT_TYPES.some((type) => type === value);

/** A value of its own, because the dropdown greys an empty one out as if nothing were chosen. */
const EVERYONE = 'EVERYONE';

/** In the words of the report's own "Booking details" column. */
const BOOKED_BY_OPTIONS = [
  { value: EVERYONE, label: 'Everyone' },
  { value: 'VOICE_AGENT', label: 'AI receptionist' },
  { value: 'DASHBOARD', label: 'Clinic desk' },
];

const bookedByOf = (value: string | null): ReportBookedBy | undefined =>
  REPORT_BOOKED_BY.find((source) => source === value);

type Range = { readonly from: string; readonly to: string };

/** The quick periods, each as clinic-local days ending today or at the end of last month. */
const presets = (today: string): readonly { readonly label: string; readonly range: Range }[] => {
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  return [
    { label: 'Today', range: { from: today, to: today } },
    { label: 'Last 7 days', range: { from: addDays(today, -6), to: today } },
    { label: 'This month', range: { from: monthStart, to: today } },
    { label: 'Last month', range: { from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd } },
    { label: 'Last 30 days', range: { from: addDays(today, -29), to: today } },
  ];
};

/** The period the page opens on, and the one shown as chosen when nobody has clicked another. */
const OPENING_PERIOD = 'This month';

/**
 * The ONE quick period to show as chosen, or none when the dates are nobody's.
 *
 * Two can be the same days: on the 30th, "This month" and "Last 30 days" both run from the 1st,
 * and marking every match lit both. The one that was clicked wins.
 */
const chosenPeriod = (today: string, range: Range, clicked: string): string | undefined => {
  const same = presets(today).filter(
    (preset) => preset.range.from === range.from && preset.range.to === range.to,
  );
  return (same.find((preset) => preset.label === clicked) ?? same[0])?.label;
};

export const ReportsPage = () => {
  const { data: clinic, isLoading } = useClinic();

  if (isLoading) {
    return <PageSkeleton label="Loading reports" cards={2} />;
  }

  return <ReportsContent timeZone={clinic?.organisation.timezone ?? 'UTC'} />;
};

const ReportsContent = ({ timeZone }: { readonly timeZone: string }) => {
  const today = clinicToday(timeZone);
  const [params, setParams] = useSearchParams();

  const shownType = params.get('type');
  const shownFrom = params.get('from') ?? '';
  const shownTo = params.get('to') ?? '';
  const shownBookedBy = bookedByOf(params.get('bookedBy'));
  const shown: ReportRequest =
    isReportKind(shownType) && reportRangeSchema.safeParse({ from: shownFrom, to: shownTo }).success
      ? {
          type: shownType,
          from: shownFrom,
          to: shownTo,
          // Appointments alone are booked by somebody: the other reports refuse it.
          ...(shownType === 'appointments' && shownBookedBy !== undefined
            ? { bookedBy: shownBookedBy }
            : {}),
        }
      : { type: 'appointments', from: `${today.slice(0, 7)}-01`, to: today };

  const [type, setType] = useState<ReportKind>(shown.type);
  const [from, setFrom] = useState(shown.from);
  const [to, setTo] = useState(shown.to);
  /** Kept while another report is shown, so coming back to Appointments keeps the choice. */
  const [bookedBy, setBookedBy] = useState(shown.bookedBy);
  const [clicked, setClicked] = useState(OPENING_PERIOD);
  const [rangeError, setRangeError] = useState<string | undefined>(undefined);

  const report = useReportQuery(shown);
  const [fetchPdf, pdf] = useReportPdfMutation();
  const [fetchExcel, excel] = useReportExcelMutation();
  const toast = useToast();

  /** Shows the given report, or says what is wrong with its period. */
  const show = (
    next: { readonly type: ReportKind; readonly bookedBy: ReportBookedBy | undefined } & Range,
  ): void => {
    const parsed = reportRangeSchema.safeParse({ from: next.from, to: next.to });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0] === 'from' ? 'The start date' : 'The end date';
      setRangeError(issue === undefined ? 'Choose a valid period.' : `${field} ${issue.message}.`);
      return;
    }
    setRangeError(undefined);
    setParams(
      {
        type: next.type,
        from: next.from,
        to: next.to,
        ...(next.type === 'appointments' && next.bookedBy !== undefined
          ? { bookedBy: next.bookedBy }
          : {}),
      },
      { replace: true },
    );
  };

  const period = chosenPeriod(today, { from, to }, clicked);
  const draftDiffers =
    shown.type !== type ||
    shown.from !== from ||
    shown.to !== to ||
    (type === 'appointments' && shown.bookedBy !== bookedBy);

  const downloadPdf = async (): Promise<void> => {
    try {
      saveReportFile(await fetchPdf(shown).unwrap(), PDF_TYPE);
      toast.success('Report downloaded');
    } catch (error) {
      toast.error(errorMessage(error, 'The PDF could not be made. Try again.'));
    }
  };

  const downloadExcel = async (): Promise<void> => {
    try {
      saveReportFile(await fetchExcel(shown).unwrap(), EXCEL_TYPE);
      toast.success('Report downloaded');
    } catch (error) {
      toast.error(errorMessage(error, 'The Excel file could not be made. Try again.'));
    }
  };

  const cannotDownload = report.currentData === undefined || report.isError || draftDiffers;

  return (
    <div className="flex flex-col gap-5">
      {/*
       * On a wide screen the controls take two rows rather than three, so the report starts
       * higher: the report and the actions on the first, the period on the second. Only the
       * layout moves; the order in the page stays report, period, actions, so the keyboard
       * still follows the steps. A narrower screen keeps the one stacked column.
       */}
      <Card className="flex flex-col gap-5 xl:grid xl:grid-cols-[minmax(0,1fr)_auto] xl:gap-x-8">
        <div className="flex flex-col gap-2 xl:col-start-1 xl:row-start-1">
          <span className="font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]">
            Report
          </span>
          <div role="radiogroup" aria-label="Report" className="flex flex-wrap gap-2">
            {REPORT_TYPES.map((kind) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={type === kind}
                onClick={() => {
                  setType(kind);
                  show({ type: kind, from, to, bookedBy });
                }}
                className={cn(
                  'h-10 rounded-full border px-5 font-semibold text-sm transition-colors',
                  type === kind
                    ? 'border-accent bg-accent text-inverse shadow-accent'
                    : 'border-border-chrome bg-surface text-muted hover:border-border-strong hover:text-default',
                )}
              >
                {LABELS[kind]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3 xl:col-span-2 xl:row-start-2">
          <DateInput
            label="From"
            value={from}
            today={today}
            onChange={(value) => {
              setFrom(value);
              show({ type, from: value, to, bookedBy });
            }}
          />
          <DateInput
            label="To"
            value={to}
            today={today}
            min={from}
            onChange={(value) => {
              setTo(value);
              show({ type, from, to: value, bookedBy });
            }}
          />
          {type === 'appointments' && (
            <FilterSelect
              label="Booked by"
              value={bookedBy ?? EVERYONE}
              onChange={(value) => {
                const booker = bookedByOf(value);
                setBookedBy(booker);
                show({ type, from, to, bookedBy: booker });
              }}
              options={BOOKED_BY_OPTIONS}
            />
          )}
          <div className="flex flex-wrap gap-1.5" aria-label="Quick periods" role="group">
            {presets(today).map((preset) => {
              const chosen = preset.label === period;
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => {
                    setClicked(preset.label);
                    setFrom(preset.range.from);
                    setTo(preset.range.to);
                    show({ type, ...preset.range, bookedBy });
                  }}
                  className={cn(
                    'inline-flex h-10 items-center gap-1.5 rounded-full border px-3 font-semibold text-xs transition-colors',
                    chosen
                      ? 'border-accent bg-accent-surface text-accent'
                      : 'border-transparent text-muted hover:bg-surface-muted hover:text-default',
                  )}
                >
                  <CalendarRange size={14} aria-hidden="true" />
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {rangeError !== undefined && (
          <div className="xl:col-span-2">
            <Alert kind="danger">{rangeError}</Alert>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 xl:col-start-2 xl:row-start-1 xl:self-center xl:justify-end">
          <Button
            kind="secondary"
            disabled={cannotDownload}
            loading={pdf.isLoading}
            onClick={() => void downloadPdf()}
          >
            <Download size={16} aria-hidden="true" />
            Download PDF
          </Button>
          <Button
            kind="secondary"
            disabled={cannotDownload}
            loading={excel.isLoading}
            onClick={() => void downloadExcel()}
          >
            <FileSpreadsheet size={16} aria-hidden="true" />
            Download Excel
          </Button>
          <span
            className="text-muted text-xs xl:order-first xl:max-w-72 xl:text-right"
            role="status"
          >
            {draftDiffers
              ? 'Choose a valid period to update the report before downloading.'
              : report.currentData === undefined
                ? 'Downloads are available once the report loads.'
                : null}
          </span>
        </div>
      </Card>

      {report.isFetching && report.currentData === undefined ? (
        <TableSkeleton label="Loading the report" columns={8} rows={8} />
      ) : report.isError ? (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">{errorMessage(report.error, 'The report could not be made.')}</Alert>
          <Button kind="secondary" size="sm" onClick={() => void report.refetch()}>
            Try again
          </Button>
        </div>
      ) : report.currentData === undefined ? null : (
        <ReportPreview
          // A new report, or a fresh copy of it, starts again at its first page.
          key={`${report.currentData.type}:${report.currentData.from}:${report.currentData.to}:${report.currentData.generatedAt}`}
          report={report.currentData}
          timeZone={timeZone}
        />
      )}
    </div>
  );
};
