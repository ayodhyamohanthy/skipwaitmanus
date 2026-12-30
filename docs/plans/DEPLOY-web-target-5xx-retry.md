# DEPLOY-web-target-5xx-retry: web-target refuses the deploy on a single transient HTTP 500 from /api/health/ready (incident #7017)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-140000.md) · `agent/queue/deploy-web-target-5xx-retry` · no dependencies. Implementation needs a separate assignment.

**Human:** A merge is ready to go live, then Deploy Web refuses to build its target because the live API health read answered HTTP 500 once — a transient edge/container answer during a rollout — opening an incident and holding every landing until a later dispatch happens to pass.

## Evidence (30 Dec 2026, origin/main `bfec5966a9`; incident, failed run and live reads)

- **The incident (#7017, `incident`, created 30 Dec 2026 01:31:27Z, closed 01:37:16Z).** "Deploy failure — workflow: Deploy Web (Cloudflare Pages), commit: c3ee34e1553a511faa187bbbc55db8bba8d2d3df, run: https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52654882822". The run (`workflow_dispatch`, created 01:29:11Z, updated 01:31:30Z) concluded `failure`: `release-gate` success, `behind-check / behind` success, `deploy` failure at step 3 **Resolve the web deploy target**. The step log ends with `##[error]WEB TARGET REFUSED: the health endpoint answered HTTP 500; a web deploy without a journey-tested target does not run` at 01:31:26Z.
- **It was transient, and the incident closed itself on the next passing dispatch.** `github-actions` closed #7017 at 01:37:16Z: "Deploy succeeded at 8f67334804fa8052599a6b87a3bda51286d3a082: https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52655342920" (workflow_dispatch, created 01:32:25Z, completed success). Live reads at 01:36Z: `GET https://skipwait.me/api/health` → `200 {"ok":true,"service":"skipwait-api","commitSha":"d42c4b6d158fa15817fb1ea9150aa725342c368e","schemaReconciled":true,"schemaReconcileState":"ready","containerStartingRetries":0}` and `GET /api/health/ready` → `200`.
- **The health route has no 500 branch.** `server/healthRoutes.ts` `/api/health/ready` answers `200` (ready) or `503` (degraded/validating/failed); a 500 on that path is an edge/container answer during a rollout or restart — the same transient class the 503 retry covers.
- **The code retries only 503.** `scripts/rollbackTarget.mjs`: `readLiveApiWithRetry` (`:81-91`) catches an error from `liveApiCommit` and does `if (status !== 503 || attempt >= attempts) throw error;` (`:87`), so a 500 throws on the first attempt; defaults `attempts = 6`, `intervalMs = 3_000`. `liveApiCommit` (`:187-194`) throws `the health endpoint answered HTTP ${status}` for any non-200 (`:189`) and refuses a non-ready 200 or a short SHA (`:192-193`). The `web-target` step (`:389-407`) calls `readLiveApiWithRetry` with `RELEASE_WEB_TARGET_RETRY_ATTEMPTS` (default 6) and `RELEASE_WEB_TARGET_RETRY_INTERVAL_SECONDS` (default 3).
- **Prior steps.** Commit `74ce725f42` "DEPLOY-web-target-503-retry: retry a transient 503 from the live API health read" (D-212, incident #4462; row 2106, done) and commit `50535cc466` "web target: retry a timed-out live read once instead of refusing the deploy" (DEPLOY-web-read-retry, 29 Dec 2026).
- **Tests today.** `scripts/rollbackTarget.test.ts:665-709` (`describe("readLiveApiWithRetry (DEPLOY-web-target-503-retry)")`) pins the 503 retry, the bound on a persistent 503, the 6 × 3 s defaults and the no-retry for 401, non-ready 200 and a short SHA. No test or code path retries a 500, 502 or 504.
- **Not covered** (30 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and the open pull requests' changed files checked): no row, packet, decision or open PR names #7017, run 52654882822 or a health-endpoint 5xx retry; no open PR touches `scripts/rollbackTarget.mjs`. The only open PR in the area, #4468 (a D-PENDING registration of row 2106, which is done), does not cover 500. Run 52623448996 (22:03Z 29 Dec, release-gate re-check refused on a GitHub API 403 rate limit) is a different cause.

## What to build (`owns`)

`scripts/rollbackTarget.mjs`, `scripts/rollbackTarget.test.ts`, this packet and its row file.

- **`scripts/rollbackTarget.mjs`** — in `readLiveApiWithRetry`, treat any transient 5xx like 503: retry while `(status === 503 || status >= 500) && attempt < attempts`; every other status (401/403/404, or a non-ready 200 / short SHA refused by `liveApiCommit`) throws at once as today. A persistent 5xx refuses after the bound with the same `the health endpoint answered HTTP <status>` message, using the same defaults (6 attempts, 3 s apart) and the same environment overrides. Update the comment above the function to name D-140000 and incident #7017.
- **Red-first tests in `scripts/rollbackTarget.test.ts`** (same harness as the existing `readLiveApiWithRetry` block, `answer(status, body)` + injected `sleep`):
  - a 500 followed by a ready 200 resolves after one retry and one sleep (fails on origin/main `bfec5966a9`, where the 500 throws at once);
  - a 502 and a 504 are retried the same way;
  - a persistent 500 refuses after `attempts` attempts with `/the health endpoint answered HTTP 500/` and the configured sleeps;
  - the existing 503 pins, the 6 × 3 s defaults and the no-retry pins for 401, non-ready 200 and a short SHA stay green.
- **Not in scope:** no change to production health routes, server timeouts or headers, the 503 path's defaults or caps, 401/4xx handling, any route, response, client code, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** deploy-tooling behaviour only; no user-facing sentence changes.
- **Any phone / accessibility:** no layout, control or copy change.
- **Empty, error, offline:** the refusal path stays fail-closed; no new runtime state or fetch for users.

## Acceptance

- Red-first tests in `scripts/rollbackTarget.test.ts` fail on origin/main `bfec5966a9` and pass after; the focused `scripts/rollbackTarget.test.ts` file stays fully green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest and `pnpm build` pass; required CI on the exact head is green (D-082). No deploy or live readback is owed for a `scripts/`-only change.
- No change to any production health route, timeout, header, route, response, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Sources

- Incident #7017 (created 2026-12-30T01:31:27Z, closed 01:37:16Z); Deploy Web run `52654882822` (`c3ee34e1553a511faa187bbbc55db8bba8d2d3df`), run `52655342920` (`8f67334804fa8052599a6b87a3bda51286d3a082`).
- Code on origin/main `bfec5966a9`: `scripts/rollbackTarget.mjs:81-91,187-194,389-407`; `server/healthRoutes.ts`; `scripts/rollbackTarget.test.ts:665-709`; commits `74ce725f42`, `50535cc466`.
- D-212, D-520, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- DEPLOY-web-target-5xx-retry: registered — DeepSeek · c4cf — 2026-12-30 — CEO review (D-085, D-515 stand-in, open GitHub issues labelled bug or incident that no queue row covers yet); repair and its red-first tests pending a separate assignment.
- DEPLOY-web-target-5xx-retry: in progress — ZCode · ad8d — 2026-12-30 — branch agent/queue/deploy-web-target-5xx-retry
- DEPLOY-web-target-5xx-retry: done — 420db7bb84 — ZCode · ad8d — 2026-12-30 — branch agent/queue/deploy-web-target-5xx-retry — red-first: 4 new 5xx pins failed (62 existing passed) before the change and 66/66 pass after; `readLiveApiWithRetry` in `scripts/rollbackTarget.mjs` now retries any 5xx (`(status === 503 || status >= 500) && attempt < attempts`) inside the same bounded 6-attempt / 3 s window, keeping 401, non-ready 200 and short-SHA refusal immediate and failing closed on a persistent 5xx with the same message; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and focused vitest pass on merged main; no runtime, health-route, schema, migration, switch, environment-key, price, money, login, identity, privacy or legal-text change.
