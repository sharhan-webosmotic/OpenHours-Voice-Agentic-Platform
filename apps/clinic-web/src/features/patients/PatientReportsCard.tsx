import { useId, useState } from 'react';
import { FileText, Image as ImageIcon, Upload } from 'lucide-react';
import type { PatientReport } from '@clinicai/api-client';
import { PATIENT_REPORTS_PER_SELECTION } from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { DocumentViewer, documentKind } from '../../components/document-viewer/DocumentViewer';
import { Card, CardHeader } from '../../components/ui/Card';
import { ListSkeleton } from '../../components/ui/Skeleton';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { formatDate } from '../../lib/clinicTime';
import { useCan } from '../../lib/useCan';
import { usePatientReportFileUrlMutation, usePatientReportsQuery } from './api';
import {
  ACCEPTED_REPORT_TYPES,
  addReportFiles,
  readableSize,
  useReportUploads,
} from './reportFiles';

/**
 * The profile's previous medical reports (D-028): the list, a way to open each, and a way to
 * add more. Opened as a prescription is, in the document viewer, from a link that expires in
 * minutes and is fetched at the click, so it is never stale and never cached.
 *
 * Rendered only for a role that may read reports; the upload button only for one that may
 * add them. Both are cosmetic, and the API answers the same way whatever this shows.
 */

const kindLabel = (report: PatientReport): string =>
  report.contentType === 'application/pdf' ? 'PDF report' : 'Photo report';

const ReportRow = ({
  report,
  timeZone,
  opening,
  onOpen,
}: {
  readonly report: PatientReport;
  readonly timeZone: string;
  readonly opening: boolean;
  readonly onOpen: () => void;
}) => {
  const Glyph = report.contentType === 'application/pdf' ? FileText : ImageIcon;
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-surface-muted px-4 py-3">
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-surface text-accent"
      >
        <Glyph size={18} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-semibold text-default text-sm">{kindLabel(report)}</span>
        <span className="truncate text-muted text-xs">
          Added {formatDate(report.createdAt, timeZone)}
          {report.uploadedBy === null ? '' : ` by ${report.uploadedBy}`} ·{' '}
          {readableSize(report.sizeBytes)}
        </span>
      </span>
      <Button kind="secondary" size="sm" loading={opening} onClick={onOpen}>
        View
      </Button>
    </li>
  );
};

export const PatientReportsCard = ({
  patientId,
  timeZone,
}: {
  readonly patientId: string;
  readonly timeZone: string;
}) => {
  const inputId = useId();
  const canUpload = useCan('prescriptions', 'write');
  const reports = usePatientReportsQuery(patientId);
  const [mintFileUrl] = usePatientReportFileUrlMutation();
  const { uploadAll, progress } = useReportUploads();
  const [openingId, setOpeningId] = useState<string | undefined>(undefined);
  const [viewing, setViewing] = useState<{
    readonly report: PatientReport;
    readonly url: string;
  }>();
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const toast = useToast();

  const open = async (report: PatientReport): Promise<void> => {
    setProblem(undefined);
    setOpeningId(report.id);
    try {
      const { url } = await mintFileUrl(report.id).unwrap();
      setViewing({ report, url });
    } catch (error) {
      toast.error(errorMessage(error, 'The report could not be opened. Try again.'));
    } finally {
      setOpeningId(undefined);
    }
  };

  const upload = async (chosen: readonly File[]): Promise<void> => {
    setProblem(undefined);
    const { files, problem: rejected } = addReportFiles([], chosen);

    if (files.length === 0) {
      setProblem(rejected);
      return;
    }

    const outcome = await uploadAll(patientId, files);
    const sent = files.length - outcome.failed.length;
    if (sent > 0) {
      toast.success(`${String(sent)} report${sent === 1 ? '' : 's'} uploaded`);
    }
    if (outcome.failed.length > 0) {
      toast.error(
        `${String(outcome.failed.length)} could not be uploaded. ${outcome.problem ?? ''}`.trim(),
      );
    }
    // A file refused before sending (wrong type, too large) stays beside the upload control.
    setProblem(rejected);
  };

  const items = reports.data?.items ?? [];

  return (
    <Card className="flex flex-col gap-4">
      <CardHeader
        title="Previous reports"
        description={
          canUpload
            ? `Earlier test results and records the patient brought. JPEG, PNG or PDF, up to 10 MB each, ${String(PATIENT_REPORTS_PER_SELECTION)} at a time.`
            : 'Earlier test results and records the patient brought.'
        }
        aside={
          canUpload && (
            <>
              <input
                id={inputId}
                type="file"
                multiple
                accept={ACCEPTED_REPORT_TYPES}
                disabled={progress !== undefined}
                className="peer sr-only"
                onChange={(event) => {
                  const chosen = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  void upload(chosen);
                }}
              />
              <label
                htmlFor={inputId}
                className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border-chrome bg-surface px-4 font-semibold text-default text-sm hover:border-accent peer-focus-visible:outline-2 peer-focus-visible:outline-accent peer-focus-visible:outline-offset-2 peer-disabled:cursor-default peer-disabled:opacity-60"
              >
                <Upload size={16} aria-hidden="true" />
                Upload reports
              </label>
            </>
          )
        }
      />

      {progress !== undefined && (
        <p role="status" className="m-0 text-muted text-sm">
          Uploading report {progress.done + 1} of {progress.total}…
        </p>
      )}
      {problem !== undefined && <Alert kind="danger">{problem}</Alert>}

      {reports.isLoading ? (
        <ListSkeleton label="Loading the reports" rows={2} />
      ) : reports.isError ? (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">
            {errorMessage(reports.error, 'The reports could not be loaded.')}
          </Alert>
          <Button kind="secondary" size="sm" onClick={() => void reports.refetch()}>
            Try again
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="m-0 text-muted text-sm">
          No previous reports yet.
          {canUpload && ' Upload photos or PDFs of earlier test results here.'}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Previous reports">
          {items.map((report) => (
            <ReportRow
              key={report.id}
              report={report}
              timeZone={timeZone}
              opening={openingId === report.id}
              onOpen={() => void open(report)}
            />
          ))}
        </ul>
      )}

      {viewing !== undefined && (
        <DocumentViewer
          url={viewing.url}
          kind={documentKind(viewing.report.contentType)}
          title={kindLabel(viewing.report)}
          subtitle={
            <span className="text-muted text-xs">
              Added {formatDate(viewing.report.createdAt, timeZone)}
            </span>
          }
          onClose={() => {
            setViewing(undefined);
          }}
        />
      )}
    </Card>
  );
};
