import type { ReactNode } from 'react';
import { Eye } from 'lucide-react';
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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-border-chrome border-b px-6 max-sm:px-4 py-4">
        {section !== undefined && (
          <span
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-surface text-accent max-sm:hidden"
          >
            <section.Icon size={20} />
          </span>
        )}
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
          <h2 className="m-0 font-bold text-default text-lg tracking-[-0.3px]">{section?.title}</h2>
          <p className="m-0 max-w-5xl text-muted text-sm">{description}</p>
        </div>
        {!canWrite && (
          <p className="m-0 flex items-center gap-2 rounded-xl bg-surface-muted px-3 py-2 text-muted text-xs">
            <Eye size={14} aria-hidden="true" className="shrink-0" />
            You can see this section but not change it.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-5 px-6 max-sm:px-4 py-5">
        {missing.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-surface-muted px-4 py-3">
            <Badge kind="warning">{missing.length} still needed</Badge>
            <span className="text-default text-xs">{missing.join('. ')}</span>
          </div>
        )}
        {children}
      </div>

      {footer !== undefined && (
        <div className="flex flex-wrap items-center justify-end gap-3 border-border-chrome border-t px-6 max-sm:px-4 py-4">
          {footer}
        </div>
      )}
    </Card>
  );
};
