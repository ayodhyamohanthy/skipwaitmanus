# DEPLOY-incident-8218: Deploy API full-deploy roll-out fails with APPLICATION_NOT_FOUND on container application skipwaitmanus-api (incident #8218)

**Registration only · 2 Jan 2027 · P0 · Tier 2 · QUEUE.** [Decision](../decisions/D-4007.md) · `agent/queue/deploy-incident-8218` · no dependencies. Implementation needs a separate assignment.

Tracks incident: #8218

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-incident-8218` / Tier 2 (P0) |
| Lane / branch | `deploy-incident-8218` / `agent/queue/deploy-incident-8218` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8218 (`Deploy failed: Deploy API (Cloudflare Containers)`, `incident`, opened 2027-01-02T07:33:12Z by the deploy workflow; open at this review) |
| Out of scope | the deploy gates, readiness thresholds, container build/Dockerfile, `release-gate`, `resolve-target`, `deploy-pages`, web resolver, version overrides, `rollback.yml`, Cloudflare account settings/secrets, the head-substitution defect owned by open PR #8171 (`deploy-api.yml`, `deployTargetDecision.mjs`), #8219, #7875/#7876/#7847/#5774/#2935/#2914, any price, money, login, identity, privacy, legal-text or ranking change |
| Checked | origin/main `e545a0b506` (2 Jan 2027 08:07 UTC); live API `/api/health/ready` `291263d7ac70de72e727ffea19f67186ce4f543d` `ready` and `/build-info.json` target `291263d7ac…` builtAt `2027-01-02T04:25:25.830Z`; Deploy API run 53263914351 log; D-212, D-520 (5), D-019, D-170000, D-1332, D-153, D-437, D-434, D-200, D-085, D-515 |

## Why

Incident #8218 is open with no row, packet, decision, branch or pull request carrying it. It was opened at 2027-01-02T07:33:12Z by the Deploy API notify step after run [53263914351](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53263914351) (created 07:05:07Z, head `0b9666526940ddbb437549da95075b457abe1fb0`) failed. Its `deploy` job failed at step "Deploy container image + worker"; every earlier job (`resolve-target`, `release-gate`, `source-retirement`, `reviewer-reset-preflight`, `behind-check/behind`, `migrate-db`) succeeded.

The run log (UTC):

- 07:30:52 — `production answers 291263d7ac70de72e727ffea19f67186ce4f543d, not 0b966652…, so this release changes the container image; it needs a full deploy`; `full deploy path: a container image change only takes effect through wrangler deploy, not through a version rollout`. The script takes `deploy_full_path` (`scripts/deploy-cloudflare-gated.sh:225-230`), running `$WRANGLER deploy --secrets-file "$secrets_file" --containers-rollout immediate` (wrangler 4.177.0) under `set -euo pipefail`, with no retry.
- 07:32:57 — `The following containers are available: - skipwaitmanus-api (…/Dockerfile)`; `Uploaded skipwaitmanus (1.55 sec)`.
- 07:33:01-09 — image pushed, `digest: sha256:0085c3ef264fe59e8bf0d8555d67d29b4403bb9b95443d83234a975ffe2d14b5`.
- 07:33:09-10 — `╭ Deploy a container application deploy changes to your application` → `├ EDIT skipwaitmanus-api`, changing `"image"` from `…@sha256:2603b9fe12839cd5f58cc528f926245a84185b5668fbc725aa1f46427aa2752b` to `…@sha256:0085c3ef264fe59e8bf0d8555d67d29b4403bb9b95443d83234a975ffe2d14b5`.
- 07:33:11.81 — `✘ [ERROR] Error rolling out application "skipwaitmanus-api":` `APPLICATION_NOT_FOUND`; `##[error]Process completed with exit code 1`. No `SUCCESS Modified application` line was printed.

In wrangler 4.177.0 (`node_modules/wrangler/wrangler-dist/cli.js:45637-45668`), a `modify` action calls `ApplicationsService.modifyApplication(action.id, action.application)` and then `RolloutsService.createApplicationRollout(action.id, …)`; the message at `:45664` is that roll-out call throwing an `ApiError`. The same path succeeded on the last good run, [53243898254](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53243898254) (created 03:45:37Z, head `291263d7ac…`), printing `SUCCESS Modified application skipwaitmanus-api (Application ID: a0320ae6-5d50-43d5-9515-1f89bd74d069)` at 04:19:13Z and `full deploy done; production now serves version b5986707-87fd-454a-9eee-4875c2be1fa5` at 04:19:15Z. So the application exists under that name; the failure is at the roll-out request, not application creation. `cloudflarestatus.com` at 08:00 UTC showed `Containers` operational, so the root cause is unproven and it is not yet known to be transient.

State at the review (08:07 UTC):

