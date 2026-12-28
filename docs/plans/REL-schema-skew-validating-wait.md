# REL-schema-skew-validating-wait: the web deploy's schema-skew guard fails on the 503 an API container roll returns

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1510.md) · `agent/queue/rel-schema-skew-validating-wait` · no dependencies. Implementation needs a separate assignment.

**Human:** a web deploy runs the "Refuse shared-schema skew between the web build and the live API" step after the API wait passed. When an API container roll is in its schema-validation window, `/api/health/ready` answers 503 "validating" (the honest "not ready yet"); the guard reads that as "the live API commit could not be read", refuses the whole web deploy and opens a Deploy failed incident, while the API finishes rolling 20 s later. The web keeps its old release until another merge re-triggers a deploy.

## Evidence (28 Dec 2026; main `5fae3dee6`; GitHub Actions run logs; code read)

- **The refusal.** Deploy Web run 52186402087 (head `9a1b4edad5e5819a9dd835cc7c76d5a6834d12f1`, target `WEB_SHA` `cacfe9dda51e539fd28ecc4bbd855e7ce9acfef6`) ran `Refuse shared-schema skew between the web build and the live API` 23:17:44.8Z → 23:18:04.9Z and failed: `The web was NOT deployed (REL-api-schema-skew): the live API commit could not be read (the health endpoint answered HTTP 503); the web deploy does not ship when it cannot compare the web build with the live API`. Its record step opened issue #6290 (`incident`, 23:18:06Z), which later closed when the next web deploy succeeded.
- **The API was rolling at that moment.** Deploy API run 52183912036 (head `d7aa315af`) ran `Deploy container image + worker` 23:09:58Z → 23:18:25Z and then pinned `deployed 7ff2a3fdb1b011e855260707a8f9eeb1a6fb8d7f and production serves it (it served cacfe9dda51e539fd28ecc4bbd855e7ce9acfef6 before this run)` at 23:18:31Z. Eight API container rolls in the 19:49–23:18Z window took 8m27s–9m33s each (runs 52161485795, 52163565498, 52169253603, 52171667363, 52174661190, 52178312397, 52181835148, 52183912036).
- **Why `/api/health/ready` answers 503 then.** `server/healthRoutes.ts:85`: `res.status(ready?200:503).json({ok:ready,state:ready?"ready":failed?"failed":"validating",...detail,...await common()})`. Boot starts the schema-validation recovery loop without blocking, so a new instance answers 503 `state: "validating"` until its read-only validation passes — `server/schemaReconcile.ts:2816` calls it "the forty second window a container roll hands traffic to", and `server/schemaValidatingGate.ts:1-27` makes product routes answer the same retryable 503 in that window. `server/healthRoutes.ts:102` `/api/health` answers 200 with `commitSha` and `schemaReconcileState` throughout.
- **Why the guard gives up in seconds.** `readLiveApiCommit` (`scripts/require-green-release.mjs:985-1010`) throws immediately on `res.status !== 200` (`:994`, before reading the body's `state`) with `the health endpoint answered HTTP ${res.status}`, and `runSchemaSkewCli` calls it with `attempts: 3, intervalMs: minutes(env.SCHEMA_SKEW_READ_INTERVAL_SECONDS, 2) * 1000` (`:1031`); the helper named `minutes` (`:1316`) returns the positive number itself, so the default interval is 2 s and the three attempts span ~4 s plus request time. The workflow step passes only `WEB_SHA` (`.github/workflows/deploy-pages.yml:322-326`). The observed run spent 20.16 s in the step: three fetches, all 503.
- **The sibling wait already treats the same 503 as transient.** `waitForApi` (`scripts/rollbackTarget.mjs:200-219`) catches `the live API could not be read: the health endpoint answered HTTP 503`, logs `waiting: …` and retries for up to 12 minutes (`RELEASE_API_WAIT_MINUTES: "12"`, `.github/workflows/deploy-pages.yml:223`). The schema-skew guard, which runs after it in the same workflow, has no wait.
- **Existing tests do not pin it.** `scripts/requireGreenRelease.test.ts:1658-1676` ("fails closed when the live API commit cannot be read") serves a 200 `{ok:false,state:"degraded"}` answer; no test serves a 503, and no test pins a wait.
- **Not covered.** Board rows (`docs/plans/rows/`, through 1687 on main `5fae3dee6`) and every open pull request's files (through #6294) checked 28 Dec 2026 name no schema-skew 503 handling: `PROCESS-api-schema-skew-guard` (D-1258) built the guard; `DEPLOY-web-own-target` (D-1119) and `DEPLOY-web-api-target-chase` (D-1461) are the target and wait path; the `DEPLOY-validating-503`/`DEPLOY-validating-window` commits (`014db45c8`, `4a88b44c1`) are the API-side 503 gate and diagnostics.

## What to build (`owns`)

- **`scripts/require-green-release.mjs`** — in the schema-skew live-API read (`readLiveApiCommit` / `runSchemaSkewCli`), treat an HTTP 503 from `/api/health/ready` as waiting rather than terminal: keep polling at `SCHEMA_SKEW_READ_INTERVAL_SECONDS` (default 2 s) until the answer is 200 ready or a bounded wait expires, `SCHEMA_SKEW_WAIT_SECONDS` (default 300 s); when the window expires, fail closed with a sentence naming the last HTTP status and body `state` (for example `the health endpoint still answered HTTP 503 "validating" after 300 s`). Every other answer stays fail-closed immediately as today: 200 with `state !== "ready"`, any non-503 status, a missing full SHA or non-JSON. Keep the `REL-api-schema-skew` refusal text, the step name and the workflow env unchanged (the optional `SCHEMA_SKEW_*` overrides exist for tests, like `RELEASE_GATE_*`).
- **`scripts/requireGreenRelease.test.ts`** (red first) — in the `require-green-release.mjs --schema-skew as a process` block (keeping the existing small `SCHEMA_SKEW_READ_INTERVAL_SECONDS`): a server that answers `503 {ok:false,state:"validating",service:"skipwait-api",commitSha}` for its first three `/api/health/ready` reads and then 200 ready with the API commit reaches the real skew verdict and names the file and field (fails before: the old code stops at `could not be read … HTTP 503`); a server that answers `503 validating` forever fails closed after a small `SCHEMA_SKEW_WAIT_SECONDS` window with `validating` and the window named; the existing "fails closed when the live API commit cannot be read" case (200 `degraded`) stays green and fails immediately.
- **`docs/plans/REL-schema-skew-validating-wait.md`** and its row file **`docs/plans/rows/1700-REL-schema-skew-validating-wait.json`** — row state only.

Not in scope: any schema, migration, route list, API shape, workflow env, switch, environment-contract key, package, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change; the guard stays fail-closed when it cannot compare.

## 10/10 precheck (D-437)

- **Any deploy:** the wait applies to the schema-skew step alone; the workflow's other steps and env stay as they are; a dead or failed API still refuses within the bounded window.
- **Empty, error, offline:** a missing or non-JSON answer, a 200 `degraded`/`failed` state and any non-503 status fail closed immediately as today; a 503 that never clears fails closed when the window expires with the last state named.
- **Truth (D-153):** the refusal sentence names what was actually observed (status and state, or the skew's file and field), never a generic "could not be read" when the API only said it was not ready yet.

## Acceptance

- Red-first tests fail before the change and pass after; the existing schema-skew tests stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build`, the focused `pnpm vitest run scripts/requireGreenRelease.test.ts` and required CI on the exact head pass (D-082).
- No schema, migration, route list, API shape, workflow env, switch, environment-contract key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `5fae3dee6`: `scripts/require-green-release.mjs:985-1010,1016-1035,1316`; `scripts/rollbackTarget.mjs:200-219`; `server/healthRoutes.ts:85,102`; `server/schemaReconcile.ts:2816`; `server/schemaValidatingGate.ts:1-27`; `scripts/requireGreenRelease.test.ts:1658-1676`; `.github/workflows/deploy-pages.yml:223,322-326`.
- Actions runs: 52186402087 (Deploy Web, failed at the schema-skew step 23:18:04Z), 52183912036 (Deploy API, deployed `7ff2a3fdb` over `cacfe9dda` at 23:18:25Z), and the eight API rolls 52161485795, 52163565498, 52169253603, 52171667363, 52174661190, 52178312397, 52181835148, 52183912036; incident #6290.
- D-1510, D-1258, D-212, D-1461, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REL-schema-skew-validating-wait: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 7c3d — 2026-12-28 — branch agent/queue/rel-schema-skew-validating-wait; red-first tests and the bounded 503 wait pending.
- Registered 28 Dec 2026 by CEO review under D-085 and D-515 (open incident follow-up and release reliability): row `todo`, `syncedTo: D-1510`, no dependencies. No code change; packet is the build handoff.
