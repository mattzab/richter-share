<img src="public/favicon.svg" width="64" height="64" alt="">

# Richter

A serverless uptime and infrastructure monitor for self-hosted gear that runs entirely on Cloudflare (Workers, Durable Objects, D1 and Cron). No server of its own to keep up.

- **Server metrics, Beszel-compatible.** Richter is a drop-in hub for the stock [`henrygd/beszel-agent`](https://github.com/henrygd/beszel): CPU, memory, disk, network, temperatures, Docker containers, systemd services and (with an agent that reports them) pending package and security updates.
- **Uptime checks.** HTTP(S) with keyword or JSON-path matching, TCP, DNS, domain expiry (RDAP), heartbeat/push monitors (cron jobs, backups), container monitors, and groups. Retries, upside-down mode (heartbeats can stay down until local midnight), latency limits, tags, pause/clone.
- **Public status pages.** As many as you like, each with its own slug or custom domain, groups, 90-day uptime bars with an incident count, an optional combined Total row, optional click-to-show 24h/7d/30d/90d uptime, sparklines (optionally on phones too), incidents, maintenance windows and announcements, an Atom feed, badges, embeds and link previews. Per item you can hide the link to a site so its address never appears publicly.
- **Alerts.** Built-in browser/phone push (no third-party service or tokens), Discord, Slack, Telegram, ntfy, Gotify, Pushover (with optional device targeting) and generic webhooks, with per-monitor routing, "still down" reminders and a send log.
- **Dashboard behind Cloudflare Access**, with optional extra users (Full or Read-only) managed from Settings.
- **Prometheus `/metrics`** and an HTTP API ([`docs/API.md`](docs/API.md)).

## Screenshots

<p align="center">
  <img src="docs/screenshots/status-page.webp" width="62%" alt="Public status page with a combined Total row, 90-day uptime bars, incident counts and 24h/7d/30d/90d uptime stats">
  &nbsp;
  <img src="docs/screenshots/status-page-mobile.webp" width="27%" alt="Public status page on a phone">
</p>

![Systems overview: CPU, memory, disk, network, temperatures, services and pending updates for each server](docs/screenshots/systems.webp)

![System detail with CPU, memory and disk charts](docs/screenshots/system-detail.webp)

![Monitors grouped into folders with recent checks, latency and uptime](docs/screenshots/monitors.webp)

*Screenshots use the built-in demo data (`VITE_MOCK=1`, see [Develop](#develop)).*

Design notes live in [`docs/DECISIONS.md`](docs/DECISIONS.md); the original build spec is [`PROMPT.md`](PROMPT.md).

## Cloudflare free plan

Richter is built to sit comfortably inside the Workers Free plan for a homelab (a handful of servers and a few dozen monitors):

- One cron trigger (every minute) fans out the checks; Durable Objects hold live state so D1 sees few writes (hourly check buckets, daily rollups, sparse heartbeat history).
- Agents connect over a hibernating WebSocket to a SQLite-backed Durable Object and are polled every 60 s.
- Public pages are edge-cached.
- Watch **Workers requests**, **Durable Object requests/duration** and **D1 rows written** in the Cloudflare dashboard as you add systems. `SUBREQUEST_BUDGET` (default 40) caps outbound checks per cron run so you stay under the free plan's 50-subrequest limit.

Workers can't do ICMP ping, raw TLS-expiry checks or port 25; see `docs/DECISIONS.md`.

## Requirements

- A Cloudflare account with a zone (domain) you control, for two hostnames, for example `richter.example.com` (dashboard) and `status.example.com` (public pages, pings, agents).
- Cloudflare Zero Trust (free up to 50 users) for Access.
- Node.js (current LTS) and npm.

## Setup

1. **Install and log in**

   ```sh
   npm install
   npx cf auth login        # or export CLOUDFLARE_API_TOKEN=...
   ```

2. **Protect the dashboard with Cloudflare Access.** In Zero Trust → Access → Applications, add a *self-hosted* application for your dashboard hostname only (not the status hostname). Add an Allow policy for your own email. Note:
   - the application's **AUD tag** (Overview tab),
   - the application **ID** (optional, only needed for Settings → Access, see step 5),
   - your team domain, `<team>.cloudflareaccess.com`.

3. **Configure.** Copy the example config and fill it in. `richter.config.json` is gitignored, so your domains and ids never get committed.

   ```sh
   cp richter.config.example.json richter.config.json
   ```

   Every key can also come from an environment variable (handy in CI); see [Configuration](#configuration).

4. **Deploy.**

   ```sh
   npx cf deploy --dry-run   # check the bindings and hostnames it prints
   npx cf deploy
   ```

   The first deploy creates the `richter-db` D1 database and the Durable Objects and attaches both hostnames as Worker custom domains. Within a few minutes the first cron run creates the schema, the hub's signing key and a few example monitors (delete them whenever you like).

5. **Optional: let others sign in.** Settings → Access can add people as Full or Read-only. It keeps a separate Access policy, `Richter users (managed)`, in sync and never touches your own policy. It needs `accessAppId` in the config plus a Worker secret holding an API token scoped to **Account → Access: Apps and Policies → Edit**:

   Add it in the Cloudflare dashboard (Workers → richter → Settings → Variables and Secrets) or with `npx cf workers secrets update` (see `--help`).

   Without it, only the policies you set up in Zero Trust decide who gets in.

## Settings

Under **Settings**, set the site title and the **Timezone**. Days start at local midnight in that timezone: the status page's daily bars, daily uptime, "Today", and the heartbeat midnight reset. It defaults to UTC.

## Add a server

In the dashboard, open **Systems → Add system** and run the install command it shows (Linux, macOS/Homebrew, Windows, FreeBSD or Docker). The agent connects out to `wss://<publicHost>/api/beszel/agent-connect` with the `HUB_URL`, `TOKEN` and `KEY` it is given, so you don't need to open any ports. WebSocket mode only; Beszel's SSH mode isn't supported.

## Heartbeats

Create a **Heartbeat** monitor and have your job call its ping URL, `https://<publicHost>/ping/<token>` (`/start`, `/fail` or `/<exit code>` suffixes work too, as does Uptime Kuma's `?status=up&msg=&ping=`). Treat the token like a password.

With **Upside down** on (for example, a job that pings only when something goes wrong), a heartbeat can either recover after its period or **Stay down until midnight**: any ping keeps it down until the next calendar midnight in your Settings timezone.

## Notifications

Under **Notifications → Add channel**, pick a type. Most types post to an outside service (Discord, Slack, Telegram, ntfy, Gotify, Pushover, webhook); their tokens and URLs are entered in the dashboard and stored in D1. Pushover has an optional **Device** field (blank sends to all your devices; comma-separated device names are allowed).

**Richter (browser push)** is built in and needs no tokens or setup: open the channel and tap **Enable notifications on this device** on each browser or phone that should get alerts. The deployment creates its own Web Push (VAPID) key pair on first use and keeps it in D1, so there is nothing to configure. On iPhone/iPad, first add the dashboard to the Home Screen from Safari (Share → Add to Home Screen) and enable notifications from that icon (iOS 16.4+). On Android, Chrome works in a tab, but installing it (⋮ → Install app / Add to Home screen) is more reliable.

## Status pages

Create pages under **Status pages**. A page can live at `https://<publicHost>/s/<slug>`, be the default page at `https://<publicHost>/`, or use its own custom domain. Each page has display toggles under **Status pages → (page) → Settings**:

- uptime bars (90 days, with the incident count centered below each item), latency sparklines, tags, system uptime and CPU;
- **Sparklines on mobile** (on by default);
- **Show Total** (off by default): one row at the top that combines every item into a single set of 90-day bars. Each day is colored by that day's worst item, and hovering shows the average uptime and which items had issues;
- **Show uptime stats** (off by default): clicking an item's name shows its 24h / 7d / 30d / 90d uptime.
- **Show Total uptime stats on click** (off by default): clicking the Total row's name shows its 24h / 7d / 30d / 90d uptime, each the average of the items, in the same tiles as an item.

Per item, **Link to site** can be turned off so the site's address never appears on the public page, feed, badges or embeds.

## Configuration

`cloudflare.config.ts` reads `richter.config.json`; a `RICHTER_*` environment variable overrides each key.

| Key | Env var | Worker var | Purpose |
| --- | --- | --- | --- |
| `accountId` | `RICHTER_ACCOUNT_ID` | `CF_ACCOUNT_ID` | Cloudflare account to deploy to |
| `dashboardHost` | `RICHTER_DASHBOARD_HOST` | `DASHBOARD_HOST` | Dashboard hostname (behind Access) |
| `publicHost` | `RICHTER_PUBLIC_HOST` | `PUBLIC_HOST` | Status pages, pings and agent WebSocket (public) |
| `accessTeamDomain` | `RICHTER_ACCESS_TEAM_DOMAIN` | `ACCESS_TEAM_DOMAIN` | `<team>.cloudflareaccess.com` |
| `accessAud` | `RICHTER_ACCESS_AUD` | `ACCESS_AUD` | AUD tag of the dashboard Access app (not secret) |
| `ownerEmail` | `RICHTER_OWNER_EMAIL` | `OWNER_EMAIL` | Always has Full access; can't be removed or demoted |
| `accessAppId` | `RICHTER_ACCESS_APP_ID` | `ACCESS_APP_ID` | Optional, for Settings → Access |
| `subrequestBudget` | `RICHTER_SUBREQUEST_BUDGET` | `SUBREQUEST_BUDGET` | Max outbound checks per cron run (default 40) |

Secrets (Worker secrets, never in the config):

| Secret | Purpose |
| --- | --- |
| `CF_ACCESS_API_TOKEN` | Optional. Access: Apps and Policies Edit, for managing dashboard users |

Notification channel credentials (webhook URLs, bot tokens) are entered in the dashboard and stored in D1; Read-only users never see them.

## Updating

Pull the latest code and run `npx cf deploy` again. Schema changes are applied automatically on the first request after a deploy; no manual migrations are needed. If you're coming from the original Richter, see [UPGRADING.md](UPGRADING.md).

## Develop

```sh
npx cf dev     # http://localhost:5173 (localhost skips Access and signs you in as dev@localhost)
npm test       # protocol, state machine and helper tests
npm run typecheck
VITE_MOCK=1 npx vite --config vite.mock.config.ts --port 5199   # UI against mock data
```

Trigger the cron locally:

```sh
curl -X POST 'localhost:5173/cdn-cgi/local/explorer/api/local/scheduled?worker=richter' -d '{"cron":"* * * * *"}'
```

`cf dev` works without `richter.config.json` (it uses `example.com` placeholders). For local secrets, copy `.dev.vars.example` to `.dev.vars`.

## Credits

- Originally created as Richter by jdustinlewis (commits by lightsong).
- The Beszel agent protocol and the SystemdFailed alert follow [henrygd/beszel](https://github.com/henrygd/beszel) (MIT). Richter is not affiliated with Beszel.
- Ideas borrowed from [Uptime Kuma](https://github.com/louislam/uptime-kuma) and FlareWatch.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
