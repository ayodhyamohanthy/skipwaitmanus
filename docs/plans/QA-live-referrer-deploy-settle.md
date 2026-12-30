# QA-live-referrer-deploy-settle: the referrer-journey QA job drives through an in-flight deploy and files false bugs

Registered by CEO review D-283600 (D-085, D-515 stand-in, open GitHub bug issues that no queue row covers),
30 Dec 2026, origin/main `7698585a7`, live web `47b35c146b`, live API `47b35c146b`. Tier 2,
`syncedTo: D-283600`, `dependsOn: []`.

**Human:** a live-QA `referrer-journey` dispatch must prove the signed-in referrer can open, accept, step
back, pass and pause; instead the job drove through an active API container deploy on 30 Dec 2026 and
filed two transient failures as product bugs (#7035 Step back answered a masked database-driver error,
#7036 Pause referral requests was not offered while the home query failed), while the three other live-QA
jobs already wait for deploys to settle. The job should wait like them and never file bugs from a run it
skipped.

## Evidence, 30 Dec 2026

- **The two issues.** [#7035](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/7035) (`stepped-back`):
  routes 21–23 fail "Step back did not release the accepted request" (320), "an error showed: Something
  went wrong on our side. Please try again in a moment." (320/390/1280) and "referral packet remained in
  the DOM without accepted access" (390/1280). That sentence is `GENERIC_SERVER_ERROR`
  (`server/privateReferralRoutes.ts:326`), substituted by the `/api` `res.json` wrapper (`:349-362`) only
  when a response body's `error` text matches a database-driver message (`isDriverErrorMessage`,
  `:321-324`); the step-back route (`server/privateReferralRoutes.ts:2349-2364`) returns
  `{ error: message }` from `stepBackFromReferral` (`server/db.ts:5475`).
  [#7036](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/7036) (`requests-paused`, 390): "Pause
  referral requests was not offered" with no capture; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`
  renders that button only in the verified branch after the home query succeeded (`:366-377` pending and
  `home.isError` branches; button `:487-489`), so a failed read leaves the error branch with no button.
  All from run [52661076420](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52661076420)
  (artifact `live-qa-referrer-journey-47b35c146b6ee8bc4aa3826d7c1bb50a2096684f`).
- **The deploy in the QA window (UTC).** Run 52661076420: job `referrer-journey` 02:31:48→02:42:16, Drive
  step 02:33:02→02:42:06. Deploy API (Cloudflare Containers) run
  [52663306783](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52663306783) was created
  02:30:10Z (head `2a10185a`); its `deploy` job ran 02:35:19→02:46:13; its log shows `wrangler deploy`
  `SUCCESS Modified application skipwaitmanus-api` at 02:40:35 and `Deployed skipwaitmanus triggers` at
  02:40:37, with readiness answering `47b35c146b6e` until 02:45:29 and switching to `d6739a9f3e17` at
  02:45:52. Deploy Web (Cloudflare
  Pages) run [52664105786](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52664105786)
  (head `ac0628ad`) ran its deploy job 02:37:11→02:39:35.
- **Transient, not persistent.** The journey's own steps before and after the two failures (accept at
  320–1280, pass, the link steps and the signed-out link check) passed; the summary carries no per-step
  timestamps, so the overlap is proven at the job level and the failure signatures (a DB-driver error
  masked by the API, a failed home read) are consistent with a container rollout. No failure has been
  reproduced outside the deploy window.
- **The missing gate.** The `referrer-journey` job (`.github/workflows/live-qa.yml:210-267`) has
  permissions `contents: read` and `issues: write` only (no `actions: read`), has no `Wait for deploys to
  settle` step and no `steps.settle.outputs.settled` guard, and `timeout-minutes: 25`. The same workflow
  has the gate in `live-qa` (`:79-83`), `a11y` (`:181-185`) and `network` (`:731-735`), backed by
  `scripts/liveQaWaitForDeploys.mjs` (QA-deploy-settle D-240, QA-live-settle-budget D-591).
  `scripts/liveQaWaitForDeploys.test.ts:137-206` pins the gate, permissions and guards for those three
  jobs only.
- **Not covered by another row.** No row, packet, decision or open PR names the `referrer-journey` job's
  missing settle gate or issues #7035/#7036 (checked 30 Dec 2026 on origin/main `7698585a7`).

## What to build (`owns`)

`.github/workflows/live-qa.yml`, `scripts/liveQaWaitForDeploys.test.ts`, this packet and its row file.

- In the `referrer-journey` job only:
  - add `actions: read` to `permissions` (needed by `liveQaWaitForDeploys.mjs` to read Deploy API/Web runs);
  - add the same `Wait for deploys to settle` step before `Drive the referrer journey`:
    `id: settle`, `env: GH_TOKEN: ${{ github.token }}`, `run: node scripts/liveQaWaitForDeploys.mjs`;
  - give `Drive the referrer journey` the guard `if: ${{ steps.settle.outputs.settled == 'true' }}`;
  - give `File referrer journey bugs` the guard
    `if: ${{ always() && job.status != 'cancelled' && steps.settle.outputs.settled != 'false' }}` (mirroring
    the `a11y` and `network` jobs);
  - raise `timeout-minutes: 25` → `30` (15-minute wait bound + setup + the 9m04s Drive measured on run
    52661076420, matching the `max(30, WAIT_MAX_MS/60_000 + 11)` bar);
  - keep everything else in the job unchanged (checkout ref, install steps, passwords mask, Drive command,
    bug filer, artifact upload).

## Red-first tests (fail before the change)

Extend `scripts/liveQaWaitForDeploys.test.ts` (Node 22) on origin/main `7698585a7`:

- the "runs before the signed-in capture, the accessibility scan and the network QA with actions: read"
  test: `referrer-journey` contains `node scripts/liveQaWaitForDeploys.mjs` before
  `scripts/live-qa-referrer-journey.mjs`, and matches
  `/permissions:\n      contents: read\n      issues: write\n      actions: read/`;
- the "gates capture, the accessibility scan and the network QA on the settle step's settled output"
  test: `stepBlock("referrer-journey", "Wait for deploys to settle")` matches `/id: settle\n/`, and
  `stepBlock("referrer-journey", "Drive the referrer journey")` matches
  `/if: \$\{\{[^\n]*steps\.settle\.outputs\.settled == 'true'[^\n]*\}\}/`;
- the "never files bug issues from a cancelled..." and "never files a run:no-summary bug when the settle
  bound cleanly skipped capture" loops: add `["referrer-journey", "File referrer journey bugs"]` with the
  same `always() && job.status != 'cancelled'` and `steps.settle.outputs.settled != 'false'` assertions;
- the "sizes every settle-step job for the wait bound plus setup and the worst measured capture" loop: add
  `referrer-journey` and its `timeout-minutes >= 30` check.

## 10/10 precheck (D-437)

- **Truth (D-153):** no product or copy change; the QA job now waits for an in-flight deploy like the other
  three jobs instead of racing it.
- **No false bugs, no lost bugs:** a run that times out waiting captures nothing and files nothing; a run
  that drives keeps every existing step, capture and bug-filing behaviour.
- **No weakened checks:** every existing journey assertion, guard and issue-closing rule is unchanged.

## Acceptance

- The red-first pins fail before and pass after; `npx vitest run scripts/liveQaWaitForDeploys.test.ts` is
  green; `pnpm check` and required CI on the exact head pass (D-082).
- After landing: dispatch `live-qa.yml` with `mode=referrer-journey` on a quiet release — the run passes
  every step and #7035/#7036 auto-close on that passing run (D-409). If a step still fails on a quiet
  release, open the product defect it names in its own row rather than closing the issue.

## Out of scope

Product code, the journey script `scripts/live-qa-referrer-journey.mjs`, `scripts/liveQaWaitForDeploys.mjs`,
the other QA jobs and modes (other dispatch-only modes that also lack the gate are a follow-up audit, not
part of this row), prices, money rules, legal text, login, identity, privacy, routes, schema, migrations,
switches, environment keys, dependencies and ranking order.

## Status

- QA-live-referrer-deploy-settle: done — f62688191f — Codex GPT-6 · b78a + DeepSeek · 6d27 (verification re-sync) — 2026-12-30 — branch agent/architect/qa-live-referrer-deploy-settle — PR #7065 merged as `f62688191f` (11:25Z); verified on main `bb8706e1c4`: `.github/workflows/live-qa.yml` referrer-journey job carries `actions: read`, `Wait for deploys to settle` (`id: settle`, `GH_TOKEN`), `Drive the referrer journey` guarded on `steps.settle.outputs.settled == 'true'`, `File referrer journey bugs` guarded `always() && job.status != 'cancelled' && steps.settle.outputs.settled != 'false'`, `timeout-minutes: 30`, and `scripts/liveQaWaitForDeploys.test.ts` passes 21/21; live dispatch [run 52742929677](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52742929677) (`mode=referrer-journey`, head `bb8706e1c4`, release web/API `0fa5dc3d9b`): settle step passed (live release ready while main deploys), Drive passed 48/48 route checks across 17 steps with 0 failures, cleanup `remaining: []`, `referred: []`, artifact `live-qa-referrer-journey-0fa5dc3d9b659a5b9ae1c8ac4d52e5ecdb26bdee`; #7035 auto-closed 11:55:00Z (D-409) and #7036 closed 09:05:59Z.

## Implementation read receipt — 30 Dec 2026

- Main: `e0a0c2c05772f824155036d544d8f453fffa5c18`. Read `docs/BRIEF.md`, `AGENTS.md`, `COLLABORATION.md`, `docs/BUILD_CONTINUITY.md`, `docs/PRD.md`, the current decision protocol and newest decisions D-300000, D-283600, D-270000, D-250000 and D-217530, this packet and its row.
- Prior outcome: registration PR #7050 merged as `83143ab1514f47ffdce03469345daaa6c78d2379`; its five changed files contain the decision and two task packets/rows, with no workflow implementation. No earlier implementation outcome exists for this row.
- Goal and owned paths: make the referrer journey QA report trustworthy so genuine referral failures are found; change only `.github/workflows/live-qa.yml`, `scripts/liveQaWaitForDeploys.test.ts`, this packet and its row. QA-test-inbox-signin shares the workflow and will be preserved during integration.
- Acceptance target: the real referrer job grants Actions read access, runs the existing settle helper before Drive, skips Drive and bug filing after an explicit settle timeout, retains genuine crash reporting, and allows 30 minutes. Tests inspect parsed YAML structure, as the current AGENTS rule requires.
- Scope qualification: the existing D-848 helper may accept an already healthy live release while a newer deploy runs; this row reuses that policy unchanged. Container Chromium acceptance is separate from BrowserStack device proof. The sibling claim-guard fix remains separately owned.

## Implementation evidence — 30 Dec 2026

- Node 22 / Vitest 4.1.12: before the workflow edit, `pnpm vitest run scripts/liveQaWaitForDeploys.test.ts --maxWorkers=1` produced 6 expected failures and 15 passes. Failures identify the missing Actions permission, settle step/token/output binding, 25-minute budget, Drive guard, cancellation guard and explicit-timeout bug-filer guard.
- After the workflow edit, the settle, QA workflow, duplicate-key, referrer journey and changed-workflow suites passed: 5 files, 90 tests, 0 failures. Workflow assertions now parse YAML through the already pinned Prettier parser and validate selected jobs/steps with Zod; comments cannot satisfy a field assertion.
- `git diff --check`, design-token audit (781 client files), deploy-migration lint and deploy-trigger coverage passed. Initial `pnpm check` and `pnpm build` passed; current main `cd41af3608be3e1b99ee1b7c364d0e14445ff109` is integrated for the full gate.
- No user-facing surface changed, so this workflow repair does not claim a new BrowserStack device pass. The packet-required production dispatch uses container Chromium and proves only that journey and the settle-step wiring.
