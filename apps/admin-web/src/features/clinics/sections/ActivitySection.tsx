import { ActivityTable } from '../../activity/ActivityTable';

/** This clinic's history of changes. */
export const ActivitySection = ({ clinicId }: { readonly clinicId: string }) => (
  <section className="flex flex-col gap-4">
    <div className="flex flex-col gap-1">
      <h2 className="m-0 font-semibold text-default text-md">Activity</h2>
      <p className="m-0 text-muted text-sm">Changes the ClinicAI team made to this clinic.</p>
    </div>
    <ActivityTable filters={{ clinicId }} showClinic={false} />
  </section>
);