- Live API and web stay on `291263d7ac70de72e727ffea19f67186ce4f543d` (`/api/health/ready` `state ready` at 07:40, 07:52, 08:01, 08:03, 08:07; `/build-info.json` target `291263d7ac…`, builtAt `04:25:25.830Z`, run 53247389267). Origin/main is `e545a0b506`.
- Newest completed green main CI runs since live: 53263119316 (`0b96665269`, 06:57:14Z), 53264907134 (`c1b0b9db0f`, 07:14:51Z), 53267469741 (`60a6c3e093`, 07:40:32Z).
- No run has reached the deploy step since 53263914351: 53265989646 (`db7dad6ad4`) and 53266090424 (`33bb5a9541`) were cancelled; 53266684493 (`3a685352e5`, release gate refused: CI run 53266619515 cancelled) and 53267876430 (`f696bca156`, release gate refused: CI run 53267820513 cancelled) failed; 53268800212 (`59aa7c39cb`, 07:54:01Z) was in progress at `release-gate`; 53269067322 (`c1b0b9db0f`, 07:56:48Z) was pending in the `deploy-api` concurrency group.
- `deploy-api-catch-up` 53267709382 (07:45:13Z) skipped because a run was queued and 53268724956 (07:54:16Z) skipped because the triggering CI was cancelled. `deploy-reconcile` 53266623724 (07:32:34Z) dispatched while naming the green `0b9666526`, but the dispatched run's head was the then tip `3a685352e5`, which the release gate refused. That head-substitution behaviour is the subject of open PR #8171 (`agent/architect/deploy-ship-newest-green`) and is not changed here.

## What to fix (`owns`)

Registration only; a separate assignment implements.

`scripts/deploy-cloudflare-gated.sh`, `scripts/deployContainerImagePath.test.ts`, this packet and `docs/plans/rows/202701020805-DEPLOY-incident-8218.json`.

1. **Measure the next real full-deploy attempt first.** Read the queued/release-gated runs above and the next Deploy API run on a green commit; record each run id, head, `deploy` job conclusion and whether `Error rolling out application "skipwaitmanus-api"` with `APPLICATION_NOT_FOUND` recurs, in this packet's Status. If a run succeeds with no change, record that fact too; keep the retry pin below.
2. **Bounded retry on a transient roll-out APPLICATION_NOT_FOUND.** In `deploy_full_path` (`scripts/deploy-cloudflare-gated.sh:225-230`), capture the `wrangler deploy --secrets-file … --containers-rollout immediate` output and exit status; when it fails with a message matching `Error rolling out application "skipwaitmanus-api":` and `APPLICATION_NOT_FOUND`, retry a bounded number of times (for example 3 attempts with 10 s/20 s backoff), re-reading `/api/health/ready` between attempts. The existing exact-sha acceptance gate (step 5) remains the only proof of success: a re-run can see the image already configured and skip the container roll-out, so keep polling readiness until production answers `EXPECTED_SHA` `state=ready`; if it never does, fail with the true state.
3. **Keep the failure honest.** If every attempt exhausts, read `/api/health/ready` and report the error and the sha/state production actually answers; on the image-change path do not issue or announce a versions rollback that cannot move a container image (`rollback_to_current` rule), and never report success or a clean old-release state without the readback.
4. **Tests, red first**, in `scripts/deployContainerImagePath.test.ts` (its existing stubbed-wrangler/curl harness runs the real script):
   - a first `wrangler deploy` call exits 1 printing `Error rolling out application "skipwaitmanus-api": APPLICATION_NOT_FOUND` after a partial config edit, a second call succeeds and `/api/health/ready` answers `EXPECTED_SHA` → script exits 0, the log shows the bounded retry, and no versions rollback runs;
   - every attempt fails while production still answers the old sha → script exits non-zero naming the error and the old sha/state, with no rollback claimed;
   - a `wrangler deploy` failure whose output does not match the roll-out error is not retried.
   Keep `scripts/deployGatedProductProbe.test.ts`, `scripts/deployGatedPageProbe.test.ts`, `scripts/deployCloudflareGated`-related suites and `scripts/poll-cloudflare-readiness.test.sh` green; update only assertions whose contract changes and state why in the packet Status.
5. **Verification.** After the merge, the next real Deploy API run on a commit containing it completes its `deploy` job success with production `/api/health/ready` `commitSha` equal to the requested/target sha (or a green superseded/nothing-owed outcome), with incident #8218 closed by that successful run (the workflow closes it; do not comment on, reopen or manually close #8218). Record the run id, requested/target/live shas, times and test results in this packet's Status. If a run is refused before the deploy step for the separate target/concurrency reason, report that blocker with its run id rather than claiming the fix failed.

**Not in scope:** the deploy gates, readiness thresholds, container build or Dockerfile, `release-gate`, `resolve-target`, `deploy-pages`, web resolver, version overrides, `rollback.yml`, Cloudflare account settings or secrets, the head-substitution/target defect owned by open PR #8171 (`.github/workflows/deploy-api.yml`, `scripts/deployTargetDecision.mjs`, `scripts/deployTargetDecision.test.ts`), #8219, #7875/#7876/#7847/#5774/#2935/#2914, any price, money, login, identity, privacy, legal-text or ranking rule; no new dependency or switch.

## 10/10 precheck (D-437)

