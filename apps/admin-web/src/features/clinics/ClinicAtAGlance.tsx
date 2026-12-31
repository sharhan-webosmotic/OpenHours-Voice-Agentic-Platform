import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { ClinicDetailView } from '@clinicai/api-client';
import { Card, CardHeader } from '../../components/ui/Card';
import { Fact, Facts } from '../../components/ui/Facts';
import type { AdminSection } from '@clinicai/shared';
import { useAllows } from '../../lib/useCan';
import { sectionPath, type SectionSlug } from './clinicSections';

/** The clinic's own details in a few lines, each one a way into the section that holds it. */
export const ClinicAtAGlance = ({ clinic }: { readonly clinic: ClinicDetailView }) => {
  const allows = useAllows();
  const { organisation, profile, hours, doctors, services } = clinic;
  const openDays = hours.filter((day) => day.segments.length > 0).length;
  const bookable = doctors.filter((doctor) => doctor.active).length;
  const offered = services.filter((service) => service.active).length;

  const lines: readonly {
    readonly area: AdminSection;
    readonly slug: SectionSlug;
    readonly label: string;
    readonly value: ReactNode;
  }[] = [
    { area: 'profile', slug: 'profile', label: 'City', value: profile?.city ?? 'Not recorded' },
    {
      area: 'hours',
      slug: 'hours',
      label: 'Open',
      value:
        organisation.openingHoursCollectedAt === null
          ? 'Not recorded'
          : `${String(openDays)} days a week`,
    },
    {
      area: 'doctors',
      slug: 'doctors',
      label: 'Doctors',
      value: bookable === 0 ? 'None yet' : bookable,
    },
    {
      area: 'services',
      slug: 'services',
      label: 'Services',
      value: offered === 0 ? 'None yet' : offered,
    },
  ];
  const readable = lines.filter(({ area }) => allows(area, 'read'));

  return readable.length === 0 ? null : (
    <Card>
      <CardHeader title="Clinic" />
      <Facts source="records">
        {readable.map(({ slug, label, value }) => (
          <Fact key={slug} label={label}>
            <Link
              to={sectionPath(organisation.id, slug)}
              className="-my-2.5 inline-flex min-h-10 min-w-10 items-center justify-end text-accent-strong hover:underline"
            >
              {value}
            </Link>
          </Fact>
        ))}
      </Facts>
    </Card>
  );
};
