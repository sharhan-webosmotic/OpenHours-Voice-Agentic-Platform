# Deploying the API: runbook

Production runs on the company's own server (D-045): the API under systemd from `/opt/clinicai`,
Nginx terminating HTTPS for `clinicai.webosmotic.com` and serving both dashboards, PostgreSQL
and SeaweedFS, all on one machine. This runbook is not complete yet.
For now it holds the rule that must be read before anyone changes what the server exposes to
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
with no host). So the only thing keeping its port private is the server's firewall.

Before changing the server's firewall, or anything else in front of the API:

1. Open to the internet only the proxy's ports (443, and 80 if it redirects to HTTPS). **Never
   open `PORT`**, the API's own port.
2. If the API's port must be reachable for a reason (debugging, a health check from outside),
   set `TRUST_PROXY=false` for as long as it is reachable, and accept that the webhook
   allow-list and the address-keyed limits see the proxy's address meanwhile. Do not leave the
   port open with `TRUST_PROXY=1`.
3. If a second proxy or a load balancer is added in front of the first, the hop count changes.
   `TRUST_PROXY` must equal the number of proxies a request passes through, never more, and
   never `true` (refused at startup).

After any change, check from a machine outside the server that the API's port does not
answer, for example `curl --max-time 5 http://<server public ip>:<PORT>/health`, which must
time out or be refused.

The same rule applies to a local run behind a tunnel: see
`docs/operations/sarvam-configuration.md`, section 4.

## The web apps' security headers

Both web apps must send a content security policy and four other headers with every page (1.6 M9).
They are written in each app's `vercel.json`, under `headers`, and pinned by
`src/app/securityHeaders.test.ts` in each app. JSON holds no comments, so the reasons are here.

**Since the move to the company server (D-045), `vercel.json` is not read by anything in
production.** Nginx serves the dashboards, so Nginx must send these headers itself, with the
same values, on every dashboard page. That test pins the file, not what the live site sends. Until
it has been checked against the live site, it is not known that production sends them. To check,
from any machine:

```sh
curl -sI https://clinicai.webosmotic.com/ | grep -iE 'content-security-policy|x-frame-options|x-content-type-options|referrer-policy|permissions-policy'
curl -sI https://clinicai.webosmotic.com/admin/ | grep -iE 'content-security-policy|x-frame-options'
```

All five must be present on the dashboard and on the admin console. Nginx's `add_header` is not
inherited by a `location` block that sets any `add_header` of its own, so check a deep page too.

| Header or directive                               | Why                                                                                                                                            |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `frame-ancestors 'none'`, `X-Frame-Options: DENY` | No other site can show the dashboard in a frame and trick a click (clickjacking). The second is for older browsers                             |
| `script-src 'self'`                               | Only the app's own bundled scripts run. No inline script and no `eval`, so injected markup cannot run code                                     |
| `style-src 'self' 'unsafe-inline'`                | React and the PDF viewer can add `<style>` elements at run time. Styles cannot run code                                                        |
| `connect-src`, `img-src`, `media-src`             | The app's own origin, plus, in the clinic dashboard only, the storage host that signed links to prescriptions, reports and recordings point at |
| `worker-src 'self'`                               | The PDF viewer's worker, served from the app itself                                                                                            |
| `object-src`, `frame-src`: `'none'`               | Nothing is embedded. Files open in the viewer or in a new tab                                                                                  |
| `X-Content-Type-Options: nosniff`                 | The browser uses the declared type of a file rather than guessing                                                                              |
| `Referrer-Policy: same-origin`                    | A link to another site does not carry the dashboard's address, which can hold an id                                                            |
| `Permissions-Policy`                              | Camera, microphone, location, payment and USB are off. Nothing uses them                                                                       |

In `vercel.json` the rule's source, `/((?!api/).*)`, leaves out `/api/`. Those requests are
passed to the API, which sets its own headers. Nginx should do the same: dashboard pages get these
headers, and `/api/` and `/files/` keep the ones their own upstreams send.

**Two settings must change together with this policy:**

- **The storage host.** Signed file links now point at the dashboard's own origin
  (`https://clinicai.webosmotic.com/files/`, ADR-0002), which `'self'` already allows. Older files
  are still read from Backblaze B2 while the fallback is on, so the B2 host,
  `https://s3.eu-central-003.backblazeb2.com`, must stay allowed until the fallback is turned off.
  Change the policy in Nginx and in `apps/clinic-web/vercel.json` and its test together, so the
  file the tests pin keeps describing what production sends.
- **The API address.** `connect-src` allows the app's own origin only, which works because
  `VITE_API_URL` is the app's own address and Nginx passes `/api/` to the API. Pointing
  `VITE_API_URL` straight at the API's host would block every request until that host is added
  to `connect-src`.

After a change, open the deployed app and check the browser console for "Content Security
Policy" errors: sign in, open a prescription PDF, an image report and a call recording.
