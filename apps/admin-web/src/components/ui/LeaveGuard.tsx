import { useEffect } from 'react';
import { useBlocker } from 'react-router';
import { ConfirmDialog } from './ConfirmDialog';

/**
 * Asks before leaving a page that would lose something: unsaved edits, or a secret shown once.
 *
 * Covers links, the section menu, the browser's Back button, and closing or reloading the tab
 * (where the browser shows its own wording). Signing out is let through: the session is over
 * either way, and a question nobody can act on would only trap the person on a dead page.
 *
 * One per page, because the router holds a single blocker at a time.
 */
export const LeaveGuard = ({
  when,
  title,
  body,
}: {
  readonly when: boolean;
  readonly title: string;
  readonly body: string;
}) => {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      when &&
      nextLocation.pathname !== '/sign-in' &&
      currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!when) {
      return undefined;
    }
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [when]);

  if (blocker.state !== 'blocked') {
    return null;
  }

  return (
    <ConfirmDialog
      title={title}
      confirmLabel="Leave anyway"
      cancelLabel="Stay on this page"
      onConfirm={() => {
        blocker.proceed();
      }}
      onCancel={() => {
        blocker.reset();
      }}
    >
      <p className="m-0">{body}</p>
    </ConfirmDialog>
  );
};
