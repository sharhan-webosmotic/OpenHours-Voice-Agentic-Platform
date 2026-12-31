import { SourceFlag } from '../../../components/ui/SourceFlag';
import { useState } from 'react';
import type { WeeklyReportSettingsView } from '@clinicai/api-client';
import { Alert } from '../../../components/ui/Alert';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Toggle } from '../../../components/ui/Toggle';
import { SelectField, TextAreaField } from '../../../components/ui/Input';
import { Skeleton } from '../../../components/ui/Skeleton';
import {
  toProblemDetails,
  useSaveWeeklyReportMutation,
  useSendWeeklyReportTestMutation,
  useWeeklyReportQuery,
} from '../useClinics';
import { useCan } from '../../../lib/useCan';
import { DAY_OPTIONS, TIME_OPTIONS, dayOf, nextSendText, weekdayFrom } from './weeklyReportTimes';

/**
 * The clinic's weekly report (D-048): last Monday to Sunday's AI calls, bookings and billing,
 * emailed every week to the people set here, on the day and at the clinic time chosen here.
 *
 * THE PLATFORM TEAM SETS IT, not the clinic (2026-12-24): the team sends a test to itself, checks
 * it, and only then puts in the clinic's address and switches it on. It is off until then.
 */

const MAX_RECIPIENTS = 5;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** One address per line, or separated by commas. Blank lines are ignored. */
const addressesIn = (text: string): readonly string[] =>
  text
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');

