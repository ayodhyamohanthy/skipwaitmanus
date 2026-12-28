# QA-admin-flow-health: a Live QA mode that opens the signed-in /admin/flow-health panel as the QA admin demo

| Field | Value |
|---|---|
| Task / tier | `QA-admin-flow-health` / Tier 2 |
| Lane / branch | `qa-admin-flow-health` / `agent/queue/qa-admin-flow-health` |
| Packet | `docs/plans/QA-admin-flow-health.md` |
| Checked | main `6c83b2ed2`, D-1240 (CEO review, 24 Dec 2026) |
| Depends on | none |

## Why

`SEEKER-wait-ui` (D-438) is blocked on one remaining leg: the live signed-in `/admin/flow-health` panel with the QA admin demo. Its verification re-sync (`deepseek-v4.1-flash · 0d9f`, 24 Dec 2026, report `9ee3ed79c`) recorded that no Live QA mode visits that route:

- `mode=privacy` opens `/admin/privacy-requests`, not `/admin/flow-health`;
- `mode=safety` uses admin APIs, not the panel;
- `release-captures` and `e2e/admin-ops-width.e2e.ts` use fictional fixtures.

The production admin demo credential exists (D-542, `admin@reviewer.skipwait.me` with the `REVIEWER_ADMIN_PASSWORD` repository secret, the same one `mode=privacy` signs in with through `POST /api/auth/reviewer/sign-in`), but reaching the panel needs a new admin-ops Live QA mode. Without it the row cannot close and every D-986 verification re-sync repeats the same finding.

## What to build (`owns`)

- **`.github/workflows/live-qa.yml`**: add `admin-flow-health` to the `mode` input options and a manual-dispatch-only job (`if: github.event_name == 'workflow_dispatch' && inputs.mode == 'admin-flow-health'`) that masks `REVIEWER_ADMIN_PASSWORD`, runs `node scripts/live-qa-admin-flow-health.mjs`, and uploads the redacted summary and captures as an artifact. Keep every existing mode and job unchanged.
- **`scripts/live-qa-admin-flow-health.mjs`** (new): sign in as the fixed D-393 QA admin demo (`admin@reviewer.skipwait.me`, `REVIEWER_ADMIN_PASSWORD`) through the same `POST /api/auth/reviewer/sign-in` and `/api/auth/me` role check `scripts/live-qa-privacy.mjs` uses, open `/admin/flow-health` at 1280x900, 390x844 and 320x640, and check that:
  - the page loads signed in as the admin (no sign-in prompt, no error state);
  - the flow-health panel renders its sections (referral funnel, flow baseline, company response time, reach, unmatched domains) with real data and no error state;
  - the company response-time section (`GoalResponseTimePanel`, the SEEKER-wait-ui UI) renders its ready state or its honest insufficient-data sentence, never a stuck loading line or an error;
  - no horizontal scroll at 320/390 and no page error.
  Record a redacted summary (`live-qa/admin-flow-health/summary.json`) and captures at all three widths; never mutate data, never submit a form, never spend.
- **`scripts/liveQaAdminFlowHealth.mjs`** (new, if the pure checks are split out) and **`scripts/liveQaAdminFlowHealth.test.ts`** (red first): the config, the route list, the summary shape and the redaction.
- **This packet**, **`docs/plans/tasks/1444-QA-admin-flow-health.json`** and **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No other files are owned. No server, API shape, schema, migration, route, switch, environment key, dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any admin reading the flow-health panel:** the mode proves the live signed-in panel at 1280, 390 and 320 with real data.
- **Truth:** the mode signs in as the fixed QA admin demo and reads the live site; nothing is simulated from fixtures.
- **Failure stays honest:** a failed sign-in, a missing section or an error state is a finding with its capture; the summary names it.
- **No new cost or risk:** GitHub-hosted minutes only; no paid service, secret, dependency or data mutation.

## Acceptance

- Red-first tests fail before the script and pass after; affected suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- A dispatched `mode=admin-flow-health` run on live succeeds and its summary records the signed-in admin identity check, the panel sections, the company response-time state and the three widths; captures are uploaded.
- `SEEKER-wait-ui`'s remaining leg is then verified against that run and the row closes.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity, privacy, legal or ranking-order change.

## Sources

- `SEEKER-wait-ui` blocked report `9ee3ed79c` (deepseek-v4.1-flash · 0d9f, 24 Dec 2026) and packet `docs/plans/SEEKER-wait-expectation.md` Status.
- `client/src/App.tsx:408` (`/admin/flow-health`), `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `GoalResponseTimePanel.tsx`, `GoalFlowBaselinePanel.tsx`.
- `.github/workflows/live-qa.yml` modes; `scripts/live-qa-privacy.mjs` (admin demo sign-in precedent); D-542, D-438, D-1028, D-1240.

## Status

- QA-admin-flow-health: todo — registered by CEO review (D-1240) — 2026-12-24.
- QA-admin-flow-health: done — d535928a4 — DeepSeek V4.1 Flash 1214 · 6a13 — 2026-12-25 — branch agent/queue/qa-admin-flow-health. The manual-only `admin-flow-health` Live QA mode is built: `scripts/liveQaAdminFlowHealth.mjs` (config, route list, section checks, summary shape, redaction, runner), `scripts/live-qa-admin-flow-health.mjs` (entry), `scripts/liveQaAdminFlowHealth.test.ts` (18 tests, red first), the `admin-flow-health` job and mode option in `.github/workflows/live-qa.yml`; owns widened (D-200) to `scripts/ciMarkerSkip.test.ts` (Playwright job count 18 → 19). Live dispatch 51752213113 passed on head `d535928a4` against stable release API/web `e95994377`: the QA admin demo signed in with the admin role, and at 1280, 390 and 320 the referral funnel, baseline, company response-time (honest empty reading, cohorts empty), unmatched work domains and reach (off) sections were verified with no error state, no horizontal scroll and no page error; artifact `live-qa-admin-flow-health-e95994377…` holds the 3 captures, 3 snapshots and the redacted summary. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI on the exact head follows.
