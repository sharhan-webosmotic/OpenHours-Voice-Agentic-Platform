import type { PatientSummary } from '@clinicai/api-client';
import { useClinicPatientsQuery } from '../../../lib/clinicRecordsApi';
import { useCursors } from '../../../components/ui/Pager';
import { Cell, Row } from '../../../components/ui/Table';
import { dateText, dateTimeText } from '../../../lib/dates';
import { Hidden } from './Hidden';
import { RecordList } from './RecordList';

export const PatientsSection = ({
  clinicId,
  timeZone,
}: {
  readonly clinicId: string;
  readonly timeZone: string;
}) => {
  const cursors = useCursors();
  const result = useClinicPatientsQuery(
    { clinicId, cursor: cursors.cursor },
    { refetchOnMountOrArgChange: true },
  );

  return (
    <RecordList<PatientSummary>
      title="Patients"
      description="Who is registered at the clinic. Notes, prescriptions and payments stay with the clinic."
      what="patients"
      head={['Patient', 'Last visit', 'Next visit', 'Added']}
      result={result}
      cursors={cursors}
      row={(item) => (
        <Row key={item.id}>
          <Cell>
            <Hidden who="Patient" />
          </Cell>
          <Cell className="max-md:col-span-2">
            <span className="text-muted md:sr-only">Last visit </span>
            {item.lastAppointmentAt === null
              ? 'None yet'
              : dateText(item.lastAppointmentAt, timeZone)}
          </Cell>
          <Cell className="max-md:col-span-2">
            <span className="text-muted md:sr-only">Next visit </span>
            {item.nextAppointmentAt === null
              ? 'None booked'
              : dateTimeText(item.nextAppointmentAt, timeZone)}
          </Cell>
          <Cell muted className="max-md:col-span-2">
            <span className="md:sr-only">Added </span>
            {dateText(item.createdAt, timeZone)}
          </Cell>
        </Row>
      )}
    />
  );
};