const Form = ({
  organisationId,
  settings,
  canWrite,
  notice,
  setNotice,
}: {
  readonly organisationId: string;
  readonly settings: WeeklyReportSettingsView;
  readonly canWrite: boolean;
  /** Held above the form, which starts again after a save and would lose it. */
  readonly notice: string | undefined;
  readonly setNotice: (notice: string | undefined) => void;
}) => {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [recipients, setRecipients] = useState(settings.recipients.join('\n'));
  const [sendDay, setSendDay] = useState(settings.sendDay);
  const [sendTime, setSendTime] = useState(settings.sendTime);
  const [problem, setProblem] = useState<string>();
  const [save, saving] = useSaveWeeklyReportMutation();
  const [sendTest, sending] = useSendWeeklyReportTestMutation();

  const saved =
    settings.recipients.join('\n') === recipients &&
    settings.enabled === enabled &&
    settings.sendDay === sendDay &&
    settings.sendTime === sendTime;

  const onSave = async (): Promise<void> => {
    setNotice(undefined);
    const addresses = addressesIn(recipients);
    const wrong = addresses.find((address) => !EMAIL.test(address));
    if (wrong !== undefined) {
      setProblem(`"${wrong}" is not an email address.`);
      return;
    }
    if (addresses.length > MAX_RECIPIENTS) {
      setProblem(`At most ${String(MAX_RECIPIENTS)} people can receive the report.`);
      return;
    }
    if (enabled && addresses.length === 0) {
      setProblem('Add at least one email address to switch the report on.');
      return;
    }
    setProblem(undefined);
    try {
      await save({
        organisationId,
        input: { enabled, recipients: addresses, sendDay, sendTime },
      }).unwrap();
      setNotice(enabled ? 'Saved. The report is on.' : 'Saved. The report is off.');
    } catch (caught) {
      setProblem(toProblemDetails(caught)?.detail ?? 'The weekly report could not be saved.');
    }
  };

  const onTest = async (): Promise<void> => {
    setNotice(undefined);
    setProblem(undefined);
    try {
      const result = await sendTest(organisationId).unwrap();
      setNotice(
        `Test sent to ${String(result.sentTo)} ${result.sentTo === 1 ? 'address' : 'addresses'}, for the week of ${dayOf(result.week.firstDay)}. Check the inbox, and the spam folder the first time.`,
      );
    } catch (caught) {
      setProblem(toProblemDetails(caught)?.detail ?? 'The test could not be sent.');
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {!settings.emailConfigured && (
        <Alert kind="warning">
          Email is not set up on the server yet, so nothing can be sent. Add the mailbox settings
          (REPORT_EMAIL_HOST, PORT, USER, PASSWORD) to the API&rsquo;s configuration and restart it.
        </Alert>
      )}

      <fieldset disabled={!canWrite} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <label className="flex min-h-10 items-center gap-2.5 text-default text-sm">
          <Toggle
            checked={enabled}
            onChange={(event) => {
              setEnabled(event.target.checked);
            }}
          />
          Send the weekly report every week
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Day"
            options={DAY_OPTIONS}
            value={sendDay}
            onChange={(value) => {
              setSendDay(weekdayFrom(value));
            }}
          />
          <SelectField
            label="Time"
            hint={`Clinic time (${settings.timeZone}).`}
            options={TIME_OPTIONS}
            value={sendTime}
            onChange={(value) => {
              setSendTime(value);
            }}
          />
        </div>

        <TextAreaField
          label="Send it to"
          hint={`One email address per line, up to ${String(MAX_RECIPIENTS)}. Put your own first, send a test, and switch to the clinic's once it looks right.`}
          rows={3}
          value={recipients}
          onChange={(event) => {
            setRecipients(event.target.value);
          }}
        />
      </fieldset>

      {problem !== undefined && <Alert kind="danger">{problem}</Alert>}
      {notice !== undefined && <Alert kind="success">{notice}</Alert>}

      {canWrite && (
        <div className="flex flex-wrap items-center gap-3">
          <Button loading={saving.isLoading} onClick={() => void onSave()}>
            Save
          </Button>
          <Button
            kind="secondary"
            loading={sending.isLoading}
            disabled={!saved || settings.recipients.length === 0 || !settings.emailConfigured}
            onClick={() => void onTest()}
          >
            Send a test now
          </Button>
          {!saved && (
            <span className="text-xs text-muted">
              Save first: the test goes to the saved addresses.
            </span>
          )}
        </div>
      )}

      {saved && settings.nextSend !== null && (
        <p className="m-0 text-sm text-default">
          Next report: {nextSendText(settings.nextSend, settings.timeZone)}.
        </p>
      )}

      <p className="m-0 text-xs text-muted">
        {settings.lastSentWeek === null
          ? 'No weekly report has been sent to the clinic yet.'
          : `Last sent for the week of ${dayOf(settings.lastSentWeek)}.`}
      </p>
    </div>
  );
};

export const WeeklyReportSection = ({ organisationId }: { readonly organisationId: string }) => {
  const report = useWeeklyReportQuery(organisationId);
  const [notice, setNotice] = useState<string>();
  const canWrite = useCan('weekly_report', 'update');

  return (
    <Card className="scroll-mt-6">
      <div id="weeklyReport" className="mb-4 flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="m-0 text-md font-semibold text-default">Weekly report</h2>
          <SourceFlag source="records" />
        </div>
        <p className="m-0 max-w-prose text-xs text-muted">
          The last full Monday to Sunday: calls answered by the AI, appointments it booked, and what
          those visits were billed, as an email with a PDF. Totals only, no patient names.
        </p>
      </div>

      {!canWrite && (
        <div className="mb-4">
          <Alert kind="info">You can see this section but not change it.</Alert>
        </div>
      )}
      {report.isLoading && <Skeleton className="h-32 w-full" />}
      {report.isError && (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">The weekly report settings could not be loaded.</Alert>
          <Button kind="secondary" onClick={() => void report.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {report.data !== undefined && (
        // Keyed by what was saved, so the form starts again from it after a save.
        <Form
          key={[
            String(report.data.enabled),
            report.data.sendDay,
            report.data.sendTime,
            ...report.data.recipients,
          ].join(',')}
          organisationId={organisationId}
          settings={report.data}
          canWrite={canWrite}
          notice={notice}
          setNotice={setNotice}
        />
      )}
    </Card>
  );
};
