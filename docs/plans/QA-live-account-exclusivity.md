# QA-live-account-exclusivity: live-QA workflows share the D-393 demo accounts with no exclusivity, so a real-device journey races the signed-in agent run and `revoke-no-side-effect` fails on a request that is not its own

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-150000000.md) · row `docs/plans/rows/150000000-QA-live-account-exclusivity.json` · branch `agent/queue/qa-live-account-exclusivity`.

**Human:** every agent release proof and every scheduled accessibility/network check assumes it owns the D-393 demo seeker and referrer for its run. Two workflows can drive those two accounts at once, so a green journey can fail on another run's request and a real failure can hide behind the noise. Giving the demo accounts one clean owner per run makes the live proof trustworthy again.

## Evidence (31 Dec 2026; origin/main `dcad79f2aa`; GitHub Actions runs read through `gh run`; code read)

- **The live agent run passed every step but one race-sensitive check.** Manual `live-qa.yml` `mode=agent` run `52856165901` (main `b64bc573`, workflow_dispatch 30 Dec 22:48:20Z) passed `seeker-approves`, `request-created` (`new requests [831], expected [831]`), `assistant-origin`, `agent-reads-own`, `capture-queue-assistant-label-1280.png` and `-390.png`, `keyed-debit`, `approval-retry-single-debit`, `seeker-declines`, `decline-no-side-effect` (`requests 807, new [831], ledger unchanged true`, 22:52:52Z), `grant-revoke-*`, `send-request-revoke`, `revoke-refused-1280` and `revoke-refused-390` (both `HTTP 403; This agent's access was revoked`), and `cleanup ok`. It failed only at `revoke-no-side-effect` (`requests 808, approval pending`, 22:53:26Z). That step asserts `mineAfterRevoked.length === revokedBefore.length` and byte-identical full `GET /api/credits/ledger` payloads across the two refused clicks; the request count rose from 807 at 22:52:52Z to 808 at 22:53:26Z while both clicks answered 403 `grant` and the approval stayed `pending`.
- **The concurrent writer was real-device Live QA.** Two `live-qa-devices-live.yml` runs on main overlapped the agent run: `52856153687` (workflow_run from Deploy Web; created 22:48:16Z; devices job install 22:50:41Z, device sessions recorded 23:07:49Z, `devices` job failure) and `52853672740` (created 22:31:52Z, `devices` job failure, completed 22:50:04Z). `e2e/devices/journeys.ts:3`: "seeker: signs in, searches a company, opens it, and sends a referral ask". `.github/workflows/live-qa-devices-live.yml:105,221` passes `secrets.REVIEWER_SEEKER_PASSWORD` and `REVIEWER_REFERRER_PASSWORD` — the same D-393 demo accounts; run `52856153687` recorded real iPhone 16 Pro Max sessions (one passed, one failed).
- **Two concurrency groups, no exclusivity.** `.github/workflows/live-qa.yml:35` is `group: live-qa`; `.github/workflows/live-qa-devices-live.yml:64` is `group: live-qa-devices`. GitHub serializes only within one group, so the two workflows run concurrently against the same accounts. `live-qa-devices.yml:28` uses `group: live-qa` (serialized with live-qa.yml); `banded-test-card-qa.yml` (workflow_dispatch only, group `banded-test-card-qa`) and `reviewer-qa-passwords.yml` (workflow_dispatch only, group `reviewer-qa-passwords`) also reference the demo seeker secret; `deploy-api.yml` uses it only with `reset_reviewer_passwords`.
- **This is not the first race-sensitive assertion.** PR #7280 (merged `474ed13831`) already replaced the list-length checks in `proposal-spends-nothing`, `request-created` and `decline-no-side-effect` with the baseline id set (`newRequestIds`) for the same reason; `revoke-no-side-effect` and `approval-retry-single-debit` still compare raw lengths and byte-identical full ledgers.
- **The planned group split would widen the window.** `QA-live-schedule-concurrency` (D-70000000, PR #7340 merged) proposes keying `live-qa.yml`'s group by trigger and dispatch mode, which would let a `workflow_run` navigate run and a manual `mode=agent` dispatch run concurrently on the same demo accounts too, unless account exclusivity is designed with it.
- **Not covered** (31 Dec 2026, origin/main `dcad79f2aa`; `docs/plans/rows/`, `docs/decisions/` and every open PR's files checked): no row, packet, decision or open pull request names concurrent use of the D-393 demo accounts across live-QA workflows.

## What to build (`owns`)

`.github/workflows/live-qa.yml`, `.github/workflows/live-qa-devices-live.yml`, `scripts/live-qa-agent.mjs`, `scripts/liveQaAgent.mjs`, `scripts/liveQaAgent.test.ts`, `scripts/liveQaWorkflows.test.ts`, this packet and its row file.

- **One exclusivity contract for the D-393 demo accounts.** Choose one mechanism and prove it: a shared lease/guard step (the same bounded wait pattern as `scripts/liveQaWaitForDeploys.mjs`) in every workflow that signs in as the demo accounts, or one shared concurrency group designed together with `QA-live-schedule-concurrency` so scheduled and manual runs are not starved; a long BrowserStack device session must not silently cancel or starve the signed-in journeys.
- **Scope the remaining agent-journey assertions to the run's own request and approval.** Replace the raw-length and byte-identical full-ledger checks in `revoke-no-side-effect` and `approval-retry-single-debit` with checks on the run's own request id, its ledger rows, the approval's pending state and the absence of a request carrying the run's own note text, as #7280 did for the earlier steps.
- **No weakening of the journey:** keep every proof step, the real `/approve` click, the D-393 demo-only accounts, replenishment, cleanup, redaction and the real approval, spending, grant and identity rules.

## Red-first test (fails before the change)

- If the lease/group mechanism is chosen: a pin in `scripts/liveQaWorkflows.test.ts` fails on current main because `live-qa-devices-live.yml` and `live-qa.yml` carry two different concurrency groups and no shared wait/lease step, and passes once the exclusivity contract is in place.
- If the assertion scope is chosen: a pin in `scripts/liveQaAgent.test.ts` fails on current main because `revoke-no-side-effect` still compares `mineAfterRevoked.length === revokedBefore.length` and byte-identical full ledgers, and passes once it compares only the run's own request and approval.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy or user-facing claim changes.
- **Any entry path and network:** the live-QA workflows keep their existing triggers, jobs, permissions, secrets and timeouts; only their mutual exclusion or the journey's assertions change.
- **Empty, error, offline:** a blocked second run waits (bounded) instead of racing; a skipped or cancelled run stays reported as before.
- **Trust:** a passing `mode=agent` run proves the product rather than a quiet sandbox moment; the real-device Live QA the standing rules make default keeps running.

## Acceptance

- Focused red-first pin passes on the branch merged with `origin/main`; `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- A manual `live-qa.yml` `mode=agent` run completes with `seeker-approves` and every later step ok (or the run records the exact blocked step), while a real-device `live-qa-devices-live.yml` run is in progress or completes without disturbing it; report both run ids.
- No change to the workflow triggers, schedule, job conditions, permissions or secrets beyond the chosen exclusivity mechanism; no product, route, copy, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking change.

## Sources

- Code on origin/main `dcad79f2aa`: `.github/workflows/live-qa.yml:35-36`; `.github/workflows/live-qa-devices-live.yml:20-30,64-65,105,221`; `.github/workflows/live-qa-devices.yml:28`; `.github/workflows/banded-test-card-qa.yml:8-9,27`; `.github/workflows/reviewer-qa-passwords.yml:3-4,16`; `e2e/devices/journeys.ts:3`; `scripts/live-qa-agent.mjs` `revoke-no-side-effect`, `approval-retry-single-debit`, `decline-no-side-effect`; `scripts/liveQaAgent.mjs` `newRequestIds`; `scripts/liveQaWaitForDeploys.mjs`.
- GitHub Actions runs read 31 Dec 2026 through `gh run`: `52856165901` (`live-qa.yml` workflow_dispatch, main `b64bc573`), `52856153687` and `52853672740` (`live-qa-devices-live.yml` workflow_run), artifact `live-qa-agent-31cfc0fd`.
- Decisions D-70000000, D-393, D-409, D-591, D-153, D-437, D-434, D-200, D-085, D-515; PRs #7340, #7280; rows `QA-live-schedule-concurrency` (70000000), `QA-live-agent-seeker-approves` (970000).

## Status

- QA-live-account-exclusivity: todo — registered by CEO review (D-085, D-515 stand-in — live QA on the shared D-393 demo accounts), 31 Dec 2026, origin/main `dcad79f2aa`; registration only, fix not implemented.
- QA-live-account-exclusivity: in progress — DeepSeek · a895 — 2026-12-31 — branch agent/queue/qa-live-account-exclusivity
- QA-live-account-exclusivity: done — 19effcc234 — DeepSeek · a895 — 2026-12-31 — demo-account lease job in live-qa.yml and live-qa-devices-live.yml (tag ref refs/tags/qa-demo-account-lease, bounded wait, expiry, release always; every demo job needs it; script scripts/liveQaAgent.mjs --account-lease acquire|release), revoke-no-side-effect and approval-retry-single-debit scoped to the run's own request, note and ledger slice; focused liveQa suite 35 files / 1202 tests and pnpm check pass; live run proof pending deploy.
- QA-live-account-exclusivity: P0 follow-up — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · e087 — 2026-12-31 — branch fix/liveqa-lease-deps — live-qa.yml mode=agent run 52888249530 (main 735368c431) failed at the new demo-accounts-lease job: node scripts/liveQaAgent.mjs imports liveQaJourneyContracts.mjs (zod) and the lease job runs before pnpm install, so every live-QA dispatch died with ERR_MODULE_NOT_FOUND before any journey (log 02:42:29Z). Extracted the lease into dependency-free scripts/liveQaAccountLease.mjs (only node:url); liveQaAgent.mjs re-exports its constants/helpers; live-qa.yml and live-qa-devices-live.yml lease steps run node scripts/liveQaAccountLease.mjs --account-lease acquire|release; scripts/liveQaWorkflows.test.ts pins the new command and that the lease script imports no package (red first: 3 failed, then 59/59 in the two focused files). Proven: copied to an empty /tmp dir with no node_modules, the script runs and reaches its env check; pnpm check passes. Live proof: a fresh live-qa.yml dispatch passes the lease job after merge.
