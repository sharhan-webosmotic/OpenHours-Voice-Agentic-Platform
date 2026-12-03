import { Download, Smartphone } from 'lucide-react';
import { Card, CardHeader } from '../../components/ui/Card';
import { config } from '../../config';

export const AndroidAppPage = ({ apkUrl = config.VITE_ANDROID_APK_URL }: { apkUrl?: string }) => (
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
      {apkUrl === undefined ? (
        <p className="m-0 rounded-xl bg-surface-muted px-4 py-3 text-muted text-sm" role="status">
          The Android download is currently unavailable.
        </p>
      ) : (
        <a
          href={apkUrl}
          download
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full bg-accent px-4 font-semibold text-inverse text-sm shadow-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-accent-ring focus-visible:outline-offset-2"
        >
          <Download size={17} aria-hidden="true" />
          Download Android APK
        </a>
      )}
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
          Open the file from Downloads and tap Install. If Android asks, allow your browser or file
          manager to install this APK, then turn that permission off after installation.
        </li>
        <li className="pl-1">
          <strong className="block text-default">Pair the clinic phone</strong>
          Ask a clinic owner or manager for a one-time pairing code. Open ClinicAI and enter the
          code to connect the phone to your clinic.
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
