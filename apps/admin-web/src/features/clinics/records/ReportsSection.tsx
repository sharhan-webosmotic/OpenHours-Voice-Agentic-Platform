import { useState } from 'react';
import { FIGURE_RANGES, type ClinicFigures, type FigureRange } from '@clinicai/api-client';
import { useClinicFiguresQuery } from '../../../lib/clinicRecordsApi';
import { SelectField } from '../../../components/ui/Input';
import { LoadFailed } from '../../../components/ui/LoadFailed';
import { ListSkeleton } from '../../../components/ui/Skeleton';
import { SectionCard } from '../SectionCard';
import { toProblemDetails } from '../useClinics';

const FIGURES: readonly (readonly [key: Exclude<keyof ClinicFigures, 'range'>, label: string])[] = [
  ['callsAnswered', 'Calls answered by the AI'],
  ['bookedByAi', 'Booked by the AI'],
  ['bookedByStaff', 'Booked by the front desk'],
  ['visitsCompleted', 'Visits completed'],
  ['cancelled', 'Cancelled'],
  ['noShows', 'Not visited'],
  ['newPatients', 'New patients'],
];

const RANGE_WORDS: Readonly<Record<FigureRange, string>> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
};

/** How the clinic is doing, as totals. Money is the clinic's own (D-031), so it is not here. */
export const ReportsSection = ({ clinicId }: { readonly clinicId: string }) => {
  const [range, setRange] = useState<FigureRange>('7d');
  const { currentData, error, isError, refetch } = useClinicFiguresQuery(
    { clinicId, range },
    { refetchOnMountOrArgChange: true },
  );

  return (
    <SectionCard
      title="Reports"
      source="records"
      description="Totals only, with no patient names. Billing stays with the clinic."
      canWrite
    >
      <div className="w-full sm:w-44">
        <SelectField
          label="Period"
          value={range}
          options={FIGURE_RANGES.map((value) => ({ value, label: RANGE_WORDS[value] }))}
          onChange={(value) => {
            setRange(value === '30d' ? '30d' : '7d');
          }}
        />
      </div>
      {currentData === undefined && isError && (
        <LoadFailed
          message={toProblemDetails(error)?.detail ?? 'The report could not be loaded.'}
          onRetry={() => {
            void refetch();
          }}
        />
      )}
      {currentData === undefined && !isError && <ListSkeleton label="Loading the report" />}
      {currentData !== undefined && (
        <dl className="m-0 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {FIGURES.map(([key, label]) => (
            <div
              key={key}
              className="flex flex-col-reverse justify-end gap-1 rounded-xl bg-surface-muted p-4"
            >
              <dt className="text-muted text-xs">{label}</dt>
              <dd className="m-0 font-bold text-2xl text-default tracking-[-0.6px]">
                {currentData[key]}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </SectionCard>
  );
};
