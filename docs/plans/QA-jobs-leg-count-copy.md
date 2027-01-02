# QA-jobs-leg-count-copy: the admin-jobs-readback Live QA entry still says "five admin jobs legs" and the runner header says "four remaining", after the sixth (#7519 run-record) leg landed

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/qa-admin-jobs-leg-count-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** an agent reading the `admin-jobs-readback` Live QA job log sees `PASS (five admin jobs legs and the /admin Jobs coverage and demand panels at 1280, 390 and 320)` while the summary artifact holds six legs and the runner's own line prints `six admin jobs legs`; the two file headers say "five admin-gated legs" and "the four remaining admin-gated jobs legs" above a six-item list. The counts should match the six legs the mode actually runs.

## Evidence (1 Jan 2027; origin/main `484f0e3fbd`; code, tests and a live QA run log read)

- **Entry PASS line says five.** `scripts/live-qa-admin-jobs.mjs:17` prints `PASS (five admin jobs legs and the /admin Jobs coverage and demand panels at 1280, 390 and 320)`. `scripts/liveQaAdminJobs.mjs:1403` prints `PASS (six admin jobs legs and the /admin Jobs coverage and demand panels at 1280, 390 and 320)`. Live QA run 53043048909 (31 Dec 2026 21:45–21:48Z) logged the entry's five-leg line while its `summary.json` carried six legs: `boundedRefusal`, `registryPreview`, `coverage`, `jobTech`, `demandRanking`, `runRecord`.
- **Entry header comment says five and omits the sixth leg.** `scripts/live-qa-admin-jobs.mjs:4` "proves the five admin-gated legs: bounded job-source refusal, registry import preview, jobs coverage API and the /admin Jobs coverage panel …, the JobTech live readback, and the admin wish-demand ranking API, /admin/flow-health demand panel and D-36000000 exclusion rule" — no `#7519` run-record readback.
- **Runner header comment says four and lists six.** `scripts/liveQaAdminJobs.mjs:3` "proves the four remaining admin-gated jobs legs in one run:" then items 1-6, item 6 `D-707 / #7519 run-record readback` (`:18-20`).
- **The sixth leg.** `scripts/liveQaAdminJobs.mjs:1251` `runRecordLeg` reads `GET /api/admin/jobs` latest `job-catalog-sync` run terminal and `GET /api/admin/activity?action=scheduled_job.run_notes` `publish:` notes; added by PR #7723 (merge `0c09e93bd`, 20:19:29Z).
- **Tests today.** `scripts/liveQaAdminJobs.test.ts:733` names only the command `node scripts/live-qa-admin-jobs.mjs`; no pin reads the entry PASS line or the header leg counts; `:620-640` pins the runner summary line only.
- **Not covered** (1 Jan 2027, origin/main `484f0e3fbd`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): no row, packet, decision or open PR names this copy drift; `QA-admin-jobs-run-record-readback` (D-300000000000000000000000000000000000000000, done) is the leg itself; no open PR touches `scripts/live-qa-admin-jobs.mjs` or `scripts/liveQaAdminJobs.mjs`.

## What to build (`owns`)

`scripts/live-qa-admin-jobs.mjs`, `scripts/liveQaAdminJobs.mjs`, `scripts/liveQaAdminJobs.test.ts`, this packet and its row file.

- **`scripts/live-qa-admin-jobs.mjs`** — PASS line says `six admin jobs legs` (match `scripts/liveQaAdminJobs.mjs:1403`); the header comment says six legs and adds the `#7519` run-record readback (`GET /api/admin/jobs` latest `job-catalog-sync` run terminal + `publish:` notes in `scheduled_job.run_notes`).
- **`scripts/liveQaAdminJobs.mjs`** — header comment `:3` says `the six admin-gated jobs legs in one run`. Comment only; no logic or summary change.
- **`scripts/liveQaAdminJobs.test.ts`** — red-first pins: `scripts/live-qa-admin-jobs.mjs` text carries `six admin jobs legs` and not `five admin jobs legs`; the runner header says `six admin-gated jobs legs` and the runner PASS line says `six admin jobs legs`; existing pins stay green.
- **No change to** the checks, routes, summary schema or markdown, workflow, QA demo accounts, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

**Not in scope:** `scripts/liveQaAdminJobs.mjs` leg logic, the workflow, the summary artifact, the docs/qa verification page, any other Live QA mode, any other file.

