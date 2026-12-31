import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { buttonClasses, type ButtonKind, type ButtonSize } from './Button';

/** A link that looks like a button: it goes somewhere, so it is an anchor and not a button. */
export const ButtonLink = ({
  to,
  kind,
  size,
  children,
}: {
  readonly to: string;
  readonly kind?: ButtonKind | undefined;
  readonly size?: ButtonSize | undefined;
  readonly children: ReactNode;
}) => (
  <Link to={to} className={buttonClasses(kind, size)}>
    {children}
  </Link>
);
