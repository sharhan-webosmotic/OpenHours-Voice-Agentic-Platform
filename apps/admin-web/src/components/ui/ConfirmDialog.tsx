import type { ReactNode } from 'react';
import { Button } from './Button';
import { Overlay } from './Overlay';

/**
 * Asks before something that is hard to undo, and says what it will do.
 *
 * The safe answer comes first in the footer and the action is named ("Suspend clinic"), never
 * "OK", so the buttons can be read on their own.
 */
export const ConfirmDialog = ({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  busy = false,
  onConfirm,
  onCancel,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string | undefined;
  readonly busy?: boolean | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) => (
  <Overlay
    title={title}
    size="compact"
    onClose={onCancel}
    footer={
      <>
        <Button kind="secondary" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button kind="danger" loading={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </>
    }
  >
    <div className="flex flex-col gap-3 text-muted text-sm leading-relaxed">{children}</div>
  </Overlay>
);
