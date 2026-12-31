import { Alert } from './Alert';
import { Button } from './Button';

/** The error state of a view that loads: what failed, and a way to try again. */
export const LoadFailed = ({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: () => void;
}) => (
  <div className="flex flex-col items-start gap-3">
    <Alert kind="danger">{message}</Alert>
    <Button kind="secondary" onClick={onRetry}>
      Try again
    </Button>
  </div>
);
