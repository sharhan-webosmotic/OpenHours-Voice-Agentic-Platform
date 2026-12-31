import { CallPreview } from './CallPreview';
import { DoctorLines } from './DoctorLines';
import { answersOf } from './sampleCall';
import { ServiceLines } from './ServiceLines';
import { StepCard, type StepProps } from './StepCard';
import { useDoctorLine } from './useDoctorLine';
import { paiseOf, useServiceLine } from './useServiceLine';
import { useStepSave } from './useStepSave';
import { WithPreview } from './WithPreview';

/**
 * Who patients see and what for, added one line at a time.
 *
 * EACH LINE IS SAVED AS IT IS ADDED, so a long list is never lost to one bad entry. A line typed
 * and not added is added by the main button: nobody should lose a doctor to a missed press.
 */
export const OfferStep = ({ clinic, flow }: StepProps) => {
  const doctor = useDoctorLine(clinic);
  const service = useServiceLine(clinic.organisation.id);
  const { saving, error, save } = useStepSave(flow);
  const saved = answersOf(clinic);
  const doctorName = doctor.draft.fullName.trim();
  const serviceName = service.draft.name.trim();
  const durationMinutes = Number(service.draft.minutes);
  const priceMinor = paiseOf(service.draft.rupees);

  const onSave = (): Promise<void> =>
    save(async () => {
      const added =
        (!doctor.typed || (await doctor.add())) && (!service.typed || (await service.add()));
      return added ? undefined : 'One line above needs something before it can be added.';
    });

  return (
    <WithPreview
      preview={
        <CallPreview
          answers={{
            ...saved,
            doctor: doctorName === '' ? saved.doctor : doctorName,
            service:
              serviceName === '' || !(durationMinutes >= 5)
                ? saved.service
                : {
                    name: serviceName,
                    durationMinutes,
                    priceMinor: Number.isNaN(priceMinor) ? null : priceMinor,
                  },
          }}
        />
      }
    >
      <StepCard
        title="Who do patients see, and what for?"
        help="Add them one at a time. A new doctor starts with the clinic's opening hours and every service."
        flow={flow}
        unsaved={doctor.typed || service.typed}
        saving={saving}
        error={error}
        onSave={onSave}
      >
        <DoctorLines clinic={clinic} line={doctor} />
        <ServiceLines clinic={clinic} line={service} />
      </StepCard>
    </WithPreview>
  );
};
