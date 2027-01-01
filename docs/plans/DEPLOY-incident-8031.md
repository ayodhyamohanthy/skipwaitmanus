# DEPLOY-incident-8031: Deploy API run 53185752612 failed on a single post-promote 503 and a rollback that cannot move a container image (incident #8031)

**Registration only · 1 Jan 2027 · P0 · Tier 2 · QUEUE.** [Decision](../decisions/D-z34zzyc9ux5bbp10eqdalzrdzzfawcywms3etngg2rvjljrj6xk9l9bifgxkrl9muo9u319pwbbavir1dc0o6meijnbfylc79l4o1gd9827dbq2ageebkd8zzfeo9bz2t6ar23g93no5rntyhel301nmeqxwgifjjq8ywxjwtx7wejmqjieqxazqs0hwo5wuxz.md) · row `docs/plans/rows/202701020230-DEPLOY-incident-8031.json` · branch `agent/queue/deploy-incident-8031`.

Fixes incident: #8031

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-incident-8031` / Tier 2 |
| Lane / branch | `deploy-incident-8031` / `agent/queue/deploy-incident-8031` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8031 (`Deploy failed: Deploy API (Cloudflare Containers)`, `incident`, open 2027-01-01T20:07:28Z; closed 20:35:17Z when Deploy API run 53192209234 succeeded at `1df2aea7d1`; D-212 light 7 was red while open) |
| Out of scope | the deploy gates, readiness thresholds, container build, release gate, web resolver, version overrides or `rollback.yml`; Cloudflare and repository settings; #7998/#7994/#7996 (row `QA-close-fixed-script-fixes`); #7986, #7876, #7875, #7847, #5774, #2935/#2914, #8029, #8037–#8042; reopening or editing #8031; any price, money, login, identity, privacy, legal-text or ranking change |
| Checked | origin/main `a322201971c2e51e066fe4762ecc88fe3b6aa6f3` (1 Jan 2027 20:19:53Z); live API `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4` at the recount, `1df2aea7d1acdf72b3d984fb48c4a7af0f314b37` from 20:33 UTC; run 53185752612 and 53192209234 logs; D-212, D-520 (5), D-019, D-1241, D-170000, D-1332, D-153, D-437 |

## Why

Incident #8031 (`Deploy failed: Deploy API (Cloudflare Containers)`, labelled `incident`, open 2027-01-01T20:07:28Z) was opened by the deploy job's `Notify sync status` step at the end of Deploy API run [53185752612](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53185752612) (workflow_dispatch 19:10:23Z, head `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4`). At the review it had no row, packet, decision, pull request, branch or issue comment carrying it; the picker's live bug pool never reads `incident` labels (`scripts/nextTaskCore.mjs:186`), so an open incident has no owner unless a row registers one. D-212 light 7 was red while it was open (20:07:28–20:35:17Z), holding every landing except its registered fix and documentation-only pull requests (D-520 (5)). A later Deploy API run 53192209234 (dispatch 20:04:14Z, head `1df2aea7d1`) completed its deploy job success, live API answers `1df2aea7d1acdf72b3d984fb48c4a7af0f314b37`, and #8031 was closed at 20:35:17Z with that run; the two script defects below are unchanged on main and remain until this row lands.

What the run log shows, in order:

- `resolve-target` succeeded and printed `deploy requested: d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4` and `deploy target: d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4`, with `production: c1c9d26f437ab38d702f640299ec42dafb3c601e` (19:15:56Z); `EXPECTED_SHA` was `d1ae9c4a58…` in every deploy step (19:49:00Z). `release-gate`, `reviewer-reset-preflight`, `source-retirement`, `behind-check / behind` and `migrate-db` all succeeded.
- Because production did not answer `EXPECTED_SHA` before the run, the script took the full deploy path (`scripts/deploy-cloudflare-gated.sh:117-122,225-230`): `wrangler deploy --secrets-file … --containers-rollout immediate` at 19:49:00–19:51:50Z, printing `full deploy done; production now serves version 88a0b752-f0da-4d51-976e-096f68eb5f03` (19:51:51Z).
- The acceptance readiness poll passed once production answered `sha=d1ae9c4a58a8 state=ready`. Then the one-shot product page check (`scripts/deploy-cloudflare-gated.sh:267-272` — a single `curl … https://skipwait.me/explore/stripe`, no retry, unlike `poll_product` at `:49-88` which retries `/api/companies` and a directory route with backoff) answered **503** at 19:57:11Z, and the script called `rollback_to_current "Release d1ae9c4a58… is promoted but /explore/stripe answered 503"`.
- `rollback_to_current` (`:128-158`) re-stated the previous worker version with `npx wrangler versions deploy ac121ff9-0a97-4085-9db2-2c57e2b2645f@100% -y` (SUCCESS at 19:57:13Z). A versions rollout cannot move a container image — the script's own `DEPLOY-container-image-needs-deploy` comment says so (`:103-112,141-147`) — so production kept answering `sha=d1ae9c4a58a8 state=ready` on all 36 attempts of the 600s rollback poll and the run failed at 20:07:26–27Z with `Readiness identity mismatch after 600s attempts=36: production answers HTTP 200 state=ready sha=d1ae9c4a58a8, not the expected c1c9d26f437a` and `Rollback to ac121ff9-0a97-4085-9db2-2c57e2b2645f did not take: production is still answering the promoted release d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4 (state ready)`, exit 1.

