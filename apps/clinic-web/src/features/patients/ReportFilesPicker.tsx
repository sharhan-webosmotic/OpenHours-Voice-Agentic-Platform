import { useId } from 'react';
import { FileText, Image as ImageIcon, Upload, X } from 'lucide-react';
import { PATIENT_REPORTS_PER_SELECTION } from '@clinicai/shared';
import { cn } from '../../components/ui/cn';
import { ACCEPTED_REPORT_TYPES, addReportFiles, readableSize } from './reportFiles';

/**
 * Previous medical reports to attach to a new patient: a dashed drop area, as the
 * prescription picker draws it, that takes several files.
 *
 * The real input is visually hidden but kept in the tab order and named by the label, so a
 * keyboard and a screen reader reach it exactly as the browser's own control. The chosen
 * files are listed under it, each with a button to take it off again.
 */
export const ReportFilesPicker = ({
  files,
  disabled,
  error,
  onChange,
  onProblem,
}: {
  readonly files: readonly File[];
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly onChange: (files: readonly File[]) => void;
  /** Why some chosen files were left out, or undefined when all were taken. */
  readonly onProblem: (problem: string | undefined) => void;
}) => {
  const id = useId();
  const labelId = `${id}-label`;
  const errorId = `${id}-error`;
  const full = files.length >= PATIENT_REPORTS_PER_SELECTION;
  const locked = disabled || full;

  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="font-semibold text-default text-xs">
        Previous reports
      </span>

      <input
        id={id}
        type="file"
        multiple
        accept={ACCEPTED_REPORT_TYPES}
        disabled={locked}
        aria-labelledby={labelId}
        aria-describedby={error === undefined ? undefined : errorId}
        aria-invalid={error === undefined ? undefined : true}
        className="peer sr-only"
        onChange={(event) => {
          const chosen = Array.from(event.target.files ?? []);
          // Cleared, so choosing the same file again after removing it still fires a change.
          event.target.value = '';
          const result = addReportFiles(files, chosen);
          onChange(result.files);
          onProblem(result.problem);
        }}
      />

      <label
        htmlFor={id}
        className={cn(
          'flex items-center gap-3 rounded-2xl border border-dashed bg-surface px-4 py-3.5',
          'peer-focus-visible:outline-2 peer-focus-visible:outline-accent peer-focus-visible:outline-offset-2',
          locked ? 'cursor-default opacity-80' : 'cursor-pointer hover:border-accent',
          error === undefined ? 'border-border' : 'border-danger',
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-surface text-accent"
        >
          <Upload size={18} />
        </span>

        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold text-default text-sm">
            {full ? 'Report limit reached' : 'Add photos or PDFs'}
          </span>
          <span className="text-muted text-xs">
            Optional. Up to {PATIENT_REPORTS_PER_SELECTION} files, each a JPEG, PNG or PDF up to 10
            MB.
          </span>
        </span>

        {!locked && <span className="shrink-0 font-semibold text-accent text-xs">Browse</span>}
      </label>

      {files.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Chosen reports">
          {files.map((file, index) => {
            const Glyph = file.type === 'application/pdf' ? FileText : ImageIcon;
            return (
              <li
                // A file has no id, and two chosen files may share a name.
                key={`${file.name}-${String(file.size)}-${String(index)}`}
                className="flex items-center gap-2.5 rounded-xl bg-surface-muted px-3 py-2"
              >
                <Glyph size={16} aria-hidden="true" className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate text-default text-sm">{file.name}</span>
                <span className="shrink-0 text-muted text-xs">{readableSize(file.size)}</span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`Remove ${file.name}`}
                  onClick={() => {
                    onChange(files.filter((_, at) => at !== index));
                    onProblem(undefined);
                  }}
                  className="grid size-7 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-default disabled:opacity-50"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {error !== undefined && (
        <small id={errorId} role="alert" className="text-danger text-xs">
          {error}
        </small>
      )}
    </div>
  );
};
