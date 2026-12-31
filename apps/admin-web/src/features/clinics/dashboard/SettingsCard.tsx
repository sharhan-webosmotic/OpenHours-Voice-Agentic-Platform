import type { ReactNode } from 'react';
import { Alert } from '../../../components/ui/Alert';
import { Card } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Table';
import { findSection, type SectionSlug } from '../clinicSections';

/** One section of Clinic settings, drawn as the clinic's own dashboard draws it. */
export const SettingsCard = ({
  slug,
  description,
  missing,
  canWrite,
  footer,
  children,
}: {
  /** Names the section, so its heading and icon are the ones on its tab. */
  readonly slug: SectionSlug;
  readonly description: string;
  readonly missing: readonly string[];
  readonly canWrite: boolean;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}) => {
  const section = findSection(slug);

  return (
    <Card padded={false} className="flex flex-col">
      <div className="flex items-start gap-4 border-border-chrome border-b px-6 py-5">
        {section !== undefined && (
          <span
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-surface text-accent max-sm:hidden"
          >
            <section.Icon size={20} />
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="m-0 font-bold text-default text-lg tracking-[-0.3px]">{section?.title}</h2>
          <p className="m-0 max-w-3xl text-muted text-sm">{description}</p>
        </div>
      </div>

      <div className="flex flex-col gap-6 px-6 py-6">
        {!canWrite && <Alert kind="info">You can see this section but not change it.</Alert>}
        {missing.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-surface-muted px-4 py-3">
            <Badge kind="warning">{missing.length} still needed</Badge>
            <span className="text-default text-xs">{missing.join('. ')}</span>
          </div>
        )}
        {children}
      </div>

      {footer !== undefined && (
        <div className="flex flex-wrap items-center justify-end gap-3 border-border-chrome border-t px-6 py-4">
          {footer}
        </div>
      )}
    </Card>
  );
};
