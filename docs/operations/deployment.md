# Deploying the API: runbook

The API runs on one Lightsail instance in ap-south-1 (D-020). This runbook is not complete yet.
For now it holds the rule that must be read before anyone changes what the instance exposes to
the network.

## Network exposure: read this before opening a port

**`TRUST_PROXY=1` is safe only while the API's port can be reached through the reverse proxy
and nothing else.**

With `TRUST_PROXY=1` the API believes the right-most `X-Forwarded-For` entry is the caller's
address. Behind the proxy that is true, because the proxy writes that entry itself. A client
that reaches the API's port directly writes the header itself, so it can claim any address.
Two controls rest on that address:

- the Sarvam webhook's source-address allow-list (D-006), which would let a forged webhook
  through from anywhere
- every rate limit keyed by address: sign-in, the webhook, and the voice tools' backstop, which
  would give an attacker a fresh allowance with every request

The API listens on **all interfaces** (`app.listen(config.PORT)` in `apps/api/src/server.ts`,
with no host). So the only thing keeping its port private is the instance's firewall.

Before changing the Lightsail firewall, or anything else in front of the instance:

1. Open to the internet only the proxy's ports (443, and 80 if it redirects to HTTPS). **Never
   open `PORT`**, the API's own port.
2. If the API's port must be reachable for a reason (debugging, a health check from outside),
   set `TRUST_PROXY=false` for as long as it is reachable, and accept that the webhook
   allow-list and the address-keyed limits see the proxy's address meanwhile. Do not leave the
   port open with `TRUST_PROXY=1`.
3. If a second proxy or a load balancer is added in front of the first, the hop count changes.
   `TRUST_PROXY` must equal the number of proxies a request passes through, never more, and
   never `true` (refused at startup).

After any change, check from a machine outside the instance that the API's port does not
answer, for example `curl --max-time 5 http://<instance public ip>:<PORT>/health`, which must
time out or be refused.

The same rule applies to a local run behind a tunnel: see
`docs/operations/sarvam-configuration.md`, section 4.

## The web apps' security headers

Both web apps send a content security policy and four other headers with every page (1.6 M9).
They are set in each app's `vercel.json`, under `headers`, and pinned by
`src/app/securityHeaders.test.ts` in each app. JSON holds no comments, so the reasons are here.

| Header or directive                               | Why                                                                                                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frame-ancestors 'none'`, `X-Frame-Options: DENY` | No other site can show the dashboard in a frame and trick a click (clickjacking). The second is for older browsers                                                           |
| `script-src 'self'`                               | Only the app's own bundled scripts run. No inline script and no `eval`, so injected markup cannot run code                                                                   |
| `style-src 'self' 'unsafe-inline'`                | React and the PDF viewer can add `<style>` elements at run time. Styles cannot run code                                                                                      |
| `connect-src`, `img-src`, `media-src`             | The app's own origin, the API host in `connect-src`, and, in the clinic dashboard only, the storage host that signed links to prescriptions, reports and recordings point at |
| `worker-src 'self'`                               | The PDF viewer's worker, served from the app itself                                                                                                                          |
| `object-src`, `frame-src`: `'none'`               | Nothing is embedded. Files open in the viewer or in a new tab                                                                                                                |
| `X-Content-Type-Options: nosniff`                 | The browser uses the declared type of a file rather than guessing                                                                                                            |
| `Referrer-Policy: same-origin`                    | A link to another site does not carry the dashboard's address, which can hold an id                                                                                          |
| `Permissions-Policy`                              | Camera, microphone, location, payment and USB are off. Nothing uses them                                                                                                     |

The rule's source, `/((?!api/).*)`, leaves out `/api/`. Those requests are passed to the API,
which sets its own headers.

**Two settings must change together with this policy:**

- **The storage host.** The clinic dashboard allows `https://s3.eu-central-003.backblazeb2.com`,
  the host of the API's `S3_ENDPOINT`. If the bucket moves (another region, another provider),
  change the host in `apps/clinic-web/vercel.json` and in its test, or prescriptions, reports and
  recordings stop opening.
- **The API address.** Since 2026-12-11 both apps call the API straight from the browser, at
  `https://clinic.webosmotic.com` (`VITE_API_URL` in each Vercel project), so `connect-src` in
  both `vercel.json` files allows that host, pinned by each app's `securityHeaders.test.ts`. If
  the API moves, change the host in both files and both tests, and `VITE_API_URL` in both Vercel
  projects, or every request is blocked. The `/api/` rewrite in `vercel.json` still forwards to the
  same host, for a build whose `VITE_API_URL` is the app's own address.

**A different domain from the API needs three settings on the API server.** The browser now sends
cross-origin requests with credentials:

- `CORS_ALLOWED_ORIGINS`: every dashboard address, comma separated, exact (scheme and host, no
  path, no trailing slash, no `*`). A missing address shows as a CORS error in the console.
- `CORS_ALLOW_CREDENTIALS=true` (the default).
- The refresh cookie is `SameSite=Strict` (D-002). Browsers send it only when the dashboard and
  the API share a registrable domain: `app.webosmotic.com` with `clinic.webosmotic.com` works, a
  `vercel.app` address with `clinic.webosmotic.com` does not, and then sign-in is lost on every
  page refresh. Serve the dashboards from a `webosmotic.com` address, or change D-002 first.

After a change, open the deployed app and check the browser console for "Content Security
Policy" errors: sign in, open a prescription PDF, an image report and a call recording.
