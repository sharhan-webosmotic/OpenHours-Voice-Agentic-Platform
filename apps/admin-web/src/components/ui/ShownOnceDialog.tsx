import { useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Overlay } from './Overlay';

/**
 * Something the platform cannot show twice, such as a temporary password (D-003, D-012).
 *
 * CLOSING ASKS FOR A TICK, because closing is the only way to lose it: it is stored as a hash and
 * no endpoint can read it back.
 */
export const ShownOnceDialog = ({
  title,
  tick,
  reminder,
  children,
  onClose,
}: {
  readonly title: string;
  /** What the person confirms they have done with it. */
  readonly tick: string;
  /** Shown when they try to close without the tick. */
  readonly reminder: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
}) => {
  const [ticked, setTicked] = useState(false);
  const [asked, setAsked] = useState(false);

  const close = (): void => {
    if (ticked) {
      onClose();
    } else {
      setAsked(true);
    }
  };

  return (
    <Overlay
      title={title}
      size="compact"
      onClose={close}
      footer={<Button onClick={close}>Done</Button>}
    >
      <div className="flex flex-col gap-4">
        {children}
        <label className="flex min-h-10 items-center gap-2.5 text-default text-sm">
          <input
            type="checkbox"
            className="size-4 accent-accent"
            checked={ticked}
            onChange={(event) => {
              setTicked(event.target.checked);
              setAsked(false);
            }}
          />
          {tick}
        </label>
        {asked && (
          <p role="alert" className="m-0 text-danger text-xs">
            {reminder}
          </p>
        )}
      </div>
    </Overlay>
  );
};
