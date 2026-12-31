# QA-live-account-lease-release: a finished live-QA run keeps the D-393 demo-account lease while its release job waits for a runner, and a waiting run's 60-minute lease wait can end without it ever starting

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000000000000000000000.md) · row `docs/plans/rows/10000000000000000000000-QA-live-account-lease-release.json` · branch `agent/queue/qa-live-account-lease-release` · no dependencies.

**Human:** every live proof — the manual `mode=agent` run, the signed-in capture after a deploy, the real-device journey — shares the fixed D-393 demo seeker and referrer through the `qa-demo-account-lease` tag (`D-150000000`). When a run has finished its demo-account work, the accounts are free; today the lease stays held until its separate `demo-accounts-lease-release` job gets a runner, and the run reports `status: "queued"`, which the waiter reads as a live holder. A queued run therefore waits behind a finished run, and its 60-minute wait can end in `this run did not start`.

## Evidence (31 Dec 2026; origin/main `c622c205af201cb00a7be902ceb0c54d66b78b2d`; live API/web `e21370c0dd09ed7430c226d80454187b59b8769e`; GitHub Actions runs, jobs and job logs read through `gh api`; code read)

- **How the lease works.** `scripts/liveQaAccountLease.mjs:127-229` acquires the tag `refs/tags/qa-demo-account-lease` (with a TTL and a holder message `{runId, workflow, expiresAt}`); both workflows release it in a separate `demo-accounts-lease-release` job with `if: always()` (`.github/workflows/live-qa.yml:1139-1153`, `.github/workflows/live-qa-devices-live.yml:356-370`). The waiter steals a tag whose holder run is `completed` or missing (`holderRunConcluded`, `:54-58`) and a tag whose TTL expired.
- **A finished holder still reads as live.** `readRunState` (`:116-124`) reads only `/actions/runs/{id}`; `holderRunConcluded` returns true only for `run.status === "completed"`. A run whose only remaining job is the queued release job reports `status: "queued"`: observed 13:18:23Z on run `52966321590` (`status=queued`, `conclusion=null`, `updated_at=13:15:54Z`) after its `live-qa` job had completed/success at `13:15:54Z`. The takeover branch (`:204-211`) cannot fire, and the wait notice keeps naming that run (`:212`).
- **Measured hold on run `52966321590`.** `live-qa` completed/success `13:15:54Z`; `demo-accounts-lease-release` was queued until `13:33:42Z`, ran 25 s, completed `13:34:07Z` — 18 min 13 s after the last demo-account job finished. Waiting manual `mode=agent` run `52968959652` (lease job started `13:06:36Z`, polling throughout) acquired the lease at `13:34:09Z`.
- **A queued run's wait expired without starting.** `live-qa.yml` `mode=agent` run `52954232058` (workflow_dispatch on `f7973b490`, created `11:12:30Z`) ran its lease job `11:57:26Z` → `12:57:46Z`; its log reads `11:57:47Z ##[notice]waiting for the demo-account lease (run 52959657291 holds the demo-account lease until 2026-12-31T14:57:17.477Z)` and `12:57:45Z ##[error]the D-393 demo accounts are still held after 60 minutes (run 52966321590 holds the demo-account lease until 2026-12-31T15:52:09.146Z); this run did not start`. `DEMO_ACCOUNT_LEASE_WAIT_MS = 60 * 60_000` (`:15`); the error is `:227`.
- **The chain of holders across that hour.** `52953075898` (signed-in) cancelled at its 30-minute job timeout `11:35:13Z`; `52953700887` (device) lease job started `11:08:52Z`, acquired `11:36:28Z`, devices failed `11:54:32Z`, release completed `11:55:01Z`; `52959657291` (device) acquired `11:57:17Z`; `52961231160` (manual device) lease job started `12:04:23Z`, acquired `12:17:45Z`, devices failed `12:48:56Z`, release completed `12:52:10Z`; `52966321590` (signed-in) acquired `12:52:09Z`; `52968959652` acquired `13:34:09Z`. Releases are races among 1.5 s + jitter polls (`:21-22`); the queued manual run lost each one.
- **Runner backlog compounds the hold.** On `52968959652` the `demo-accounts-lease` job queued `13:02:05Z`→`13:06:25Z` and the `agent` job queued 18 min 14 s (`13:34:09Z`→`13:52:23Z`); release jobs queued minutes (`52966321590`: 17 min 48 s; `52961231160`: 2 min 55 s). The CI runner backlog is `PROCESS-ci-main-queue` (D-1600000000000000), not this row.
- **The late release is safe to race.** `releaseDemoAccountLease` (`:231-249`) deletes the tag only when its message names its own `runId`; a release job that runs after another run took the tag deletes nothing.
- **Not covered** (31 Dec 2026, origin/main `c622c205af`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): D-150000000 (`QA-live-account-exclusivity`, row done) registered the lease and the poll jitter; no open row, decision or open PR owns `scripts/liveQaAccountLease.mjs` or `scripts/liveQaAccountLease.test.ts`; open PRs #7182, #6473, #6472 and #6468 touch `.github/workflows/live-qa-devices-live.yml` only and none touches the lease script or its test.

