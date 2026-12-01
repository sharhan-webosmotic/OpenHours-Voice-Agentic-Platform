import { useId } from 'react';
import { Banknote, CreditCard, Plus, Smartphone, X, type LucideIcon } from 'lucide-react';
import type { AppointmentView, ServiceView } from '@clinicai/api-client';
import {
  PAYMENT_MODES,
  VISIT_CHARGE_MAX_MINOR,
  VISIT_CHARGES_MAX,
  type PaymentMode,
  type VisitChargeInput,
} from '@clinicai/shared';
import { cn } from '../../components/ui/cn';
import { formatMoney } from '../../lib/clinicTime';

/**
 * A visit's bill (D-031): the services it was charged for, an amount where the price is decided
 * at the visit, the total, and how it was paid. Shared by "Mark as visited" and by correcting a
 * closed visit's charges, so the two cannot price a line differently.
 *
 * THE SERVER PRICES EVERY FIXED LINE. The amounts shown for those are its prices, worked out the
 * same way (the booked service at the price quoted when it was booked), and the request sends no
 * amount for them. Only a line the desk must price carries one.
 */

export type ChargeLine = {
  readonly key: number;
  readonly serviceId: string;
  readonly rupees: string;
};

export type ChargesValue = {
  readonly lines: readonly ChargeLine[];
  readonly paymentMode: PaymentMode | null;
};

export const PAYMENT_LABELS: Record<PaymentMode, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  CARD: 'Card',
};

const PAYMENT_ICONS: Record<PaymentMode, LucideIcon> = {
  CASH: Banknote,
  UPI: Smartphone,
  CARD: CreditCard,
};

/** How a visit was paid, as a small chip with its icon, for the appointment list. */
export const PaymentChip = ({ mode }: { readonly mode: PaymentMode }) => {
  const Icon = PAYMENT_ICONS[mode];
  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-md border border-success/25 bg-success-surface px-2 font-semibold text-[0.6875rem] text-success">
      <Icon size={12} aria-hidden="true" />
      {PAYMENT_LABELS[mode]}
    </span>
  );
};

/** The price the server will charge, or null when the desk must enter it. */
export const fixedPriceFor = (
  service: ServiceView,
  appointment: AppointmentView,
): number | null => {
  if (service.priceAtVisit) {
    return null;
  }
  if (service.id === appointment.service?.id && appointment.bookedPriceMinor !== null) {
    return appointment.bookedPriceMinor;
  }
  return service.priceMinor;
};

/** Rupees as typed into paise, or undefined for anything that is not a usable amount. */
const paiseOf = (rupees: string): number | undefined => {
  const text = rupees.trim();
  if (text === '' || !/^\d+(\.\d{1,2})?$/.test(text)) {
    return undefined;
  }
  const paise = Math.round(Number(text) * 100);
  return paise <= VISIT_CHARGE_MAX_MINOR ? paise : undefined;
};

/** What a visit can be charged for: the clinic's services in use, and the one it was booked for. */
export const chargeableServices = (
  services: readonly ServiceView[],
  appointment: AppointmentView,
): readonly ServiceView[] =>
  services.filter((service) => service.active || service.id === appointment.service?.id);

/** A new bill: the booked service, already there, as it is nearly always charged. */
export const startingCharges = (
  services: readonly ServiceView[],
  appointment: AppointmentView,
): ChargesValue => {
  const booked = chargeableServices(services, appointment).find(
    (service) => service.id === appointment.service?.id,
  );
  return {
    lines: booked === undefined ? [] : [{ key: 0, serviceId: booked.id, rupees: '' }],
    paymentMode: null,
  };
};

/** A closed visit's bill as it stands, for correcting it. */
export const chargesFromBilling = (appointment: AppointmentView): ChargesValue => ({
  lines: (appointment.billing?.charges ?? []).map((charge, index) => ({
    key: index,
    serviceId: charge.serviceId,
    rupees: String(charge.amountMinor / 100),
  })),
  paymentMode: appointment.billing?.paymentMode ?? null,
});

/** What is wrong with the bill, in a sentence, or undefined when it can be sent. */
export const chargesProblem = (
  value: ChargesValue,
  services: readonly ServiceView[],
  appointment: AppointmentView,
): string | undefined => {
  for (const line of value.lines) {
    const service = services.find((candidate) => candidate.id === line.serviceId);
    if (service !== undefined && fixedPriceFor(service, appointment) === null) {
      if (paiseOf(line.rupees) === undefined) {
        return `Enter the amount for ${service.name} in rupees.`;
      }
    }
  }
  if (value.lines.length > 0 && value.paymentMode === null) {
    return 'Choose how the visit was paid: cash, UPI or card.';
  }
  return undefined;
};

/** The request's lines: an amount only where the desk priced it. */
export const chargesInput = (
  value: ChargesValue,
  services: readonly ServiceView[],
  appointment: AppointmentView,
): readonly VisitChargeInput[] =>
  value.lines.map((line) => {
    const service = services.find((candidate) => candidate.id === line.serviceId);
    const fixed = service === undefined ? null : fixedPriceFor(service, appointment);
    return {
      serviceId: line.serviceId,
      amountMinor: fixed === null ? (paiseOf(line.rupees) ?? 0) : null,
    };
  });

