import { Link } from 'react-router';
import type { ClinicFigures } from '@clinicai/api-client';
import { useClinicFiguresQuery } from '../../lib/clinicRecordsApi';
import { Card, CardHeader } from '../../components/ui/Card';
import { SourceFlag } from '../../components/ui/SourceFlag';
import { sectionPath } from './clinicSections';

const FIGURES: readonly (readonly [key: Exclude<keyof ClinicFigures, 'range'>, label: string])[] = [
  ['callsAnswered', 'Calls answered by the AI'],
  ['bookedByAi', 'Booked by the AI'],
  ['visitsCompleted', 'Visits completed'],
  ['cancelled', 'Cancelled'],
];

/**
 * The clinic's last seven days in four numbers. Left out while loading, when it fails and for a
 * clinic with nothing yet: the Reports section says which, and offers another try.
 */
export const ClinicWeek = ({ clinicId }: { readonly clinicId: string }) => {
  const { currentData } = useClinicFiguresQuery({ clinicId, range: '7d' });

  if (currentData == null || FIGURES.every(([key]) => currentData[key] === 0)) {
    return null;
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            Last 7 days
            <SourceFlag source="records" />
          </span>
        }
        aside={
          <Link
            to={sectionPath(clinicId, 'reports')}
            className="-my-2.5 inline-flex min-h-10 items-center font-semibold text-accent-strong text-sm hover:underline"
          >
            All figures
          </Link>
        }
      />
      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
        {FIGURES.map(([key, label]) => (
          <div key={key} className="flex flex-col-reverse justify-end gap-1">
            <dt className="text-muted text-xs">{label}</dt>
            <dd className="m-0 font-bold text-2xl text-default tracking-[-0.6px]">
              {currentData[key]}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
};
