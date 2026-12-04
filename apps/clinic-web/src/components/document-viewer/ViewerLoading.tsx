import { Spinner } from '../ui/Spinner';

/** The wait while a file downloads, announced once by its region rather than by the spinner. */
export const ViewerLoading = () => (
  <div role="status" className="grid h-full min-h-40 place-items-center text-muted text-sm">
    <span className="flex items-center gap-2">
      <Spinner />
      Loading the file
    </span>
  </div>
);
