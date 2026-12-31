import type { ReactNode } from 'react';
import type { AdminAction, AdminSection } from '@clinicai/shared';
import { useCan } from '../lib/useCan';

/**
 * Renders a page only if the person may read it, and explains itself when they may not.
 *
 * NOT A SECURITY BOUNDARY, and the component is named for what it does rather than what it
 * protects. A user who types a hidden path reaches a page whose every data call the API refuses;
 * this turns that from a screen of failed requests into a sentence. The control is the
 * check in the API's service layer.
 *
 * It exists because a menu that hides items is not enough on its own: the path is still typeable,
 * still bookmarkable, and still in the history of a person whose access was narrowed.
 */
export const RequirePermission = ({
  section,
  action = 'read',
  children,
  fallback,
}: {
  readonly section: AdminSection;
  readonly action?: AdminAction | undefined;
  readonly children: ReactNode;
  readonly fallback: ReactNode;
}) => (useCan(section, action) ? <>{children}</> : <>{fallback}</>);
