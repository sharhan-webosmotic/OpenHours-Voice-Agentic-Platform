import { useState } from 'react';
import { History, PencilLine, Receipt } from 'lucide-react';
import type { AppointmentView } from '@clinicai/api-client';
import { VISIT_CHARGE_REASON_MAX } from '@clinicai/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { TextAreaField } from '../../components/ui/Input';
import { Overlay } from '../../components/ui/Overlay';
import { formatMoney } from '../../lib/clinicTime';
import { errorMessage } from '../../lib/problem';
import { useToast } from '../../components/ui/Toast';
import { useCan } from '../../lib/useCan';
import { useClinic } from '../clinic/api';
import { useAppointmentQuery, useUpdateVisitChargesMutation } from './api';
import { ChargesHistory } from './ChargesHistory';
import {
  ChargesEditor,
  chargesFromBilling,
  chargesInput,
  chargesProblem,
  PAYMENT_LABELS,
  type ChargesValue,
} from './Charges';

/**
 * A closed visit's bill in the appointment drawer (D-031): each line, the total and how it was
 * paid, with "Edit charges" for a role that records them. Every correction is audited by the API.
 */

const EditCharges = ({
  appointment,
  onClose,
}: {
  readonly appointment: AppointmentView;
  readonly onClose: () => void;
}) => {
  const services = useClinic().data?.services ?? [];
  const [save, saving] = useUpdateVisitChargesMutation();
  const [value, setValue] = useState<ChargesValue>(() => chargesFromBilling(appointment));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const toast = useToast();

  const submit = async (): Promise<void> => {
    const invalid = chargesProblem(value, services, appointment);
    setProblem(invalid);
    if (invalid !== undefined) {
      return;
    }
    try {
      await save({
        appointmentId: appointment.id,
        input: {
          charges: [...chargesInput(value, services, appointment)],
          paymentMode: value.lines.length === 0 ? null : value.paymentMode,
          // Blank is none: the API trims it and keeps no empty reason.
          reason: reason.trim() === '' ? null : reason,
        },
      }).unwrap();
      toast.success('Charges saved');
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, 'The charges were not saved. Try again.'));
    }
  };

  return (
    <Overlay
      eyebrow="VISIT CHARGES"
      title="Edit charges"
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" disabled={saving.isLoading} onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={saving.isLoading}
            onClick={() => {
              void submit();
            }}
          >
            Save charges
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ChargesEditor
          appointment={appointment}
          services={services}
          value={value}
          disabled={saving.isLoading}
          onChange={(next) => {
            setValue(next);
            setProblem(undefined);
          }}
        />
        <TextAreaField
          label="Reason (optional)"
          hint={`Shown in this visit’s charges history. ${String(reason.length)}/${String(VISIT_CHARGE_REASON_MAX)}`}
          placeholder="For example, the ECG was done at the visit"
          rows={2}
          maxLength={VISIT_CHARGE_REASON_MAX}
          value={reason}
          disabled={saving.isLoading}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
        {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      </div>
    </Overlay>
  );
};

export const VisitBill = ({
  appointment: given,
  timeZone,
}: {
  readonly appointment: AppointmentView;
  readonly timeZone: string;
}) => {
  /**
   * Read live, not from the row the drawer was opened with: a correction refreshes this
   * appointment, and the bill must show it at once, while the drawer is still open.
   */
  const appointment = useAppointmentQuery(given.id).data ?? given;
  const canEdit = useCan('visit_charges', 'write');
  const [editing, setEditing] = useState(false);
  const [viewingHistory, setViewingHistory] = useState(false);
  const billing = appointment.billing;

  return (
    <section
      className="flex flex-col gap-3 rounded-2xl border border-border-chrome p-4"
      aria-labelledby="visit-bill"
    >
      <div className="flex items-center justify-between gap-2">
        <h3
          id="visit-bill"
          className="m-0 flex items-center gap-1.5 font-semibold text-[0.6875rem] text-subtle uppercase tracking-[0.6px]"
        >
          <Receipt size={13} aria-hidden="true" />
          Charges
        </h3>
        {billing?.paymentMode != null && (
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 font-semibold text-default text-xs">
            Paid by {PAYMENT_LABELS[billing.paymentMode]}
          </span>
        )}
      </div>

      {billing === null || billing.charges.length === 0 ? (
        <p className="m-0 text-muted text-xs">No charges were recorded for this visit.</p>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {billing.charges.map((charge) => (
              <li key={charge.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-default">{charge.name}</span>
                <span className="font-medium text-default tabular-nums">
                  {formatMoney(charge.amountMinor)}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-border-chrome border-t pt-2.5">
            <span className="font-semibold text-default text-sm">Total</span>
            <strong className="font-bold text-default text-base tabular-nums">
              {formatMoney(billing.totalMinor)}
            </strong>
          </div>
        </>
      )}

      {(billing !== null || canEdit) && (
        <div className="flex gap-2">
          {billing !== null && (
            <Button
              kind="ghost"
              size="sm"
              fullWidth
              onClick={() => {
                setViewingHistory(true);
              }}
            >
              <History size={14} aria-hidden="true" />
              View history
            </Button>
          )}
          {canEdit && (
            <Button
              kind="secondary"
              size="sm"
              fullWidth
              onClick={() => {
                setEditing(true);
              }}
            >
              <PencilLine size={14} aria-hidden="true" />
              {billing === null ? 'Add charges' : 'Edit charges'}
            </Button>
          )}
        </div>
      )}

      {viewingHistory && (
        <ChargesHistory
          appointmentId={appointment.id}
          timeZone={timeZone}
          onClose={() => {
            setViewingHistory(false);
          }}
        />
      )}

      {editing && (
        <EditCharges
          appointment={appointment}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </section>
  );
};