- **Any run, any head:** a transient roll-out `APPLICATION_NOT_FOUND` on the full-deploy path is retried within bounds; production answers the requested sha before the run is called success; when every attempt fails the run names the error and the sha/state production still answers; no versions-only rollback is issued or announced on an image-change release.
- **Truth (D-153):** every log line matches what production answers; an incident closes only on a measured run naming the requested, target and live shas.
- **No new cost or risk:** same wrangler pin (4.177.0), same image, same gates and readiness thresholds, no new provider, switch or spend.
- **Failure stays honest:** an exhausted retry still fails the run and names the bounded attempts; an unrelated wrangler failure is not masked by retries.

## Acceptance

- Red-first pins in `scripts/deployContainerImagePath.test.ts` fail on current main for the unretried `APPLICATION_NOT_FOUND` failure and pass after; the deploy script suites and `scripts/poll-cloudflare-readiness.test.sh` pass; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- One real Deploy API run on a commit containing the merge completes its `deploy` job success with production answering its sha, and #8218 closes on that run; the evidence is recorded in this packet's Status and the deploy record.
- No change to gates, readiness thresholds, container build, Dockerfile, web resolver, target selection (PR #8171), prices, money, login, identity, privacy, legal text or ranking order.

## Sources

- Incident #8218 (open, `incident`, opened 2027-01-02T07:33:12Z) and #8219 (opened 07:35:02Z, closed); Deploy API runs 53263914351 (07:05:07Z, head `0b9666526940ddbb437549da95075b457abe1fb0`, failure, `deploy` step "Deploy container image + worker"), 53243898254 (03:45:37Z, head `291263d7ac70de72e727ffea19f67186ce4f543d`, success), 53265989646, 53266090424, 53266684493, 53267876430, 53268800212, 53269067322; `deploy-api-catch-up` 53266623739, 53267475393, 53267709382, 53268477760, 53268724956; `deploy-reconcile` 53266623724; CI runs 53266619515, 53267820513, 53267469741, 53264907134, 53263119316.
- Code on origin/main `e545a0b506`: `scripts/deploy-cloudflare-gated.sh:103-122,128-158,225-230,243-276`; `scripts/deployContainerImagePath.test.ts`; `node_modules/wrangler/wrangler-dist/cli.js:45637-45668`; `package.json` wrangler 4.177.0.
- Live probes 2 Jan 2027 07:40–08:07 UTC: `https://skipwait.me/api/health/ready` → `291263d7ac70de72e727ffea19f67186ce4f543d` `ready`; `https://skipwait.me/build-info.json` → target `291263d7ac…`, builtAt `2027-01-02T04:25:25.830Z`, run 53247389267; `cloudflarestatus.com/api/v2/summary.json` at 08:00 UTC (Containers operational).
- Decisions: D-212, D-520 (5), D-019, D-170000, D-1332, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- DEPLOY-incident-8218: todo — registered by CEO review (D-085, D-515 stand-in, open GitHub issues labelled bug or incident that no queue row covers yet), 2 Jan 2027, origin/main `e545a0b506`; packet and row only.
- DEPLOY-incident-8218: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0656 — 2027-01-02 — branch agent/queue/deploy-incident-8218.
- DEPLOY-incident-8218: measured — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0656 — 2027-01-02 — next Deploy API runs after 53263914351 (07:05Z, head 0b96665269, `deploy` failed APPLICATION_NOT_FOUND): 53265989646/53266090424 cancelled; 53266684493 (3a685352e5) and 53267876430 (f696bca156) failed at release-gate (CI cancelled); 53268800212 (59aa7c39cb) cancelled; 53271567454 (c1b0b9db0f) failure with `deploy` skipped; **53273230744** (5b2cb6eabf, 08:37:25Z) completed **success**, `deploy` job completed/success; live `/api/health/ready` now answers `5b2cb6eabff9c4207d8f6b41eb8bf94524052576` ready; incident #8218 closed 2027-01-02T09:09:46Z on that run; the single APPLICATION_NOT_FOUND did not recur on this run (no retry needed there).
- DEPLOY-incident-8218: built — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0656 — 2027-01-02 — `scripts/deploy-cloudflare-gated.sh` `deploy_full_path` captures each `wrangler deploy --secrets-file … --containers-rollout immediate` attempt with `tee` and `PIPESTATUS`; when the output matches `Error rolling out application "skipwaitmanus-api":` AND `APPLICATION_NOT_FOUND` it retries a bounded number of times (`DEPLOY_ROLLOUT_ATTEMPTS` default 3, `DEPLOY_ROLLOUT_RETRY_SECONDS` default 15) with a `::warning::` line naming the attempt; any other wrangler failure exits once with wrangler's own status; when every attempt is spent it reads `/api/health/ready` and prints `::error::… after N attempt(s): … APPLICATION_NOT_FOUND … no rollback was issued … production answers HTTP <status> sha <live_sha> state <live_state>`; no versions rollback on the image path. Red-first `scripts/deployContainerImagePath.test.ts` 2 failed on main (retry not implemented) → 10/10 pass; sibling suites (deployGatedProductProbe, deployGatedPageProbe, requireGreenRelease, deployVerdict, deployFallbackReport) 220/220 pass; `bash scripts/poll-cloudflare-readiness.test.sh` ok.
