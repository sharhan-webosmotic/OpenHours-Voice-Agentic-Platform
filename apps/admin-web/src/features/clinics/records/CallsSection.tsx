import type { CallView } from '@clinicai/api-client';
import { useClinicCallsQuery } from '../../../lib/clinicRecordsApi';
import { useCursors } from '../../../components/ui/Pager';
import { Badge, Cell, Row } from '../../../components/ui/Table';
import { dateTimeText } from '../../../lib/dates';
import { Hidden } from './Hidden';
import { RecordList } from './RecordList';
import { callResult, durationText } from './recordWords';

const CallRow = ({ call, timeZone }: { readonly call: CallView; readonly timeZone: string }) => {
  const result = callResult(call);

  return (
    <Row>
      <Cell>
        <span className="whitespace-nowrap font-semibold">
          {dateTimeText(call.startedAt ?? call.createdAt, timeZone)}
        </span>
      </Cell>
      <Cell className="max-md:col-span-2">
        <Hidden who="Caller" />
      </Cell>
      <Cell muted>
        <span className="whitespace-nowrap">
          {call.durationSeconds === null ? 'Not known' : durationText(call.durationSeconds)}
        </span>
      </Cell>
      <Cell>
        <span className="flex flex-wrap gap-1.5">
          <Badge kind={result.kind}>{result.text}</Badge>
          {call.needsAttention && <Badge kind="warning">Needs a person</Badge>}
        </span>
      </Cell>
    </Row>
  );
};

export const CallsSection = ({
  clinicId,
  timeZone,
}: {
  readonly clinicId: string;
  readonly timeZone: string;
}) => {
  const cursors = useCursors();
  const result = useClinicCallsQuery(
    { clinicId, cursor: cursors.cursor },
    { refetchOnMountOrArgChange: true },
  );

  return (
    <RecordList<CallView>
      title="AI call history"
      description="Every call the AI receptionist took or missed. Recordings and transcripts stay with the clinic."
      what="calls"
      head={['When', 'Caller', 'Length', 'Result']}
      result={result}
      cursors={cursors}
      row={(call) => <CallRow key={call.id} call={call} timeZone={timeZone} />}
    />
  );
};
