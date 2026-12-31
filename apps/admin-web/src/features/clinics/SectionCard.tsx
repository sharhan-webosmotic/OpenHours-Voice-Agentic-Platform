import type { ReactNode } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { LeaveGuard } from '../../components/ui/LeaveGuard';
import { SourceFlag, type Source } from '../../components/ui/SourceFlag';
import { cn } from '../../components/ui/cn';
import { Badge } from '../../components/ui/Table';

/**
 * One section of a clinic, with the parts every section needs and would otherwise forget:
 * its heading, what it still needs, a read-only state, and for a form the save bar and the
 * warning before unsaved work is lost.
 *
 * READ-ONLY IS A FIRST-CLASS STATE, not a disabled form. An internal admin may have been
 * given a section to read and not to change. Rendering the form with a dead button
 * would invite them to type into it and lose the work; saying so up front does not. Hiding the
 * control is cosmetic either way: the API refuses the write.
 *
 * SAVE STAYS PRESSABLE WITH NOTHING CHANGED, because saving can itself be the answer: opening
 * hours saved with every day closed records that the clinic was asked.
 */

export type SectionForm = {
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly error: string | undefined;
  readonly submit: () => void;
  readonly discard: () => void;
  /** The button's words, where saving means something narrower, such as keeping a draft. */
  readonly saveLabel?: string | undefined;
  /** Something else leaving would lose, asked about ahead of unsaved edits: a shown secret. */
  readonly holding?: { readonly title: string; readonly body: string } | undefined;
};

/** Stays in view only while there is something to save, so that it never covers a page being read. */
const SaveBar = ({ form }: { readonly form: SectionForm }) => (
  <div
    className={cn(
      '-mx-6 mt-6 -mb-6 max-sm:-mx-4 max-sm:-mb-4 flex flex-col gap-3 rounded-b-card border-border-chrome border-t bg-surface px-6 py-4 max-sm:px-4',
      (form.dirty || form.error !== undefined) && 'sticky bottom-0',
    )}
  >
    {/* Beside the button that caused it: at the top of a long form it would be off screen. */}
    {form.error !== undefined && <Alert kind="danger">{form.error}</Alert>}
    <div className="flex flex-wrap items-center justify-end gap-2.5">
      <span aria-live="polite" className="mr-auto text-muted text-xs">
        {form.dirty ? 'You have unsaved changes' : ''}
      </span>
      {form.dirty && (
        <Button kind="secondary" disabled={form.saving} onClick={form.discard}>
          Discard
        </Button>
      )}
      <Button type="submit" kind={form.dirty ? 'primary' : 'secondary'} loading={form.saving}>
        {form.saveLabel ?? 'Save changes'}
      </Button>
    </div>
  </div>
);

export const SectionCard = ({
  title,
  description,
  source,
  missing = [],
  canWrite,
  form,
  wide = false,
  aside,
  children,
}: {
  readonly title: string;
  readonly description: string;
  /** Where what is shown comes from, when all of it comes from one place. */
  readonly source?: Source | undefined;
  /** What this section still needs before go-live, in words. */
  readonly missing?: readonly string[] | undefined;
  readonly canWrite: boolean;
  /** Omitted for a section that saves through its own controls, such as services. */
  readonly form?: SectionForm | undefined;
  /** For a form of many short fields: its heading goes above them, and they get the whole card. */
  readonly wide?: boolean | undefined;
  /** The section's own action, beside its heading. */
  readonly aside?: ReactNode | undefined;
  readonly children: ReactNode;
}) => {
  const heading = (
    <div className="flex items-start justify-between gap-4 max-sm:flex-col">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className="m-0 font-semibold text-default text-md">{title}</h2>
          {source !== undefined && <SourceFlag source={source} />}
        </div>
        <p className={cn('m-0 text-muted text-sm leading-relaxed', !wide && 'max-w-prose')}>
          {description}
        </p>
      </div>
      {aside !== undefined && <div className="shrink-0">{aside}</div>}
    </div>
  );

  const body = (
    <div className="flex min-w-0 flex-col gap-5">
      {!canWrite && <Alert kind="info">You can see this section but not change it.</Alert>}
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-surface-muted px-4 py-3">
          <Badge kind="warning">{missing.length} still needed</Badge>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-default text-xs">
            {missing.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </div>
      )}
      {children}
    </div>
  );

  if (form === undefined) {
    return (
      <Card className="flex flex-col gap-5">
        {heading}
        {body}
      </Card>
    );
  }

  return (
    <Card>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          form.submit();
        }}
        noValidate
        className="@container"
      >
        {/* The heading beside the fields where there is room: a field as wide as the page is hard
            to read back. A container query, because the team's card is narrower than a clinic's. */}
        <div
          className={cn(
            'grid gap-x-12 gap-y-6',
            !wide && '@5xl:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]',
          )}
        >
          {heading}
          {body}
        </div>
        {canWrite && <SaveBar form={form} />}
        <LeaveGuard
          when={canWrite && (form.dirty || form.holding !== undefined)}
          title={form.holding?.title ?? 'Leave without saving?'}
          body={
            form.holding?.body ??
            `Your changes to ${title.toLowerCase()} have not been saved, and leaving will lose them.`
          }
        />
      </form>
    </Card>
  );
};
