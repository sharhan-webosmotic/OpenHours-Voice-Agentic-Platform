import { Navigate, useParams } from 'react-router';
import type { ClinicDetailView } from '@clinicai/api-client';
import { PageSkeleton } from '../../components/ui/Skeleton';
import { Avatar } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Table';
import { useAllows } from '../../lib/useCan';
import { NoSectionAccess } from '../auth/NoSectionAccess';
import { ClinicOverview } from './ClinicOverview';
import { ClinicTabs } from './ClinicTabs';
import { ClinicUnavailable } from './ClinicUnavailable';
import { STATUS_BADGE } from './clinicLabels';
import { findSection, missingIn, sectionPath, type ClinicSection } from './clinicSections';
import { PromptPreviewSection } from './agent/PromptPreviewSection';
import { SarvamMappingSection } from './agent/SarvamMappingSection';
import { BookingPanel } from './dashboard/BookingPanel';
import { DoctorsPanel } from './dashboard/DoctorsPanel';
import { HoursPanel } from './dashboard/HoursPanel';
import { ProfilePanel } from './dashboard/ProfilePanel';
import { ServicesPanel } from './dashboard/ServicesPanel';
import { AppointmentsSection } from './records/AppointmentsSection';
import { CallsSection } from './records/CallsSection';
import { PatientsSection } from './records/PatientsSection';
import { ReportsSection } from './records/ReportsSection';
import { ActivitySection } from './sections/ActivitySection';
import { AgentProfileSection } from './sections/AgentProfileSection';
import { AiHoursSection } from './sections/AiHoursSection';
import { FaqsSection } from './sections/FaqsSection';
import { PeopleSection } from './sections/PeopleSection';
import { StatusSection } from './sections/StatusSection';
import { TelephonySection } from './sections/TelephonySection';
import { WeeklyReportSection } from './sections/WeeklyReportSection';
import { WhenCurrent } from './WhenCurrent';
import { useClinic } from './useClinics';

/**
 * One clinic: where it stands, and everything about it one section at a time.
 *
 * ONE SECTION AT A TIME, EACH WITH ITS OWN ADDRESS (2026-12-29), under a short row of tabs. What
 * the clinic sets on its own dashboard is shown with that dashboard's own screens
 * (`dashboard/`), so the two can be compared at a glance.
 *
 * ANY SECTION OPENS AT ANY TIME, and each one saves on its own, because configuration arrives
 * over several conversations and in no fixed order. `setup/` is a guided path over the same
 * sections for a clinic that is new.
 *
 * ACCESS IS ASKED PER SECTION, from what this person was given (D-050). `useAllows` is cosmetic: the
 * API checks the same sections in its service layer, and leaves out of the clinic what they do not
 * include.
 */

const SectionBody = ({
  clinic,
  section,
}: {
  readonly clinic: ClinicDetailView;
  readonly section: ClinicSection;
}) => {
  const allows = useAllows();
  const { id: clinicId, name, timezone: timeZone } = clinic.organisation;
  const missing = missingIn(clinic.readiness, section);
  // Connecting an agent and changing a connected one are two permissions. The first save mints the
  // tool secret, so a clinic without one has nothing connected yet.
  const saving =
    section.slug === 'agent' && clinic.sarvamMapping?.toolSecretSet !== true ? 'write' : 'update';
  const props = { clinic, canWrite: allows(section.area, saving), missing };

  if (!allows(section.area, 'read')) {
    return <NoSectionAccess />;
  }

  switch (section.slug) {
    case 'agent':
      return <SarvamMappingSection {...props} />;
    case 'prompt':
      return <PromptPreviewSection organisationId={clinicId} />;
    case 'greeting':
      return <AgentProfileSection {...props} />;
    case 'answers':
      return <FaqsSection clinic={clinic} canWrite={props.canWrite} />;
    case 'recording':
      return <TelephonySection {...props} />;
    case 'appointments':
      return <AppointmentsSection clinicId={clinicId} timeZone={timeZone} />;
    case 'patients':
      return <PatientsSection clinicId={clinicId} timeZone={timeZone} />;
    case 'calls':
      return <CallsSection clinicId={clinicId} timeZone={timeZone} />;
    case 'reports':
      return <ReportsSection clinicId={clinicId} />;
    case 'services':
      return <ServicesPanel clinic={clinic} />;
    case 'profile':
      return <ProfilePanel {...props} />;
    case 'hours':
      return <HoursPanel clinic={clinic} canWrite={props.canWrite} />;
    case 'doctors':
      return <DoctorsPanel clinic={clinic} missing={missing} />;
    case 'booking':
      return <BookingPanel {...props} />;
    case 'ai-hours':
      return <AiHoursSection hours={clinic.aiHours} />;
    case 'status':
      return <StatusSection clinic={clinic} missing={missing} />;
    case 'people':
      return <PeopleSection clinicId={clinicId} clinicName={name} />;
    case 'weekly-report':
      return <WeeklyReportSection organisationId={clinicId} />;
    case 'activity':
      return <ActivitySection clinicId={clinicId} />;
  }
};

/**
 * Reads the clinic again when a section opens (2026-12-31). Moving between sections keeps this page
 * open, so nothing else would, and the clinic may have changed on its own dashboard meanwhile. What
 * is known already stays on screen until the answer arrives.
 */
const ReadAgain = ({ clinicId }: { readonly clinicId: string }) => {
  useClinic(clinicId);
  return null;
};

export const ClinicDetailPage = () => {
  const { clinicId = '', section: slug } = useParams<{ clinicId: string; section: string }>();
  const { data, currentData, error, refetch, isFetching, isError } = useClinic(clinicId);

  // `data` can still be the previous clinic while another loads; `currentData` never is. The
  // form on screen survives a failed re-read, so only a clinic never loaded shows the error.
  const clinic = currentData ?? (data?.organisation.id === clinicId ? data : undefined);

  if (clinic === undefined) {
    return isError && !isFetching ? (
      <ClinicUnavailable
        error={error}
        onRetry={() => {
          void refetch();
        }}
      />
    ) : (
      <PageSkeleton label="Loading the clinic" cards={2} />
    );
  }

  const section = findSection(slug);

  if (slug !== undefined && section === undefined) {
    return <Navigate to={sectionPath(clinicId)} replace />;
  }

  const { organisation } = clinic;
  const status = STATUS_BADGE[organisation.status];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="max-sm:hidden">
          <Avatar name={organisation.name} />
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="m-0 font-bold text-default text-xl tracking-[-0.4px]">
            {organisation.name}
          </h1>
          <Badge kind={status.kind}>{status.text}</Badge>
          <p className="m-0 text-muted text-sm">
            {organisation.clinicPhone ?? 'No phone number recorded'}
          </p>
        </div>
      </div>

      <ClinicTabs clinicId={clinicId} readiness={clinic.readiness} current={section?.slug} />

      <ReadAgain key={`${clinicId}/${slug ?? ''}`} clinicId={clinicId} />

      <div className="min-w-0">
        {section === undefined ? (
          <ClinicOverview clinic={clinic} />
        ) : (
          <WhenCurrent key={`${clinicId}/${section.slug}`} refreshing={isFetching}>
            <SectionBody clinic={clinic} section={section} />
          </WhenCurrent>
        )}
      </div>
    </div>
  );
};
