import type { ReactNode } from 'react';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Overlay } from '../../../components/ui/Overlay';

/** A short form in a dialog, for adding one thing: an owner, a number, a copy. */
export const AddDialog = ({
  title,
  submitLabel,
  saving,
  error,
  onSubmit,
  onClose,
  children,
}: {
  readonly title: string;
  readonly submitLabel: string;
  readonly saving: boolean;
  readonly error: string | undefined;
  readonly onSubmit: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) => (
  <Overlay
    title={title}
    onClose={onClose}
    footer={
      <>
        <Button kind="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button loading={saving} onClick={onSubmit}>
          {submitLabel}
        </Button>
      </>
    }
  >
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {error !== undefined && <Alert kind="danger">{error}</Alert>}
      {children}
      {/* Lets Enter submit: the visible button is in the footer, outside the form. */}
      <button type="submit" hidden disabled={saving} />
    </form>
  </Overlay>
);
