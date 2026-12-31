import type { ClinicDetailView, DayHoursView } from '@clinicai/api-client';
import { durationText, rupeesText } from '../../../lib/amounts';
import { hoursText } from './weekRows';

/** The answers a caller would be given, from what is saved and what is being typed. */
export type CallAnswers = {
  readonly greeting: string;
  readonly address: string;
  readonly city: string;
  readonly week: readonly DayHoursView[];
  readonly service:
    | {
        readonly name: string;
        readonly durationMinutes: number;
        readonly priceMinor: number | null;
      }
    | undefined;
  readonly doctor: string | undefined;
};

export type CallLine = {
  /** Empty for the greeting, which nobody asks for. */
  readonly caller: string;
  /** Undefined when the agent has nothing to answer with yet. */
  readonly agent: string | undefined;
  readonly needs: string;
};

export const answersOf = (clinic: ClinicDetailView): CallAnswers => ({
  greeting: clinic.agentProfile?.greeting ?? '',
  address: clinic.profile?.addressLine1 ?? '',
  city: clinic.profile?.city ?? '',
  week: clinic.hours,
  service: clinic.services.find(({ active, bookable }) => active && bookable),
  doctor: clinic.doctors.find(({ active }) => active)?.fullName,
});

const known = (text: string): string | undefined => (text.trim() === '' ? undefined : text.trim());

export const callLines = ({
  greeting,
  address,
  city,
  week,
  service,
  doctor,
}: CallAnswers): readonly CallLine[] => {
  const open = hoursText(week);
  const street = known(address);
  const town = known(city);

  return [
    { caller: '', agent: known(greeting), needs: 'a greeting' },
    {
      caller: 'Where is the clinic?',
      agent: street && town && `We are at ${street}, ${town}.`,
      needs: 'the address',
    },
    {
      caller: 'When are you open?',
      agent: open === '' ? undefined : `We are open ${open}`,
      needs: 'the opening hours',
    },
    {
      caller:
        service === undefined ? 'What do you charge?' : `What do you charge for ${service.name}?`,
      agent:
        service &&
        (service.priceMinor === null
          ? `It takes ${durationText(service.durationMinutes)}.`
          : `It is ${rupeesText(service.priceMinor)}, and takes ${durationText(service.durationMinutes)}.`),
      needs: 'a service',
    },
    {
      caller: doctor === undefined ? 'Can I see a doctor?' : `Can I see ${doctor}?`,
      agent: doctor === undefined ? undefined : 'Yes. Which day suits you?',
      needs: 'a doctor',
    },
  ];
};