## Red-first check (fails before the change)

The new pin fails before the change: `scripts/live-qa-admin-jobs.mjs` carries `five admin jobs legs` and no `six admin jobs legs`; `scripts/liveQaAdminJobs.mjs:3` says `four remaining`. They pass after.

## 10/10 precheck (D-437)

- **Any agent reading the log:** the `admin-jobs-readback` PASS line and both headers state the six legs the mode actually runs.
- **Truth (D-153):** no count contradicts the summary's six legs.
- **Privacy:** no data, payload or secret change.
- **No new cost or risk:** copy only; no schema, migration, switch, dependency or capture change.

## Acceptance

- Red-first pin fails before and passes after in `scripts/liveQaAdminJobs.test.ts`; focused suite green; `pnpm check` and required CI on the exact head pass (D-082).
- The entry PASS line prints `six admin jobs legs`; both header comments say six and the entry lists the `#7519` run-record leg; no other copy or logic changes.

## Sources

- Code on origin/main `484f0e3fbd`: `scripts/live-qa-admin-jobs.mjs:1-20` (`:4`, `:17`); `scripts/liveQaAdminJobs.mjs:1-21` (`:3`, `:18-20`), `:1251`, `:1403`; `scripts/liveQaAdminJobs.test.ts:620-640`, `:733`.
- Live QA run 53043048909 (`summary.json` legs: `boundedRefusal`, `registryPreview`, `coverage`, `jobTech`, `demandRanking`, `runRecord`; log line `admin-jobs-readback QA: PASS (five admin jobs legs …)`).
- Decisions: D-10000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000, D-1200000000, D-50000000000, D-300000000000000000000000000000000000000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Build (1 Jan 2027, Claude Code · db76)

- **Red first.** Three new pins in `scripts/liveQaAdminJobs.test.ts` (`leg count copy matches the legs the runner runs`). The count comes from the runner's own leg loop (`["<key>", () => <name>Leg(context)]` entries, six today), so the copy is checked against what one run actually proves. The pins check the PASS literals in both files, both header comments and the runner header's numbered list (1-6). Before the change, 2 of 3 failed: the entry PASS line said `five admin jobs legs`, and the runner header said `four remaining`.
- **Change.** `scripts/live-qa-admin-jobs.mjs` now says six in its PASS line, and its header names the D-707 / #7519 run-record leg. The `scripts/liveQaAdminJobs.mjs:3` header says `the six admin-gated jobs legs in one run`. These are comment and string edits only; no leg logic, summary, workflow or route changed.
- **After.** `scripts/liveQaAdminJobs.test.ts` passes 45/45.

## Status

- QA-jobs-leg-count-copy: done — faa60b17a — verified 2027-01-01 (verification re-sync, D-986) by DeepSeek · ae7f against main `a1be44659` (dispatch sha; `5e242ac8e8` at verification) — [PR #7811](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/7811) (merged 2027-01-01T00:10:34Z as `faa60b17a`, an ancestor of main and of live API `9557fa3699c7a99f6578a462a711a3b84526c37f`); exact-head required CI passed (typecheck, unit tests shards 1-3, unit+component+route, e2e journey shards 1-4, production build, queue checks, release captures plan, CodeQL and Analyze success). Merged diff touches only the four owned files and is copy/comments: `scripts/live-qa-admin-jobs.mjs` PASS line prints `six admin jobs legs` and the header says six legs plus the D-707 / #7519 run-record readback; `scripts/liveQaAdminJobs.mjs:3` says `the six admin-gated jobs legs in one run`; `scripts/liveQaAdminJobs.test.ts` adds red-first pins reading the count from the runner's own six-leg loop and passes 45/45 on the merged head. Live: dispatched `live-qa.yml` on main (`mode=admin-jobs-readback`) as run [53105084767](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53105084767) — success; job log 2027-01-01T07:55:04Z `admin-jobs-readback QA: PASS (six admin jobs legs and the /admin Jobs coverage and demand panels at 1280, 390 and 320)`; artifact `live-qa-admin-jobs-readback-9557fa3699c7a99f6578a462a711a3b84526c37f` `summary.json` legs `boundedRefusal`, `registryPreview`, `coverage`, `jobTech`, `demandRanking`, `runRecord`, `failures: []`. No runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
