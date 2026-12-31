import { ExternalLink } from 'lucide-react';
import { SARVAM_URL } from './agentSetup';

export const SarvamLink = ({ children }: { readonly children: string }) => (
  <a
    href={SARVAM_URL}
    target="_blank"
    rel="noreferrer"
    className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-accent-strong text-sm hover:underline"
  >
    {children}
    <ExternalLink size={14} aria-hidden="true" />
    <span className="sr-only">(opens in a new tab)</span>
  </a>
);
