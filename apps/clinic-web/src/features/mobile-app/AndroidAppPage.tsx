import { useSearchParams } from 'react-router';
import { Download, ExternalLink, Smartphone } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/problem';
import { useCan } from '../../lib/useCan';
import { ClinicAiHours } from '../ai-hours/ClinicAiHours';
import { ClinicPhones } from '../phones/ClinicPhones';
import { useDevicesQuery } from '../phones/api';
import { MobileAppTabs, isTab, panelId, tabId, type TabId } from './MobileAppTabs';
import { useAndroidApkUrlMutation } from './api';
import { useLive } from '../../lib/live';

/** Sends the browser to the signed link, which the storage serves as the APK itself. */
const followLink = (url: string): void => {
  window.location.assign(url);
};

const STEPS = [
  {
    title: 'Download on the clinic phone',
    body: 'Open this page on the Android phone that receives your clinic’s calls and tap Download Android APK.',
  },
  {
    title: 'Open the APK and install',
    body: 'Open the file from Downloads and tap Install. If Android asks, allow your browser to install it, then turn that permission off again.',
  },
  {
    title: 'Sign in on the clinic phone',
    body: 'Sign in with the clinic owner’s email and password. The phone then appears in the Clinic phones tab and follows the hours set in the AI agent tab.',
  },
  {
    title: 'Make a test call',
    body: 'Set up forwarding in the app, then call your clinic number from another phone to check that the AI receptionist answers.',
  },
] as const;

/** Getting CallFlow on to a phone: the download, and the four steps after it. */
const InstallPanel = ({
  download,
  downloading,
}: {
  readonly download: () => void;
  readonly downloading: boolean;
}) => (
  <Card className="grid items-start gap-6 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] lg:gap-8">
    <div className="flex min-w-0 flex-col items-start gap-4 lg:border-border lg:border-r lg:pr-8">
      <span
        aria-hidden="true"
        className="grid size-12 place-items-center rounded-2xl bg-accent-surface text-accent"
      >
        <Smartphone size={24} />
      </span>
      <div className="flex flex-col gap-1">
        <h2 className="m-0 font-bold text-default text-lg">ClinicAI for Android</h2>
        <p className="m-0 text-muted text-sm">
          Set up call forwarding to the AI receptionist on your clinic’s Android phone.
        </p>
      </div>
      <Button onClick={download} loading={downloading}>
        <Download size={17} aria-hidden="true" />
        Download Android APK
      </Button>
      <a
        href="https://support.google.com/pixelphone/answer/7391672"
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 font-semibold text-accent text-xs underline underline-offset-2"
      >
        Android installation help
        <ExternalLink size={12} aria-hidden="true" />
      </a>
    </div>

    <div className="flex min-w-0 flex-col gap-4">
      <h2 className="m-0 font-semibold text-[0.9375rem] text-default">Install and set up</h2>
      <ol className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 2xl:grid-cols-4">
        {STEPS.map((step, index) => (
          <li
            key={step.title}
            className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface-sunken p-4"
          >
            <span
              aria-hidden="true"
              className="grid size-7 place-items-center rounded-full bg-accent font-bold text-inverse text-xs"
            >
              {index + 1}
            </span>
            <strong className="text-default text-sm">{step.title}</strong>
            <span className="text-muted text-xs leading-relaxed">{step.body}</span>
          </li>
        ))}
      </ol>
    </div>
  </Card>
);

/**
 * The clinic's Android phones, in one place (D-034): getting the CallFlow app on to a phone,
 * then, for the owner, every phone signed in to it and when the AI answers each SIM.
 *
 * THE APK IS IN THE PRIVATE BUCKET (2026-12-08), so there is no fixed link to put on the
 * button. Pressing it asks the API for a five-minute signed link and follows it at once, which
 * also means a page left open for an hour still downloads: the link is minted at the press.
 *
 * THREE TABS FOR THE OWNER: installing the app, the clinic phones, and the AI hours every
 * phone follows (D-042). The phones and the hours are the owner's alone (`devices`) while the
 * download is open to anyone who can read the clinic settings, so anyone else sees the install
 * content with no tab bar at all. The owner lands on the phones, the reason they come back.
 * The open tab is kept in `?tab=`.
 */
export const AndroidAppPage = ({
  openLink = followLink,
}: {
  /** How the signed link is followed. A seam for tests, where jsdom cannot navigate. */
  readonly openLink?: (url: string) => void;
}) => {
  const [mintLink, minting] = useAndroidApkUrlMutation();
  const toast = useToast();
  const canSeePhones = useCan('devices', 'read');
  const [params, setParams] = useSearchParams();
  const { data: phones } = useDevicesQuery({}, { skip: !canSeePhones, ...useLive() });
  const requested = params.get('tab');
  const tab: TabId = isTab(requested) ? requested : 'phones';

  const download = (): void => {
    mintLink()
      .unwrap()
      .then((link) => {
        openLink(link.url);
      })
      .catch((caught: unknown) => {
        toast.error(errorMessage(caught, 'The download could not be started. Please try again.'));
      });
  };

  const select = (id: TabId) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set('tab', id);
        return next;
      },
      { replace: true },
    );
  };

  // One tree for both cases, so the install content is the same element whether or not the
  // tabs are drawn: the session settling must not swap the download button out from under a
  // press.
  const showing: TabId = canSeePhones ? tab : 'install';
  return (
    <div className="flex flex-col gap-5">
      {canSeePhones && (
        <MobileAppTabs current={tab} onSelect={select} phoneCount={phones?.items.length} />
      )}
      <div
        {...(canSeePhones
          ? { role: 'tabpanel', id: panelId(tab), 'aria-labelledby': tabId(tab) }
          : {})}
        className="min-w-0"
      >
        {showing === 'install' && (
          <InstallPanel download={download} downloading={minting.isLoading} />
        )}
        {showing === 'phones' && (
          <ClinicPhones onInstall={() => select('install')} onOpenHours={() => select('hours')} />
        )}
        {showing === 'hours' && <ClinicAiHours />}
      </div>
    </div>
  );
};