State at the review: live `GET https://skipwait.me/api/health/ready` answered `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4`, `state: ready`, at 20:15–20:24 UTC and `GET https://skipwait.me/explore/stripe` answered 200. Run 53192209234 was in progress at 20:24:56Z, completed its deploy job success, and live API answers `1df2aea7d1acdf72b3d984fb48c4a7af0f314b37` from 20:33 UTC; #8031 closed at 20:35:17Z with that run (runs 53191128984, 53189839858, 53189750383, 53188576234 and 53184903360 were cancelled).

## What to fix (`owns`)

`scripts/deploy-cloudflare-gated.sh`, `scripts/poll-cloudflare-readiness.sh`, `scripts/deployGatedProductProbe.test.ts`, `scripts/deployContainerImagePath.test.ts`, `scripts/poll-cloudflare-readiness.test.sh`, this packet and `docs/plans/rows/202701020230-DEPLOY-incident-8031.json`.

1. **The post-promote page check must not judge a release on one sample right after promotion.** Replace the single `curl` to `/explore/${PRODUCT_SLUG:-stripe}` (`scripts/deploy-cloudflare-gated.sh:267-272`) with a bounded retry (a small backoff loop, the way `poll_product` at `:49-88` handles the pre-promotion probes) that waits up to a bounded window for a 200 without `x-skipwait-stale`; only a window that never clears the page triggers the failure path. A healthy release just promoted can answer a transient 503 while edges/containers converge; the run above answered 200 minutes later with no code change.
2. **The image-change rollback path must be honest about what a versions rollout can do.** `rollback_to_current` (`:128-158`) unconditionally runs `$WRANGLER versions deploy "${current}@100%" -y`, but the full deploy path changed the container image and a versions rollout cannot move it (`:103-112,141-147`); the 600s poll then proves the rollback did not take and the run fails with a state production never entered. On the image-change path, either restore the previous release through a path that can move the container image (a full `wrangler deploy` of the previous release, as `rollback.yml` does) or, when production answers the promoted `EXPECTED_SHA` `state=ready`, report that the promoted release is still serving and healthy instead of issuing a rollout that cannot take; never announce a rollback that did not happen. Keep the existing guarantee that production is never moved backwards past the commit it already serves and that a rollback is only called verified when production answers the old sha again.
3. **Tests, red first.** Pin both new behaviours in `scripts/deployGatedProductProbe.test.ts` and `scripts/deployContainerImagePath.test.ts` (the script's own bash harness; existing tests pin the current `rollback_to_current` command and matching lines — update only the assertions whose contract changes, and state why in the packet Status). Cover: a page check that retries through 503s and succeeds when the page answers 200; a page check that fails after the bounded window; the image-change rollback path not running a versions-only rollback and stating the true outcome (promoted release still serving, or a real image rollback). Keep `scripts/poll-cloudflare-readiness.test.sh` green if the poll helpers change.
4. **Verification.** #8031 is already closed (20:35:17Z, by run 53192209234 at `1df2aea7d1`); do not reopen or re-close it. After the repair merges, the next real Deploy API run on a commit containing the merge must complete with `deploy requested:` equal to `deploy target:` and production answering `commitSha` equal to it (or a green nothing-owed/superseded outcome), with the log showing the bounded page-check behaviour and no versions-only rollback on the image-change path; record the run id, requested/target/live shas, times and test results in this packet's Status and the deploy record. If that run fails or shows the old behaviour, register a fix row naming the run.

**Not in scope:** the deploy gates and exact-sha readiness rule, `release-gate`, `resolve-target`, the container build, `deploy-pages`, the web resolver, `ROLLBACK_TIMEOUT_SECONDS`/`READY_TIMEOUT_SECONDS` thresholds, `rollback.yml`, Cloudflare account settings or secrets, any price, money, login, identity, privacy, legal-text or ranking rule; no new dependency or switch.

## 10/10 precheck (D-437)

- **Any run, any head:** a healthy newly promoted release is not rolled back on one transient page sample; when a rollback is needed after a full deploy it either actually restores the previous image or the run states truthfully that production still serves the promoted release; no run claims a rollback it did not perform.
- **Truth (D-153):** every message in the log matches what production answers; an incident closes only on a measured run naming the requested, resolved and live shas.
- **No new cost or risk:** no new provider, dependency, switch or spend; the exact-sha readiness gate and no-visitor-before-proof guarantee on the versions path are unchanged.
- **Failure stays honest:** a page that never recovers within the bounded window still fails the run and names the code and the window.

## Acceptance

- Red-first pins fail on current main for the single-sample page probe and the versions-only rollback on the image-change path and pass after; `scripts/deployGatedProductProbe.test.ts`, `scripts/deployContainerImagePath.test.ts`, `scripts/poll-cloudflare-readiness.test.sh` and the deploy workflow shape tests pass; `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- One real Deploy API run on a commit containing the merge completes as described above and the evidence is recorded in the packet Status and the deploy record; #8031 stays closed and is not reopened or re-commented.
- No change to gates, readiness thresholds, container build, web resolver, prices, money, login, identity, privacy, legal text or ranking order.

## Sources

- Incident #8031 (opened `incident`, 2027-01-01T20:07:28Z; closed 20:35:17Z by the comment "Deploy succeeded at 1df2aea7d1acdf72b3d984fb48c4a7af0f314b37: runs/53192209234"); Deploy API run 53185752612 (dispatch 19:10:23Z, head `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4`, failure 20:07:27Z) and its job logs; run 53192209234 (dispatch 20:04:14Z, head `1df2aea7d1`, deploy job success).
- Code on origin/main `a322201971`: `scripts/deploy-cloudflare-gated.sh:49-88,103-122,128-158,165-230,243-276`; `scripts/poll-cloudflare-readiness.sh:54`; tests `scripts/deployGatedProductProbe.test.ts`, `scripts/deployContainerImagePath.test.ts`, `scripts/poll-cloudflare-readiness.test.sh`.
- Live state 1 Jan 2027: `https://skipwait.me/api/health/ready` → `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4` state `ready` at 20:15–20:24 UTC, `1df2aea7d1acdf72b3d984fb48c4a7af0f314b37` from 20:33 UTC; `https://skipwait.me/explore/stripe` → 200 at 20:16 UTC.
- Decisions: D-212, D-520 (5), D-019, D-1241, D-170000, D-1332, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- DEPLOY-incident-8031: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 28a5 — 2027-01-02 — branch agent/queue/deploy-incident-8031 (item 1 page-probe retry already landed on main as 04b3c8de5c/BUG-8037; item 2 image-change rollback path remains)
