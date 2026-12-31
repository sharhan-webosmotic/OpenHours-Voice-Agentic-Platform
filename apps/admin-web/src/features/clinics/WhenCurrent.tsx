import { useState, type ReactNode } from 'react';
import { PageSkeleton } from '../../components/ui/Skeleton';

/**
 * Holds a section back until the clinic it opens on is current.
 *
 * A section copies the clinic into its form once, when it opens. Opened in the moment between
 * a save and the re-read that follows, it would copy the answers from before the save and
 * offer them back as if they were stored. Once open it is never held back again, so a re-read
 * cannot take a form away from someone typing in it.
 */
export const WhenCurrent = ({
  refreshing,
  children,
}: {
  readonly refreshing: boolean;
  readonly children: ReactNode;
}) => {
  const [opened, setOpened] = useState(!refreshing);

  if (!opened && !refreshing) {
    setOpened(true);
  }

  return opened ? children : <PageSkeleton label="Loading the section" cards={1} />;
};
