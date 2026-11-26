import { useId } from 'react';
import { CheckCircle2, FileText, Upload } from 'lucide-react';
import { PRESCRIPTION_FILE_TYPES } from '@clinicai/shared';
import { cn } from '../../components/ui/cn';

/**
 * The prescription file picker: a dashed drop area, not the browser's own control.
 *
 * WHY NOT `Field`. A file input styled as a text box renders the browser's "Choose file / No
 * file chosen" squeezed into it, which read as broken. The real input is visually hidden but
 * kept in the tab order and named by the label, so a keyboard and a screen reader reach it
 * exactly as before; the visible area is its `<label>`, so a click anywhere on it opens the
 * picker, and on a phone that picker offers the camera.
 */

const ACCEPTED = PRESCRIPTION_FILE_TYPES.join(',');

/** "820 KB", "2.4 MB": what a person checks against the 10 MB limit. */
const readableSize = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${String(Math.max(1, Math.round(bytes / 1024)))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export const PrescriptionPicker = ({
  file,
  uploaded,
  disabled,
  error,
  onChoose,
}: {
  readonly file: File | undefined;
  /** The file is already on the server; only finishing the visit remains. */
  readonly uploaded: boolean;
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly onChoose: (file: File | undefined) => void;
}) => {
  const id = useId();
  const labelId = `${id}-label`;
  const errorId = `${id}-error`;
  const locked = disabled || uploaded;

  return (
    <div className="flex flex-col gap-1.5">
      <span id={labelId} className="font-semibold text-default text-xs">
        Prescription
      </span>

      <input
        id={id}
        type="file"
        accept={ACCEPTED}
        disabled={locked}
        aria-labelledby={labelId}
        aria-describedby={error === undefined ? undefined : errorId}
        aria-invalid={error === undefined ? undefined : true}
        className="peer sr-only"
        onChange={(event) => {
          onChoose(event.target.files?.[0]);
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
          {uploaded ? (
            <CheckCircle2 size={18} className="text-success" />
          ) : file === undefined ? (
            <Upload size={18} />
          ) : (
            <FileText size={18} />
          )}
        </span>

        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-semibold text-default text-sm">
            {file === undefined ? 'Choose a photo or PDF' : file.name}
          </span>
          <span className="text-muted text-xs">
            {uploaded
              ? 'Uploaded. Save the visit to finish.'
              : file === undefined
                ? 'Required. JPEG, PNG or PDF, up to 10 MB. On a phone you can take a photo.'
                : readableSize(file.size)}
          </span>
        </span>

        {!locked && (
          <span className="shrink-0 font-semibold text-accent text-xs">
            {file === undefined ? 'Browse' : 'Change'}
          </span>
        )}
      </label>

      {error !== undefined && (
        <small id={errorId} role="alert" className="text-danger text-xs">
          {error}
        </small>
      )}
    </div>
  );
};
