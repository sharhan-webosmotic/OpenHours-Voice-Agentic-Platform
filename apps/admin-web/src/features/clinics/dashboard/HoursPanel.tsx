import { clinicHoursSchema } from '@clinicai/shared';
import type { ClinicDetailView } from '@clinicai/api-client';
import { Alert } from '../../../components/ui/Alert';
import { useReplaceHoursMutation } from '../../../lib/clinicDashboardApi';
import { errorMessage } from '../useClinics';
import { SettingsCard } from './SettingsCard';
import { WeeklyHoursEditor } from './WeeklyHoursEditor';
import { WeekOverview } from './WeekOverview';

/** The clinic's opening hours, with the editor of the clinic's own page. */
export const HoursPanel = ({
  clinic,
  canWrite,
}: {
  readonly clinic: ClinicDetailView;
  readonly canWrite: boolean;
}) => {
  const [replaceHours, saving] = useReplaceHoursMutation();

  return (
    <SettingsCard
      slug="hours"
      description="When the clinic takes appointments. Every slot the agent and the desk can offer is calculated from these, each doctor's own hours and the booking preferences."
      canWrite={canWrite}
      // The warning below says what is missing, and what it stops.
      missing={[]}
    >
      {clinic.organisation.openingHoursCollectedAt === null && (
        <Alert kind="warning">
          Nobody has confirmed this clinic&apos;s opening hours yet, so the agent will not state any
          and no slots can be offered. Save the week below to confirm them.
        </Alert>
      )}
      {canWrite ? (
        <WeeklyHoursEditor
          week={clinic.hours}
          saving={saving.isLoading}
          noun="The clinic"
          savedMessage="Opening hours saved"
          onSave={async (week) => {
            const parsed = clinicHoursSchema.safeParse({
              days: week.map(({ weekday, segments }) => ({ weekday, segments: [...segments] })),
            });
            if (!parsed.success) {
              return parsed.error.issues.map((issue) => issue.message).join(' ');
            }
            try {
              await replaceHours({ clinicId: clinic.organisation.id, input: parsed.data }).unwrap();
              return undefined;
            } catch (caught) {
              return errorMessage(caught, 'The opening hours were not saved.');
            }
          }}
        />
      ) : (
        <WeekOverview week={clinic.hours} />
      )}
    </SettingsCard>
  );
};
