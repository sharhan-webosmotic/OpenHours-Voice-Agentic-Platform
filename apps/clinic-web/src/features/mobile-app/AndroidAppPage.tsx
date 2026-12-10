import { Download, Smartphone } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/problem';
import { useAndroidApkUrlMutation } from './api';

/** Sends the browser to the signed link, which the storage serves as the APK itself. */
const followLink = (url: string): void => {
  window.location.assign(url);
};

/**
 * Download and set up the Android forwarding app.
 *
 * THE APK IS IN THE PRIVATE BUCKET (2026-12-08), so there is no fixed link to put on the
 * button. Pressing it asks the API for a five-minute signed link and follows it at once, which
 * also means a page left open for an hour still downloads: the link is minted at the press.
 */
export const AndroidAppPage = ({
  openLink = followLink,
}: {
  /** How the signed link is followed. A seam for tests, where jsdom cannot navigate. */
  readonly openLink?: (url: string) => void;
}) => {
  const [mintLink, minting] = useAndroidApkUrlMutation();
  const toast = useToast();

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

  return (
    <div className="grid max-w-[1100px] items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <Card className="flex min-w-0 flex-col items-start gap-4">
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
        <Button onClick={download} loading={minting.isLoading}>
          <Download size={17} aria-hidden="true" />
          Download Android APK
        </Button>
      </Card>

      <Card>
        <CardHeader title="Install and set up" />
        <ol className="m-0 list-decimal space-y-4 pl-5 text-muted text-sm marker:font-semibold marker:text-default">
          <li className="pl-1">
            <strong className="block text-default">Download on the clinic phone</strong>
            Open this page on the Android phone that receives your clinic’s calls and tap
            <strong> Download Android APK</strong>.
          </li>
          <li className="pl-1">
            <strong className="block text-default">Open the APK and install</strong>
            Open the file from Downloads and tap Install. If Android asks, allow your browser or
            file manager to install this APK, then turn that permission off after installation.
          </li>
          <li className="pl-1">
            <strong className="block text-default">Sign in on the clinic phone</strong>
            Open the app and sign in with the clinic owner’s email and password. The phone then
            appears under Phones, where its AI hours can be set.
          </li>
          <li className="pl-1">
            <strong className="block text-default">Make a test call</strong>
            Set up forwarding in the app, then call your clinic number from another phone to check
            that the AI receptionist answers.
          </li>
        </ol>
        <a
          href="https://support.google.com/pixelphone/answer/7391672"
          target="_blank"
          rel="noreferrer"
          className="mt-4 inline-block font-semibold text-accent text-sm underline underline-offset-2"
        >
          Android installation help
        </a>
      </Card>
    </div>
  );
};
