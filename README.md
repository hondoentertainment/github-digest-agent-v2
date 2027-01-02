# GitHub Digest Agent v2

**AI-powered GitHub digest agent** — scans repositories, summarizes findings with AI, delivers email digests, and exposes a live web dashboard.

[![CI](https://github.com/hondoentertainment/github-digest-agent-v2/actions/workflows/ci.yml/badge.svg)](https://github.com/hondoentertainment/github-digest-agent-v2/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-%3E%3D22-green)](https://nodejs.org)

## Features

- **Fix plan** — groups findings from every repo by what fixes them (see [Fix plan](#fix-plan))
- **Six scanners** — builds still failing and schedules GitHub switched off, open PRs, security alerts (Dependabot, code scanning, secret scanning), an expiring digest token, idle deploy keys and failing webhooks, open issues and bugs, stale branches
- **Honest coverage** — every scanner reports what it could not check: repos the token cannot read, and features that are switched off
- **Summaries** — written by AI when a key is set, and by fixed rules when not
- **Email delivery** — SMTP-powered digest mailouts
- **Web dashboard** — single-page UI for status, scan results, history, and configuration
- **Authentication** — optional shared password / API key for API access
- **Scan history** — persisted runs with diffing against the previous scan
- **Export** — JSON and CSV downloads of the latest scan
- **Diffing** — compare consecutive scans to spot what changed
- **Notifications** — Slack and Discord webhooks when configured
- **Theme** — light/dark dashboard appearance
- **Plugins** — load custom scanners from a `plugins/` directory (see [Plugins](#plugins))
- **Webhooks** — outbound notification hooks (Slack/Discord) tied to digest events
- **Trends** — rolling signals across scans for recurring issues
- **Multi-AI** — provider abstraction supports multiple model backends (see `src/services/aiProvider.js`)
- **Org scanning** — discovers repos across organizations the token can access
- **Multi-user utilities** — user store helpers for future or local multi-tenant setups (`src/utils/users.js`)
- **PWA** — `manifest.json` and service worker assets for installable/offline-friendly dashboard behavior
- **AI fix suggestions** — steps for a finding, plus a pull request when the fix is an edit to the affected manifest or workflow file

## Fix plan

With many repos, one old package can raise the same alert in dozens of places. The plan turns the scan into a short list of steps, such as "Update lodash in 14 repos", with the most severe first and the biggest next.

- Each step lists its repos, the version each one needs, and any Dependabot or Renovate pull request that already does it.
- **Copy as task** gives you text to paste into an issue or a coding assistant.
- **Skip** hides a step until it becomes more severe.
- Repos with no push in over a year are listed so you can archive them. The app never archives anything itself.
- After each scan, the plan and the email say how many findings were cleared. A repo that could not be read does not count as cleared.

Issues, your own pull requests and failing feature branches need their own decision, so they stay in their tabs.

## Keeping history without a disk

Vercel and GitHub Actions start with an empty disk. To keep scans and skipped steps, create a **private** repo and set `STATE_REPO=owner/name` in both places (in Actions, as a secret). The digest token needs write access to that repo's contents. The daily job and the dashboard then share the same history: the latest scan in full, and the counts of up to 90 earlier ones.

Scans name private repos and leaked secret types, so a public `STATE_REPO` is refused.

## Quick Start

### Prerequisites

- **Node.js 22+**
- **GitHub Personal Access Token** with `repo`, `read:org`, and `security_events` (and organization access as needed)

### Steps

```bash
git clone <your-repo-url>
cd github-digest-agent-v2
npm install
cp .env.example .env
```

Edit `.env` with your `GITHUB_TOKEN`, AI keys, SMTP settings, and optional dashboard password. Then:

```bash
npm run dev
```

This starts the scheduler (with an immediate digest when using `--now`), imports the dashboard server, and serves the UI (default [http://localhost:3000](http://localhost:3000)).

| Command | Purpose |
|--------|---------|
| `npm start` | Production-style run: cron + dashboard |
| `npm run dev` | Same as start plus immediate digest (`--now`) |
| `npm run server` / `npm run dashboard` | Dashboard/API only (no cron) |
| `npm run scan` | One-shot scan + email (no long-running server) |

## Configuration

Environment variables (from `.env.example`):

| Variable | Description |
|----------|-------------|
| `GITHUB_TOKEN` | GitHub PAT with `repo`, `read:org`, `security_events` |
| `ANTHROPIC_API_KEY` | Optional. API key for Claude (default AI backend) |
| `AI_MODEL` | Optional model id for `AI_PROVIDER`. Leave unset to use the built-in default |
| `SMTP_HOST` | Outbound SMTP hostname (e.g. Gmail) |
| `SMTP_PORT` | SMTP port (often `587` for STARTTLS) |
| `SMTP_USER` | SMTP username |
| `SMTP_PASS` | SMTP password or app password |
| `EMAIL_TO` | Digest recipient address |
| `EMAIL_FROM` | From header (name + address) |
| `PORT` | HTTP port for the dashboard/API |
| `HOST` | Address to listen on (default `127.0.0.1`, this machine only). Anything else needs `DASHBOARD_PASSWORD` |
| `DATA_DIR` | Where scans and settings are stored (default `./data`; `/tmp` on Vercel, which does not persist) |
| `STATE_REPO` | Optional private repo (`owner/name`) that keeps scans and skipped steps between runs |
| `CRON_SCHEDULE` | Cron expression for scheduled digests (default `0 7 * * *`) |
| `EXCLUDE_REPOS` | Comma-separated `owner/repo` entries to skip |
| `DASHBOARD_PASSWORD` | Protects the dashboard and API. Required on Vercel, in Docker, and whenever `HOST` is not local; without it the API answers 503 |
| `ENABLED_SCANNERS` | Comma-separated subset: `builds`, `prs`, `security`, `tokens`, `issues`, `branches` |
| `STALE_BRANCH_DAYS` | Age threshold for stale-branch scanner |
| `BUILD_WINDOW_HOURS` | Lookback window for failed workflows |
| `SEVERITY_THRESHOLD` | Minimum alert severity to surface (e.g. `low`) |
| `MAX_ITEMS_PER_SCANNER` | Cap items per scanner category |
| `MAX_SCAN_HISTORY` | Number of historical scans to retain |
| `SLACK_WEBHOOK_URL` | Optional Slack incoming webhook |
| `DISCORD_WEBHOOK_URL` | Optional Discord webhook |

## Architecture

High-level data flow (scheduler, server, scanners, services, utils):

```
                    +------------------+
                    |  scheduler.js    |
                    |  (node-cron)     |
                    +--------+---------+
                             |
              runDigest()    |  imports
              +--------------+------------------+
              v                                  v
       +-------------+                   +-------------+
       |  index.js   |                   |  server.js  |
       | orchestrator|                   |  Express    |
       +------+------+                   +------+------+
              |                                 |
    runScan() | parallel                        | REST + static
              v                                 v
       +-------------+                   +-------------+
       | scanners/*  |                   | middleware  |
       | builds, prs |                   | auth, limit |
       | security... |                   +------+------+
       +------+------+                          |
              |                                 |
              +-------------+-------------------+
                            v
                     +-------------+
                     | services/*  |
                     | summarizer  |
                     | mailer      |
                     | notifier    |
                     | dashboard   |
                     | AI provider |
                     +------+------+
                            |
                            v
                     +-------------+
                     |  utils/*    |
                     | github      |
                     | storage     |
                     | diff, rules |
                     | scan lock   |
                     +-------------+
```

## API Reference

When `DASHBOARD_PASSWORD` is set, protected routes require `Authorization: Bearer <password>` or `X-Api-Key: <password>`.

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/auth` | No | Returns whether dashboard auth is enabled |
| `POST` | `/api/login` | No | Password check (rate-limited); returns ok when auth disabled |
| `GET` | `/api/status` | No | Health, scan lock state, last run, history count |
| `GET` | `/api/scan` | If password set | Latest scan payload and diff vs previous |
| `POST` | `/api/scan` | If password set | Run a new scan; updates storage and diff |
| `GET` | `/api/summary` | If password set | AI-generated dashboard summary (cached after first generation) |
| `GET` | `/api/plan` | If password set | The fix plan and skipped steps |
| `POST` | `/api/plan/skip` | If password set | Skip or restore a step (`{ "id": "...", "skipped": true }`) |
| `POST` | `/api/digest` | If password set | Full pipeline: scan → summary → email/notifications |
| `GET` | `/api/history` | If password set | List stored scan history metadata |
| `GET` | `/api/history/:id` | If password set | Single historical scan by id |
| `GET` | `/api/config/scanners` | If password set | All scanner names and enabled set |
| `POST` | `/api/config/scanners` | If password set | Update enabled scanners (`{ "scanners": [...] }`) |
| `GET` | `/api/config/rules` | If password set | Current scan rule thresholds |
| `POST` | `/api/config/rules` | If password set | Update rules (`{ "rules": { ... } }`) |
| `GET` | `/api/rate-limit` | If password set | GitHub API rate-limit snapshot |
| `GET` | `/api/config/notifications` | If password set | Configured notification channels |
| `GET` | `/api/export/json` | If password set | Download latest scan as JSON |
| `GET` | `/api/export/csv` | If password set | Download latest scan as CSV |
| `DELETE` | `/api/branches/:owner/:repo/:branch` | If password set | Delete a remote branch ref via GitHub API |

Non-API routes serve static assets from `public/` and fall back to `index.html` for the SPA.

## Dashboard

![Fix plan with sample data](docs/images/fix-plan.png)

![Dashboard overview with sample data](docs/images/dashboard.png)

- Real-time scan status, category breakdowns, and AI narrative summary  
- History navigation, export actions, and branch cleanup where supported  
- Light/dark theme and responsive layout  
- PWA installability when served over HTTPS with valid manifest/sw  

The page is built from `web/app.jsx` into `public/app.js`. After editing the source, run `npm run build` and commit both; CI checks that they match.

## Plugins

Custom scanner plugins extend the digest without editing core scanner files.

Copy `plugins/_example-scanner.js` to `plugins/<name>.js` (files starting with `_` are ignored). The file default-exports an object with `key`, `category`, `emoji` and `scan(repos)`, and `scan` returns `{ category, emoji, count, items, summary }`. Every item needs `repo`, `title` and `url`. Plugins load on the next scan.

Keep plugins side-effect free at import time; perform network work only inside the exported function.

## Daily digest on GitHub Actions

`.github/workflows/digest.yml` scans and emails once a day. Secrets: `DIGEST_GITHUB_TOKEN` (required), then `SMTP_USER`, `SMTP_PASS` and `EMAIL_TO` for email, or `SLACK_WEBHOOK_URL` / `DISCORD_WEBHOOK_URL`. `ANTHROPIC_API_KEY` and `STATE_REPO` are optional.

GitHub switches off schedules in public repos after 60 days without activity. The digest warns you from day 45. If it has already stopped, open the workflow under **Actions** and choose **Enable workflow**.

## Docker

Build and run with your environment file:

```bash
docker build -t github-digest-agent-v2 .
# .env must include DASHBOARD_PASSWORD
docker run --rm -p 3000:3000 --env-file .env github-digest-agent-v2
```

The image uses `npm start` (scheduler + dashboard) and exposes port `3000`. A `HEALTHCHECK` hits `GET /api/status`.

## Testing

```bash
npm test
```

Tests use **Vitest** and **supertest** where HTTP behavior is covered.

| File | Focus |
|------|--------|
| `tests/api.test.js` | HTTP API surface |
| `tests/auth.test.js` | Authentication middleware |
| `tests/diff.test.js` | Scan diff utilities |
| `tests/retry.test.js` | Retry helpers |
| `tests/scanLock.test.js` | Concurrent scan locking |
| `tests/scanners.test.js` | Scanner behavior |
| `tests/services.test.js` | Digest email, priorities, summary, mail |
| `tests/access.test.js` | Locked without a password, cross-site requests, rate limits |
| `tests/fixPlan.test.js` | Grouping, ranking, progress and team views of the fix plan |
| `tests/sharedMemory.test.js` | History in a private repo |
| `tests/fixer.test.js` | Safe AI file edits and pull requests |
| `tests/dashboard.test.js` | The shipped page renders and shows gaps |

## Contributing

1. Fork the repository and create a focused branch for your change.  
2. Follow existing code style (ES modules, minimal dependencies for small utilities).  
3. Add or update tests for behavior you change.  
4. Run `npm test` before opening a pull request.  
5. Describe the problem and solution clearly in the PR; link related issues when applicable.

## License

MIT
