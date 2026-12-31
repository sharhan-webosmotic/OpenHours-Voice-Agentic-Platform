import { Link } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { toProblemDetails } from './useClinics';

/** A clinic that could not be shown, and what to do about it. */
export const ClinicUnavailable = ({
  error,
  onRetry,
}: {
  readonly error: unknown;
  readonly onRetry: () => void;
}) => {
  /**
   * A 404 is the ordinary answer for an id that does not exist AND for a clinic this
   * principal cannot reach, which is root CLAUDE.md rule 7: a 403 would confirm the
   * clinic exists. So the message says "not found" without speculating about why.
   */
  const problem = toProblemDetails(error);
  const notFound = problem?.status === 404;

  return (
    <div className="flex flex-col items-start gap-4">
      <Alert kind="danger">
        {notFound
          ? 'That clinic was not found.'
          : (problem?.detail ?? problem?.title ?? 'The clinic could not be loaded.')}
      </Alert>
      <div className="flex items-center gap-4">
        {!notFound && (
          <Button kind="secondary" onClick={onRetry}>
            Try again
          </Button>
        )}
        <Link
          to="/clinics"
          className="inline-flex min-h-10 items-center font-semibold text-accent text-sm hover:underline"
        >
          Back to the clinic list
        </Link>
      </div>
    </div>
  );
};
