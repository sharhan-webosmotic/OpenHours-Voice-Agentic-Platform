import { useState } from 'react';
import type { ClinicDetailView, ServiceView } from '@clinicai/api-client';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../components/ui/Field';
import { durationText, rupeesText } from '../../../lib/amounts';
import { ServiceForm } from '../dashboard/ServiceForm';
import { Chip } from './Chip';
import { SavedLine } from './SavedLine';
import type { useServiceLine } from './useServiceLine';

const COMMON = [
  { name: 'Consultation', minutes: '15' },
  { name: 'Follow-up visit', minutes: '10' },
  { name: 'Health check', minutes: '30' },
  { name: 'Vaccination', minutes: '10' },
] as const;

const detailOf = ({ durationMinutes, priceMinor, priceAtVisit }: ServiceView): string => {
  const price = priceAtVisit
    ? 'priced at the visit'
    : priceMinor === null
      ? 'no price'
      : rupeesText(priceMinor);
  return `${durationText(durationMinutes)}, ${price}`;
};

export const ServiceLines = ({
  clinic,
  line,
}: {
  readonly clinic: ClinicDetailView;
  readonly line: ReturnType<typeof useServiceLine>;
}) => {
  const [editing, setEditing] = useState<ServiceView>();
  const services = clinic.services.filter(({ active }) => active);
  const common = COMMON.filter(({ name }) => !services.some((service) => service.name === name));

  return (
    <section aria-label="Services" className="flex flex-col gap-3">
      <h3 className="m-0 font-semibold text-default text-sm">Services</h3>
      {services.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {services.map((service) => (
            <SavedLine
              key={service.id}
              name={service.name}
              detail={detailOf(service)}
              onEdit={() => {
                setEditing(service);
              }}
            />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {common.map(({ name, minutes }) => (
          <Chip
            key={name}
            onClick={() => {
              line.change({ name, minutes });
            }}
          >
            {name}
          </Chip>
        ))}
      </div>
      <form
        noValidate
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_96px_112px_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          void line.add();
        }}
      >
        <Field
          label="Service"
          maxLength={200}
          value={line.draft.name}
          onChange={(event) => {
            line.change({ name: event.target.value });
          }}
        />
        <Field
          label="Minutes"
          inputMode="numeric"
          value={line.draft.minutes}
          onChange={(event) => {
            line.change({ minutes: event.target.value });
          }}
        />
        <Field
          label="Price in ₹"
          inputMode="decimal"
          value={line.draft.rupees}
          onChange={(event) => {
            line.change({ rupees: event.target.value });
          }}
        />
        <Button type="submit" kind="secondary" loading={line.busy}>
          Add service
        </Button>
      </form>
      {line.problem !== undefined && (
        <p role="alert" className="m-0 text-danger text-xs">
          {line.problem}
        </p>
      )}
      {editing !== undefined && (
        <ServiceForm
          clinicId={clinic.organisation.id}
          service={editing}
          doctors={clinic.doctors}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
    </section>
  );
};