## What to build (`owns`)

`scripts/liveQaAccountLease.mjs`, `scripts/liveQaAccountLease.test.ts`, this packet and its row file.

- **A finished-usage rule beside the concluded-run rule.** Export `DEMO_ACCOUNT_LEASE_RELEASE_JOB = "demo-accounts-lease-release"` and `holderUsageConcluded(run, jobs)`:
  - `holderRunConcluded(run)` → true;
  - otherwise only when `run.status === "queued"`, `jobs` is a non-empty array of job objects, every job other than `demo-accounts-lease-release` has `status === "completed"` (skipped counts as completed), and a `demo-accounts-lease-release` job exists with `status` `queued` or `waiting` — never `in_progress`, so the release step cannot already have read the holder's tag;
  - any unreadable answer (`null`, `undefined`, non-array, empty, malformed, or a non-`queued` run) → false, keeping the existing "an unreadable answer is not a licence to steal" rule.
- **`readRunState`** — when the run's `status` is `queued`, also read `GET /actions/runs/{id}/jobs` and return the `jobs` array (`null` when unreadable); keep the one-read-per-30 s holder cache.
- **Waiter** — take over the lease when `holderRunConcluded(holderRun) || holderUsageConcluded(holderRun, holderRun?.jobs)`. Keep the existing notice for a completed run and add a notice naming the queued release job for the new case. Leave `releaseDemoAccountLease` unchanged (it already deletes only its own run's tag).
- **No weakening:** keep the D-393 demo-only accounts, lease TTL, poll timing, workflow triggers/jobs/permissions/secrets, every proof step and the release guard unchanged.

## Red-first test (fails before the change)

- `scripts/liveQaAccountLease.test.ts` imports `holderUsageConcluded` (missing on current main → fails) and pins: completed run true; missing run true; queued run with every non-release job completed (including `skipped`) and the release job `queued` true; queued run with a usage job `queued`/`in_progress` false; queued run whose release job is `in_progress` false; `in_progress` run false; `null`/`undefined`/malformed/empty jobs false.
- Existing `holderRunConcluded`, `leaseHolderFromMessage` and `parseLeaseRefSha` pins stay green.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy or user-facing claim changes.
- **Any entry path and network:** the workflows keep their triggers, jobs, permissions, secrets and timeouts; the waiter reads one more endpoint only while the holder run is `queued`, cached per holder for 30 s.
- **Empty, error, offline:** an unreadable jobs answer never steals; a release job already running is never raced; the late release deletes nothing once another run holds the tag.
- **Trust:** a proof run starts as soon as the previous run's demo-account jobs finish, not when the runner queue reaches its release job.

## Acceptance

- Red-first `scripts/liveQaAccountLease.test.ts` fails before the helper and passes after; `scripts/liveQaAccountLease.test.ts` and `scripts/liveQaWorkflows.test.ts` green on the branch merged with `origin/main`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `node scripts/check-deploy-triggers.mjs`, `bash scripts/lint-deploy-migrations.sh` and required CI on the exact head pass (D-082).
- After merge (workflows run the script from `main`): a live-QA wait takes over a holder whose demo-account jobs have all completed while its release job is still queued, the log carries the new notice, and the late release deletes no other run's tag (observed in the next lease contention window and recorded in this packet's Status).

## Not in scope

`.github/workflows/live-qa.yml`, `.github/workflows/live-qa-devices-live.yml` (open PRs #7182/#6473/#6472/#6468 touch the devices workflow), `scripts/live-qa-agent.mjs`, the other live QA scripts, the lease TTL and poll constants, the CI runner backlog (`PROCESS-ci-main-queue`), the D-393 account policy or replenishment, the approval, spending, grant and identity rules, schema, migration, switches, environment keys, dependencies, prices, money, login rule, privacy text, legal text and ranking order.

## Status

- QA-live-account-lease-release: done — 179c574b87 — DeepSeek V4.1 Flash 1214 · 7b07 — 2026-12-31 — branch agent/queue/qa-live-account-lease-release — holderUsageConcluded + queued-holder jobs read; red-first 6 failed then liveQaAccountLease 17/17 and liveQaWorkflows 32/32 pass; pnpm check, design-token-audit, lint-deploy-migrations and check-deploy-triggers pass; post-merge live lease-contention observation follows landing.