const lineAmount = (
  line: ChargeLine,
  services: readonly ServiceView[],
  appointment: AppointmentView,
): number | undefined => {
  const service = services.find((candidate) => candidate.id === line.serviceId);
  if (service === undefined) {
    return undefined;
  }
  return fixedPriceFor(service, appointment) ?? paiseOf(line.rupees);
};

export const ChargesEditor = ({
  appointment,
  services,
  value,
  disabled,
  onChange,
}: {
  readonly appointment: AppointmentView;
  readonly services: readonly ServiceView[];
  readonly value: ChargesValue;
  readonly disabled: boolean;
  readonly onChange: (next: ChargesValue) => void;
}) => {
  const addId = useId();
  const offered = chargeableServices(services, appointment);
  const total = value.lines.reduce(
    (sum, line) => sum + (lineAmount(line, services, appointment) ?? 0),
    0,
  );
  const nextKey = Math.max(-1, ...value.lines.map((line) => line.key)) + 1;

  const setLine = (key: number, rupees: string): void => {
    onChange({
      ...value,
      lines: value.lines.map((line) => (line.key === key ? { ...line, rupees } : line)),
    });
  };

  return (
    <section aria-label="Charges" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold text-default text-xs">Charges</span>
        <span className="text-subtle text-xs">Fixed prices come from Services.</span>
      </div>

      {value.lines.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {value.lines.map((line) => {
            const service = services.find((candidate) => candidate.id === line.serviceId);
            const name = service?.name ?? 'Service';
            const fixed = service === undefined ? null : fixedPriceFor(service, appointment);

            return (
              <li
                key={line.key}
                className="flex items-center gap-3 rounded-xl border border-border-chrome bg-surface px-3.5 py-2"
              >
                <span className="min-w-0 flex-1 truncate font-medium text-default text-sm">
                  {name}
                </span>
                {fixed === null ? (
                  <span className="flex items-center gap-1 rounded-lg border border-border bg-surface px-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
                    <span aria-hidden="true" className="text-muted text-sm">
                      ₹
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Amount for ${name} in rupees`}
                      placeholder="0"
                      value={line.rupees}
                      disabled={disabled}
                      onChange={(event) => {
                        setLine(line.key, event.target.value);
                      }}
                      className="h-8 w-24 bg-transparent text-right font-semibold text-default text-sm tabular-nums outline-none"
                    />
                  </span>
                ) : (
                  <span className="font-semibold text-default text-sm tabular-nums">
                    {formatMoney(fixed)}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  disabled={disabled}
                  onClick={() => {
                    const lines = value.lines.filter((candidate) => candidate.key !== line.key);
                    // No lines, nothing paid: a payment mode alone is not a bill.
                    onChange({ lines, paymentMode: lines.length === 0 ? null : value.paymentMode });
                  }}
                  className="grid size-7 shrink-0 place-items-center rounded-full text-muted hover:bg-danger-surface hover:text-danger"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {value.lines.length < VISIT_CHARGES_MAX && (
        <div className="relative w-fit">
          <label htmlFor={addId} className="sr-only">
            Add a service
          </label>
          <Plus
            size={14}
            aria-hidden="true"
            className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 text-accent"
          />
          <select
            id={addId}
            value=""
            disabled={disabled}
            onChange={(event) => {
              const serviceId = event.target.value;
              if (serviceId !== '') {
                onChange({
                  ...value,
                  lines: [...value.lines, { key: nextKey, serviceId, rupees: '' }],
                });
              }
            }}
            className="h-9 cursor-pointer appearance-none rounded-full border border-accent/30 border-dashed bg-accent-surface/40 pr-4 pl-8 font-semibold text-accent text-xs hover:bg-accent-surface"
          >
            <option value="">Add a service</option>
            {offered.map((service) => (
              <option key={service.id} value={service.id}>
                {service.name}
                {service.priceAtVisit ? ' (amount at the visit)' : ''}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="flex items-center justify-between rounded-xl bg-surface-muted px-4 py-3">
        <span className="font-semibold text-default text-sm">Total</span>
        <strong className="font-bold text-default text-lg tabular-nums tracking-[-0.3px]">
          {formatMoney(total)}
        </strong>
      </div>

      {value.lines.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-default text-xs">Paid by</span>
          <div role="group" aria-label="Paid by" className="flex gap-2">
            {PAYMENT_MODES.map((mode) => {
              const Icon = PAYMENT_ICONS[mode];
              const selected = value.paymentMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => {
                    onChange({ ...value, paymentMode: mode });
                  }}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 font-semibold text-xs transition-colors',
                    selected
                      ? 'border-accent bg-accent text-inverse shadow-accent'
                      : 'border-border-chrome bg-surface text-default hover:border-accent hover:text-accent',
                  )}
                >
                  <Icon size={14} aria-hidden="true" />
                  {PAYMENT_LABELS[mode]}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
