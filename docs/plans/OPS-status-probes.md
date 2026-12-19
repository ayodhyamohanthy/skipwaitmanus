# OPS-status-probes: the public /status page and the watchdog probe two healthy services as degraded/down (D-019, D-153, D-212)

| Field | Value |
|---|---|
| Task / tier | `OPS-status-probes` / Tier 2 |
| Lane / branch | `ops-status-probes` / `agent/queue/ops-status-probes` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `bfea24daa` (live web and API `46641d085`, 2026-12-19), D-717 |

## Why

The public `/status` page (`functions/status.ts`, B10 AUDIT-status-page) and the external watchdog Worker
(`watchdog/src/index.ts`, D-212) probe the live site every five minutes. Two probes fail on healthy
services, so the page lies and the watchdog is permanently down:

1. **Search is shown degraded because the `home` probe goes through the API service binding.**
   `functions/status.ts:135-136` passes `context.env.API` (the `skipwaitmanus` API Worker service binding
   from `wrangler.toml`) to `readProbeStatus`, which uses that fetcher for every probe
   (`functions/status.ts:77-83`). The API Worker allows only `/api/*`, the sitemaps and the company SEO
   paths and answers `404 Not Found` for `/` (`src/worker.ts:104-110`), so the `home` probe
   (`GET /`, expecting 200 HTML with `<meta name="git-commit"`) always fails through the binding.
   `statusFromOutcomes` then marks Search `degraded` (the `ready` probe passes, `home` fails).
2. **Email codes is shown degraded because the `email-code-send` probe sends no Origin or Sec-Fetch-Site.**
   `watchdog/src/index.ts:42-48` and `functions/status.ts:77-83` send only `User-Agent`, `Accept` and
   `Content-Type` on the POST probes. `/api/auth/workos/email-code/send` runs the D-406 login-CSRF guard
   `isTrustedAuthPost(req)` (`server/_core/seekerEmailCode.ts:66`), which requires an `Origin` matching the
   request origin or `Sec-Fetch-Site: same-origin` (`server/_core/authPostGuard.ts:37-49`); with neither it
   answers `403 {"error":"This request did not come from skipwait.me. Refresh the page and try again."}`.
   `evaluateProbe` expects `400` with JSON for `email-code-send` (`watchdog/src/core.ts:124-128`), so the
   probe always fails. The `otp-send` probe passes because `/api/auth/otp/send` has no such guard.

