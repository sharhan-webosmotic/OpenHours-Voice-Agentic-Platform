import { useState } from 'react';
import type { AppointmentView } from '@clinicai/api-client';
import {
  APPOINTMENT_PERIODS,
  useClinicAppointmentsQuery,
  type AppointmentPeriod,
} from '../../../lib/clinicRecordsApi';
import { SelectField } from '../../../components/ui/Input';
import { useCursors } from '../../../components/ui/Pager';
import { Badge, Cell, Row } from '../../../components/ui/Table';
import { dateTimeText } from '../../../lib/dates';
import { Hidden } from './Hidden';
import { RecordList } from './RecordList';
import { BOOKED_BY, VISIT_STATUS } from './recordWords';

const PERIOD_WORDS: Record<AppointmentPeriod, string> = {
  all: 'All',
  upcoming: 'Upcoming',
  past: 'Past',
};

/** Says which list is empty, so that a clinic with only past visits does not look unused. */
const EMPTY: Record<AppointmentPeriod, string> = {
  all: 'No appointments yet.',
  upcoming: 'Nothing is booked from now on. Choose All to see earlier visits.',
  past: 'No past appointments yet.',
};

type Props = { readonly clinicId: string; readonly timeZone: string };

const List = ({
  clinicId,
  timeZone,
  period,
  onPeriod,
}: Props & {
  readonly period: AppointmentPeriod;
  readonly onPeriod: (period: AppointmentPeriod) => void;
}) => {
  const cursors = useCursors();
  const [asOf] = useState(() => new Date().toISOString());
  const result = useClinicAppointmentsQuery(
    { clinicId, period, asOf, cursor: cursors.cursor },
    { refetchOnMountOrArgChange: true },
  );

  return (
    <RecordList<AppointmentView>
      title="Appointments"
      description="What is booked, by the AI receptionist and by the front desk. The clinic changes these."
      what="appointments"
      empty={EMPTY[period]}
      head={['When', 'Patient', 'Doctor', 'Service', 'Booked by', 'Status']}
      result={result}
      cursors={cursors}
      filter={
        <div className="w-full sm:w-44">
          <SelectField
            label="Show"
            value={period}
            options={APPOINTMENT_PERIODS.map((value) => ({ value, label: PERIOD_WORDS[value] }))}
            onChange={(value) => {
              onPeriod(APPOINTMENT_PERIODS.find((known) => known === value) ?? 'all');
            }}
          />
        </div>
      }
      row={(item) => (
        <Row key={item.id}>
          <Cell>
            <span className="whitespace-nowrap font-semibold">
              {dateTimeText(item.startAt, timeZone)}
            </span>
          </Cell>
          <Cell className="max-md:col-span-2">
            <Hidden who="Patient" />
          </Cell>
          <Cell className="max-md:col-span-2">{item.doctor.fullName}</Cell>
          <Cell muted>{item.service?.name ?? 'Not recorded'}</Cell>
          <Cell muted>{BOOKED_BY[item.source]}</Cell>
          <Cell>
            <Badge kind={VISIT_STATUS[item.status].kind}>{VISIT_STATUS[item.status].text}</Badge>
          </Cell>
        </Row>
      )}
    />
  );
};

/** Opens on every appointment, as the clinic's own list does. */
export const AppointmentsSection = (props: Props) => {
  const [period, setPeriod] = useState<AppointmentPeriod>('all');
  // Keyed, so another period starts again from its first page.
  return <List key={period} {...props} period={period} onPeriod={setPeriod} />;
};
