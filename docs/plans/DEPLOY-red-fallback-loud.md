# DEPLOY-red-fallback-loud: a red main makes a deploy ship an older green commit while the run records success at the tip

Fixes issue [#5879](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5879). Registered by CEO review (D-085; D-515 stand-in, uncovered bug issues; D-212, D-324, D-520 (5), D-1241, D-1293, D-437, D-434, D-153, D-200) on 27 Dec 2026 from main `077798b86`. Tier 2 · no dependencies.

**Human:** Anyone checking whether their fix shipped reads a green Deploy API run and the live site assumes it is on main; when main is red, a green deploy can have shipped a commit many merges behind the tip and the run summary still says success at the tip. Make the fallback and its cause visible where the run is read, and mark the pipeline red when a red main has left more than one merge unshipped.

## Measured, 27 Dec 2026

- Issue #5879 (open, filed 05:09Z) records the incident. Deploy API run [52059899443](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52059899443): `workflow_dispatch`, `head_sha` `4b9bab53d`, created 04:59:39Z, completed **success** 05:15:33Z.
- `resolve-target` log at 05:01:12Z:
  - `deploy target: b05c337c0d8c39d2d1516da14f3f086185b02011`
  - `this run: 4b9bab53d5768b6438a0ea35fee825be892dea23; main tip: 4b9bab53d5768b6438a0ea35fee825be892dea23; production: ec6457d17c650acef069677f79b5ff0ad59f101b`
  - `decision: is_tip=true (production is behind at ec6457d17... and this run carries it forward to b05c337c0...)`
- `b05c337c0` was the newest CI-green commit (CI run 52055089068, success 04:43:03Z) and was **9 first-parent merges / 61 commits** behind the tip `4b9bab53d`. The CI runs for the first-parent merges after it (`eb807b900` through `4b9bab53d`) concluded failure, the earliest already at 04:52:32Z and `c4822e588` at 04:59:00Z, before the 05:01:12Z resolution.
- The failure was the missing `DeferredMount.tsx` catalogue line: `scripts/goalUiCoverage.test.ts` → `AssertionError: expected [ 'DeferredMount.tsx' ] to deeply equal []`, and `client/src/test/goalPagesBoundary.test.ts` → `components/DeferredMount.tsx ... neither goal code nor on the audited list`. Fixed on main by #5880 (`5d9131fe6`, then #5882 `077798b86`), unrelated to this row.
- **The record names the wrong commit.** `.github/workflows/deploy-api.yml:513-518` (`Record sync status in workflow summary`) and `:546,556` (`Notify sync status`) print `${{ github.sha }}` (`4b9bab53d`) as the commit with `status: success`, although production received `b05c337c0`. The `elif [ "$tip" != "$HEAD_SHA" ]` notice at lines 177-183 only fires when main moved after the run's own head was fixed; here `HEAD_SHA == tip`, so only the raw `deploy target:` log line named the older commit. No `GITHUB_STEP_SUMMARY` section named the fallback.
- **Why existing checks missed it.** `scripts/deployTargetDecision.mjs` answers `ship` because production is behind the resolved target; it has no notion of the gap to the tip or a red CI run. `scripts/liveBehindMain.mjs` measures production against the newest CI-green target, so shipping that target closes its gap even while the tip is red. D-1293 (`DEPLOY-catchup-once-target`) makes each head get decided after its own CI; D-1241 makes only blocked decisions red. `PROCESS-deploy-lag-structural` is an owner decision brief. None logs a fallback or fails a check for a red main leaving merges behind.

## The change (`owns`)

1. **New `scripts/deployFallbackReport.mjs` + `scripts/deployFallbackReport.test.ts`** — one tested helper invoked by `resolve-target`:
   - Inputs are the resolved `target`, `tip`, commits in `target..tip` (first-parent order from `git rev-list --first-parent`), and recent `ci.yml` runs on `main` read via the GitHub API with the job's `GITHUB_TOKEN` (bounded `per_page`; `GITHUB_REPOSITORY`/`GITHUB_API_URL` already present). Missing or unreadable API input is reported as unavailable, never invented.
   - When `target != tip`, emit to stdout and `$GITHUB_STEP_SUMMARY`:
     - shipped target and main tip, with the first-parent gap count;
     - when a run for a commit in `target..tip` concluded `failure` / `timed_out` / `startup_failure`: the red commit, CI run URL, failing job and failed step, and the first readable error line (first failure annotation when it is more than the generic exit-code line, otherwise a bounded `--log-failed` read under a short timeout; if neither exposes a line, say `error line unavailable` and keep the job/step);
     - when no run ahead of target concluded red: say newer main CI is still queued/in progress (or not yet reported), not red;
     - sanitize every dynamic string to one line and cap length before writing workflow commands/outputs.
   - Set step outputs `fallback_red` and `fallback_reason` (single-line). `fallback_red=true` **only when** `target != tip`, the gap is **more than one first-parent merge**, and at least one CI run whose head is in `target..tip` concluded `failure`/`timed_out`/`startup_failure`.
   - Export pure formatting/filtering functions and a gateway-injected reader so tests cover every branch without the network.
2. **`.github/workflows/deploy-api.yml`**:
   - Call the helper in `resolve-target` after the target is resolved and the decision is ship/nothing-owed; publish `fallback_red`/`fallback_reason` from `resolve-target.outputs` (keep the existing output names `tip`, `live`, `is_tip`, `target` unchanged).
   - Add a separate job `red-fallback-check` with `needs: resolve-target`, `if: needs.resolve-target.outputs.fallback_red == 'true'`, read-only permissions, and one step printing `::error::${{ needs.resolve-target.outputs.fallback_reason }}` then exiting 1. It does **not** gate `release-gate`, `migrate-db` or `deploy`; the last-green deployment still finishes, and the workflow run conclusion is red with both SHAs in the message.
   - Change `Record sync status in workflow summary` and `Notify sync status` to name `${{ needs.resolve-target.outputs.target }}` as the shipped commit (and the tip when different), not `${{ github.sha }}`. Keep the failure marker/body parseable by the incident notifier (the `workflow:`/`commit:` marker shape existing code matches stays valid). In `scripts/releaseSmoke.test.ts`, extend the `notifyScript` substitution helper to expand `${{ needs.resolve-target.outputs.target }}` (and `${{ needs.resolve-target.outputs.tip }}`) to fixture values so the script compiles and the incident tests still run.
   - Keep target selection, `deployTargetDecision.mjs`, all release gates, triggers, concurrency and existing `behind-check` unchanged.
3. **Red-first tests (`scripts/deployFallbackReport.test.ts`)**:
   - #5879 fixture: target `b05c337c0`, tip `4b9bab53d`, 9 first-parent merges, failed run in range → report names target, tip, gap, red commit, failing job/step, first error; `fallback_red=true`.
   - >1 merge gap with only queued/in-progress runs → report says CI still running; `fallback_red=false`.
   - One merge behind with a red run → loud report; `fallback_red=false`.
   - Failed run whose head is not in `target..tip` → ignored; failed run of the target itself or an ancestor → ignored.
   - Unreadable API/empty run list → honest unavailable line, `fallback_red=false`, no fabricated error.
   - Workflow assertions read parsed YAML structure (job key `red-fallback-check`, its `needs`/`if`, the summary/notification containing `needs.resolve-target.outputs.target`), not prose comments.
4. **This packet**, **`docs/plans/tasks/1489-DEPLOY-red-fallback-loud.json`** and **`docs/plans/assignments.json`**: row state only.

## Never

- Do not deploy a red or unverified commit, change target selection, weaken any release gate, or stop deploying the newest green commit because main's tip is red.
- Do not make raw gap >1 alone fail a normal busy deploy; require a concluded red CI run ahead of the target.
- Do not block or cancel the last-green deploy while the red check fails.
- No product runtime/copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change; no direct push to `main`.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, focused `scripts/deployFallbackReport.test.ts` plus the existing deploy workflow tests (`scripts/deployTargetDecision.test.ts`, `scripts/deployResolveAnchor.test.ts`, `scripts/assertDeployShipped.test.ts`, `scripts/deployApiCatchUp.test.ts`, `scripts/releaseSmoke.test.ts`), and required CI pass on the exact head.
- In a fixture replay of run 52059899443 the run summary and `GITHUB_STEP_SUMMARY` name `b05c337c0`, tip `4b9bab53d`, gap 9, red commit `c4822e588` (or the latest red in range), failing job `unit tests (shard 1/1)` and the first error line; `red-fallback-check` fails with both SHAs; the deploy job itself still succeeds.
- A clean run where `target == tip` writes no fallback section and skips `red-fallback-check`; a fast-forward race (`target != tip`, gap 1) writes the loud summary and stays green.
- The next real run whose target trails the tip shows the shipped target in `Record sync status` rather than `github.sha`.

## Status

- DEPLOY-red-fallback-loud: registered by CEO review (D-515 stand-in) on 27 Dec 2026 for issue #5879; `todo`.
- DEPLOY-red-fallback-loud: re-synced to D-1304 (D-202) — DeepSeek · d1ee — 2026-12-27 — read every decision newer than the D-1295 stamp: D-1296 (`START-smartrecruiters-preview`), D-1297 (`JOBS-workday-work-mode`), D-1299 (`JOBS-catalog-seed-one-helper`), D-1300 (`I18N-language-control`), D-1301 (`JOBS-description-no-reader`), D-1303 (`REFER-accept-ethics-target`) and D-1304 (`REFER-accepted-actions-consent-band`) name other rows and change nothing in this packet, its scope, owns, branches or acceptance; D-1302 is this row's own registration and matches the packet. `syncedTo` advanced to D-1304 in `docs/plans/assignments.json`; docs only, no code or behaviour change.
- DEPLOY-red-fallback-loud: re-synced to D-1321 (D-202) — DeepSeek V4.1 Flash 1214 · 56ba — 2026-12-27 — read every newer decision file on origin/main (D-1296, D-1297, D-1299, D-1300, D-1301, D-1302, D-1303, D-1304, D-1307, D-1310–D-1321): D-1302 is this row's own registration and matches the packet's scope, owns and acceptance; D-1296, D-1297, D-1299, D-1300, D-1301, D-1303, D-1304, D-1307 and D-1310–D-1321 name other rows (START-smartrecruiters-preview, JOBS-workday-work-mode, JOBS-catalog-seed-one-helper, I18N-language-control, JOBS-description-no-reader, REFER-accept-ethics-target, REFER-accepted-actions-consent-band, MONEY-check-billing-site-stamp, DEPLOY-web-cache-headers, REFER-conversation-touch-targets, DEPLOY-web-own-target, ADMIN-baseline-no-transition-scope, MONEY-check-remaining-page-scans, ADMIN-baseline-paid-subscribers, REFER-password-reset-return, START-workday-catalog-preview, NO-SHOW-call-ui, AGENT-ACT-referral-calls, QA-device-accept-stability-ios, GROWTH-perf-budget, PERF-phone-budget-2500-next, AGENT-ACT-resume-remove); D-1310 and D-1312 are Deploy Web rows and leave Deploy API's resolve-target rule and this packet unchanged, and D-1320 advances the perf-budget dependency only. `syncedTo` advances D-1304 -> D-1321 in `docs/plans/assignments.json`; docs only, no code or behaviour change.
- DEPLOY-red-fallback-loud: done — 628fce88d — DeepSeek V4.1 Flash · 8743 (takeover from help · 03ca; earlier helper + red-first tests by e3ce/03ca) — 2026-12-27 — branch agent/queue/deploy-red-fallback-loud. Built: `deployFallbackReport.mjs` + red-first tests wire into `resolve-target` (`fallback_red`/`fallback_reason` outputs), read-only non-blocking `red-fallback-check` job fails the run conclusion only on `fallback_red`, summary/incident name `needs.resolve-target.outputs.target` (and tip); `releaseSmoke.test.ts` substitutes target/tip; `requireGreenRelease.test.ts` recognises the diagnostic job as a read-only non-gating job (outside-owns edit: needs resolve-target, `permissions: {}`, no production step, its exact `if:`), and the summary keeps the `main tip when this run started:` label `server/deployTipOnly.test.ts` pins.
- Evidence — DEPLOY-red-fallback-loud — DeepSeek V4.1 Flash · 8743 — 2026-12-27: Branch `agent/queue/deploy-red-fallback-loud` @ 628fce88d, merged with origin/main a2d64397d. Red first: 3 workflow structure assertions in `scripts/deployFallbackReport.test.ts` failed before the workflow wiring; 12/12 pass after. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused deploy tests 8 files / 343 tests pass · full run 1829 files / 34023 tests passed, 7 pre-existing environment/unrelated failures (branchHygiene, syncClone, syncTidy, workosAuth, passwordReset, smartPitchAndShareCards, talentOwnEmployer) · build 0. Live: deploy-proof pending; left out / follow-ups: none.