Live evidence, 19 Dec 2026 (web and API `46641d085`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/status` | `Search degraded`, `Sign-in up`, `Requests up`, `Email codes degraded`, `Payments up` (checked 2026-12-19 04:59 UTC) |
| `GET https://skipwait.me/` | 200, contains `<meta name="git-commit" content="46641d085…">` (the `home` probe passes directly) |
| `GET https://skipwait.me/api/health/ready` | 200 `{"ok":true,"state":"ready",…}` (the `ready` probe passes) |
| `POST https://skipwait.me/api/auth/workos/email-code/send` with `{"email":"watchdog-probe"}` and no Origin | 403 `{"error":"This request did not come from skipwait.me. Refresh the page and try again."}` |
| Same POST with `Origin: https://skipwait.me` (or `Sec-Fetch-Site: same-origin`) | 400 `{"error":"Enter a valid email address"}` (the expected probe answer) |
| `POST https://skipwait.me/api/auth/otp/send` with the same body | 400 `{"error":"Enter a valid work email address"}` (passes) |

Effect: the public `/status` page permanently tells visitors and the founder that Search and Email codes
are degraded while both work; the external watchdog Worker runs the same `email-code-send` probe, so its
state is permanently `down` with `email-code-send (403)` failing and it emails the owner an hourly
"SkipWait still DOWN: email-code-send (403)" reminder (and opens an incident issue when
`GITHUB_ISSUES_TOKEN` is set). D-019 (basics always work), D-153 (truthful status) and D-212 (the watchdog
is the alerting source) make this a defect.

No open row or pull request covers this.

## What to build (`owns`)

- **`watchdog/src/core.ts`**: add a pure `probeRequestHeaders(spec: ProbeSpec, baseUrl: string)` helper
  returning the probe headers (`User-Agent: skipwait-watchdog`, `Accept: application/json, text/html`,
  `Content-Type: application/json` when the probe has a body, and `Origin: <baseUrl origin>` for a POST
  probe) so the watchdog and the status page send the same trusted-origin header and cannot drift.
- **`watchdog/src/index.ts`**: use `probeRequestHeaders(spec, baseUrl)` in `probe()` instead of the inline
  headers, so the `email-code-send` probe passes the login-CSRF guard and answers 400.
- **`functions/status.ts`**: in `readProbeStatus`, use the `API` service binding only for probes whose path
  starts with `/api/`; the `home` probe uses the public `fetch` against the origin (or the `ASSETS` binding)
  so it reads the Pages HTML with the `git-commit` meta instead of the API Worker's 404. Use
  `probeRequestHeaders(spec, base)` for the headers so the POST probes send `Origin`.
- **`scripts/watchdogCore.test.ts`** (red first): assert `probeRequestHeaders` adds `Origin` for the POST
  probes and not for GET; assert `runWatchdog` sends `Origin: https://skipwait.me` on the `email-code-send`
  probe and that a 400 answer passes the round (state stays `up`).
- **`scripts/statusPage.test.ts`** (new, red first): call `readProbeStatus` with a fake API binding and a
  stubbed global `fetch`; assert the `home` probe uses the public fetch (not the binding) and passes with a
  200 HTML body carrying the `git-commit` meta, the API probes use the binding, the POST probes carry
  `Origin: https://skipwait.me`, and `statusFromOutcomes` reports Search and Email codes `up` when every
  probe passes.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, route, API, switch, environment key, dependency,
price, money, login, identity, privacy or legal-text change. The probe list, the 5-minute schedule, the
alert recipients and the public `/status` shape stay unchanged.

## 10/10 precheck (D-437)

- **Any visitor and the founder:** `/status` shows Search and Email codes `up` when the site and the
  email-code route work, and still shows `down`/`degraded`/`unknown` honestly when a real probe fails.
- **Truth:** the `home` probe reads the public page it names, and the `email-code-send` probe sends the
  same trusted-origin header a browser sends, so the 400 it expects is the route's real malformed-email
  answer, not a 403 CSRF refusal.
- **Money and timers:** no behaviour change; no email, code, payment or account is touched by the probes.
- **Failure stays honest:** a real 5xx, timeout or missing `git-commit` still fails the probe; the
  watchdog's retry, alert and recovery logic is unchanged.
- **Privacy:** the probes send only the fixed malformed email `watchdog-probe`; no person, email or
  internal hostname appears in the page or alerts.

## Acceptance

- Red-first `scripts/watchdogCore.test.ts` and `scripts/statusPage.test.ts` fail before the fixes (no
  Origin header; `home` through the binding) and pass after; the watchdog and status suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current `main`.
- Required CI green on the exact head; after deploy, live `/status` shows Search `up` and Email codes `up`
  (or a real failure if one exists), and the watchdog's next round has no failing `email-code-send` probe.
- No schema, migration, route, API, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Live reads 2026-12-19 (web and API `46641d085`): `GET https://skipwait.me/status`,
  `GET https://skipwait.me/`, `GET https://skipwait.me/api/health/ready`,
  `POST https://skipwait.me/api/auth/workos/email-code/send` and `/api/auth/otp/send` with
  `{"email":"watchdog-probe"}` with and without `Origin: https://skipwait.me`.
- `functions/status.ts:30,77-83,135-136`; `watchdog/src/index.ts:42-48`; `watchdog/src/core.ts:20-30,124-128`;
  `src/worker.ts:104-110`; `wrangler.toml` (`API` service binding); `server/_core/seekerEmailCode.ts:64-67`;
  `server/_core/authPostGuard.ts:37-49`; `scripts/watchdogCore.test.ts:64-104`.
- D-019, D-153, D-212, D-406, D-443, D-434, D-085.

## Status

- OPS-status-probes: done — e580d3674 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 1543 — 2026-12-19 — branch agent/queue/ops-status-probes — added `probeRequestHeaders(spec, baseUrl)` in `watchdog/src/core.ts` (User-Agent, Accept, Content-Type for a body, Origin `<base origin>` for POST probes); `watchdog/src/index.ts` and `functions/status.ts` use it, and `readProbeStatus` uses the API service binding only for `/api/` probes so the home probe reads the public Pages HTML; red-first `scripts/watchdogCore.test.ts` + `scripts/statusPage.test.ts` (3 new tests failed before, 29/29 pass after); full local vitest 24,875 passed with 7 parallel-load failures (branchHygiene/syncClone/syncTidy known macOS script flakes; preAcceptQuestion/referHandoffRoutes/similarCompanies/passwordSignIn pass alone 80/80); `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass on main `a33464f68`; required exact-head CI and live `/status` readback (Search up, Email codes up) follow the deploy (unverified until then).
