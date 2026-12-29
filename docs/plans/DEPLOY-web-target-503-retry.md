# DEPLOY-web-target-503-retry: Deploy Web's web-target step refuses on a transient 503 from the live API health endpoint

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-web-target-503-retry` / Tier 2 |
| Lane / branch | `deploy-web-target-503-retry` / `agent/queue/deploy-web-target-503-retry` |
| Packet | `docs/plans/DEPLOY-web-target-503-retry.md` |
| Checked | main `1f5b29b9c`, D-1041 |
| Depends on | none |

## Why

Incident #4462 (opened 2026-12-21T21:27:07Z): Deploy Web run 50901558484 (workflow_dispatch on
`2f9ee5dc4`) failed at 21:27:06Z with `WEB TARGET REFUSED: the live API commit could not be read
(the health endpoint answered HTTP 503); a web deploy that cannot prove the API's position does
not run`. The open incident turns the live release red on light 7 and holds every landing
(D-212, D-520 (5)); the live release `709cceb7` showed lights 5 and 7 red.

`scripts/rollbackTarget.mjs` `webTarget` (`:164-168`) calls `readLive()` once; the `web-target`
command (`:262-279`) reads `/api/health/ready` once with no retry, so a single transient 503 —
the endpoint answers 503 while the API container is starting or the schema reconcile is
validating (`server/healthRoutes.ts:61`) — refuses the web deploy. `wait-api` in the same script
polls with a timeout (`waitForApi`, `:171-188`), so the web wait tolerates a transient 503 while
the target read does not.

The current test pins the single read: `scripts/rollbackTarget.test.ts:174` expects `webTarget`
to reject on a 503.

No row in `docs/plans/assignments.json` carries `Fixes incident: #4462`, so `releaseFixTasks`
returns no registered repair for the incident.

## What to build (`owns`)

- **`scripts/rollbackTarget.mjs`**: give `webTarget` a bounded retry on a transient 503 (for
  example `attempts` and `intervalMs` options defaulting to a short poll such as 6 attempts over
  15 s, like `waitForApi`'s shape), so a 503 followed by a 200 resolves to the live API commit
  and a persistent 503 still refuses with the same `WEB TARGET REFUSED` message. Keep the
  `web-target` command's output and `GITHUB_OUTPUT` `sha=` contract unchanged.
- **`scripts/rollbackTarget.test.ts`** (red first): a 503 then a 200 resolves; a persistent 503
  refuses after the bound with the existing message; the existing single-read tests are updated
  to the new contract, not weakened.
- **This packet**: Status and evidence.
- **`docs/plans/tasks/1362-DEPLOY-web-target-503-retry.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No runtime, API, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal or ranking-order change.

## Acceptance

- Red-first `scripts/rollbackTarget.test.ts` fails on the single-read `webTarget` and passes
  after; the other rollbackTarget tests stay green; `pnpm check` and required CI green on the
  exact head (D-082). The row carries `Fixes incident: #4462`, so it is the registered repair
  that may land while the live release is red (D-520 (5)).

## Never

- Do not weaken the fail-closed rule: a web deploy that cannot prove the API's position must
  still not run; only a transient 503 within the bound is retried.
- Do not change the web-target output, `GITHUB_OUTPUT` `sha=`, or the deploy workflow's target
  pinning.

## Status

- DEPLOY-web-target-503-retry: done — 74ce725f42 — DeepSeek V4.1 Flash 1214 · a4f6 — 2026-12-29 — branch agent/queue/deploy-web-target-503-retry. Built: `readLiveApiWithRetry` retries only a 503 from `/api/health/ready` up to 6 attempts over 15 s (attempts/intervalMs options; `RELEASE_WEB_TARGET_RETRY_ATTEMPTS`/`RELEASE_WEB_TARGET_RETRY_INTERVAL_SECONDS` bounds); 401, non-ready 200 and short SHA refuse at once; a persistent 503 still refuses with the same `WEB TARGET REFUSED` message; timeout retry, output and `sha=` contract unchanged. Evidence: red-first `scripts/rollbackTarget.test.ts` 8 failed before (helper missing; process 503→200 refused), 62/62 passed after (`--maxWorkers=1`); PR #6843.
