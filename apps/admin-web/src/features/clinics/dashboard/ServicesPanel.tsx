import { useState } from 'react';
import type { ClinicDetailView, ServiceView } from '@clinicai/api-client';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Chip } from '../../../components/ui/Card';
import { EmptyState } from '../../../components/ui/EmptyState';
import { useToast } from '../../../components/ui/Toast';
import { useUpdateServiceMutation } from '../../../lib/clinicDashboardApi';
import { useRights } from '../../../lib/useCan';
import { errorMessage } from '../useClinics';
import { ServiceCard } from './ServiceCard';
import { ServiceForm } from './ServiceForm';

/**
 * What the clinic offers, as the cards on its own Services page.
 *
 * A service is switched off and never deleted, because past visits point at it.
 */
export const ServicesPanel = ({ clinic }: { readonly clinic: ClinicDetailView }) => {
  const { services, doctors, organisation } = clinic;
  const [updateService, updating] = useUpdateServiceMutation();
  const [editing, setEditing] = useState<ServiceView | 'new'>();
  const can = useRights('services');
  const toast = useToast();

  const toggle = async (service: ServiceView): Promise<void> => {
    try {
      await updateService({
        clinicId: organisation.id,
        serviceId: service.id,
        input: { active: !service.active },
      }).unwrap();
      toast.success(service.active ? 'Service deactivated' : 'Service activated');
    } catch (caught) {
      toast.error(errorMessage(caught, 'The service was not updated.'));
    }
  };

  const addButton = can.add ? (
    <Button
      onClick={() => {
        setEditing('new');
      }}
    >
      ＋ Add service
    </Button>
  ) : undefined;

  return (
    <>
      {/* The tab above already says it on screen. */}
      <h2 className="sr-only">Services</h2>
      {!can.any && (
        <div className="mb-5">
          <Alert kind="info">You can see this section but not change it.</Alert>
        </div>
      )}
      {services.length === 0 ? (
        <EmptyState
          title="No services yet"
          body="A service is what a patient books: its duration decides the slots the clinic can offer, so nothing can be booked until one exists."
          action={addButton}
        />
      ) : (
        <section aria-label="Services" className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="m-0 text-muted text-sm">
                What the AI receptionist and the front desk can book.
              </p>
              <Chip>
                {services.filter((service) => service.active).length} of {services.length} active
              </Chip>
            </div>
            {addButton}
          </div>

          <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
            {services.map((service, index) => (
              <li key={service.id}>
                <ServiceCard
                  service={service}
                  index={index}
                  canEdit={can.change}
                  canToggle={service.active ? can.remove : can.change}
                  busy={updating.isLoading}
                  onEdit={() => {
                    setEditing(service);
                  }}
                  onToggle={() => {
                    void toggle(service);
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing !== undefined && (
        <ServiceForm
          clinicId={organisation.id}
          service={editing === 'new' ? undefined : editing}
          doctors={doctors}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
    </>
  );
};
