# REL-web-target-verify: the release reader and release verification compare the live web with the Pages run's head, not the target it deployed

| Field | Value |
|---|---|
| Task / tier | `REL-web-target-verify` / Tier 2 |
| Lane / branch | `rel-web-target-verify` / `agent/queue/rel-web-target-verify` |
| Packet | `docs/plans/REL-web-target-verify.md` |
| Checked | main `4bd956618`, D-1082 |
| Depends on | none |

## Why

After `REL-web-follows-api` (owner, 21 Dec 2026), a Deploy Web (Cloudflare Pages) run deploys **the
commit the live API serves when the run starts** (the target), not the run's own `head_sha` (the
push commit). The workflow resolves the target (`scripts/rollbackTarget.mjs web-target`), checks
that commit out, builds with `VITE_GIT_COMMIT_SHA` = target and verifies the live site carries the
target (`deploy-pages.yml:193-203`). A run whose head is newer than the API's commit therefore
deploys an older commit than its head, by design.

Three readers still assume the run's `head_sha` is the deployed commit:

1. **Picker release reader** — `scripts/nextTaskReleaseRead.mjs:87`:
   `expectedWeb: newest((webRuns ?? []).filter(r => r.status === "completed" && r.conclusion === "success"))?.head_sha`.
   Live 22 Dec 2026 (main `4bd956618`): the live web `git-commit` meta is `3d447264`; the newest
   successful Deploy Web run `50964189649` (head `0d39617784`, created 03:33:52Z, success
   03:42:51Z) deployed target `3d447264` (log: `SYNC OK: live site carries 3d447264...`).
   `expectedWeb` = `0d39617784` ≠ `3d447264` → light 5 "Verified live" red.
   `releaseLandingHold` (`scripts/nextTaskCore.mjs:2215`) returns a hold on light 5 red, and
   `pickWithin` (`:2298`) holds every landing except a registered release fix or a
   documentation-only pull request (D-520 (5)). The picker's claim output says
   `auto-land: live release ... is red on light 5; only a registered release fix or a
   documentation-only pull request lands`, the landing slot is held and the picker hands a CEO
   review stand-in instead of the green pull requests waiting to land.
2. **Release verify plan** — `scripts/releaseSmokeCore.mjs:272-275` `expectedWebSha(runs)` returns
   the newest successful Deploy Web run's `head_sha`; `planVerification` (`:379`) uses it as
   `webSha`, and `checkHome` (`:77-86`) compares the live `git-commit` meta with it. A verification
   would fail with `git-commit 3d447264, expected 0d39617784` and open a "Release not verified"
   incident.
3. **release/verified status sha** — `planVerification` (`:402`) sets `statusSha = trigger.head_sha`
   for a `workflow_run` event, so `release-verify.yml` (`:81`, `:104`, `:155`) records
   `release/verified` on the run's head (`0d39617784`), not on the deployed target (`3d447264`).
   The picker's `verifiedRead` (`scripts/nextTaskReleaseRead.mjs:61-68`) reads statuses on the live
   web sha (`3d447264`) and finds none → `unknown`.

The 21 Dec DECISION-REVIEW called the light 5 red "web lag" and expected the catch-up target fix
#4371 to clear it. The catch-up target fix landed and the web now deploys the API's commit, but
light 5 stays red because the readers compare the wrong sha. The live API is `6bc9aa2344`
(api-runtime tag) and the live web is `3d447264` — the web lags the API by design, and the reader
calls that red.

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`REL-verify-moving-main` (D-951) is the busy-deploy-queue verification; `DEPLOY-web-catch-up-no-retry`
is the catch-up re-arm; `DEPLOY-web-target-503-retry` (PR #4468) is the web-target 503 retry;
`DEPLOY-pages-target-checkout` is the missing checkout; `REL-release-verify` and
`REL-release-verify-settle` are done.

## The ruling

After REL-web-follows-api the expected web sha is the target the Pages run deployed, not the run's
head. The deploy-pages workflow records the target on the run's head commit as a commit status
(`release/web-target`, state success, description = the target sha), and the release reader and
release verification read it; `release/verified` is recorded on the deployed target.

Rated 8/10 (changeable): it clears the red light 5 that holds every landing (D-520 (5)) and makes
release verification truthful after REL-web-follows-api. **Strongest counterargument:** the reader
could instead compare the live web with the live API's commit (the web follows the API), which
needs no new status; but the smoke needs an exact expected web sha to check the home page's
`git-commit` meta, and the status is the durable record of what the run deployed.

## What to build (`owns`)

- **`.github/workflows/deploy-pages.yml`**: add `statuses: write` to the workflow permissions;
  after "Verify live site carries the deployed commit" (`:193`), add a step that records the target
  on the run's head commit:
  `gh api repos/${{ github.repository }}/statuses/${{ github.sha }} -f state=success -f context=release/web-target -f description="${{ steps.target.outputs.sha }}" -f target_url=...`.
  The step runs only after the verification passed (the deploy job's success path).
- **`scripts/nextTaskReleaseRead.mjs`**: `expectedWeb` = the target from the newest
  `release/web-target` success status on the newest successful Deploy Web run's head_sha (validated
  as a 40-hex sha); fall back to `head_sha` when the status is absent (runs before this change).
- **`scripts/releaseSmokeCore.mjs`**: add a pure `webTargetOf(statuses)` helper (newest
  `release/web-target` success status whose description is a 40-hex sha); `planVerification` takes
  the target as `webSha`; for a `workflow_run` event `statusSha = webSha` (the deployed target),
  not `trigger.head_sha`.
- **`scripts/release-smoke.mjs`**: `--plan` reads the statuses on the newest successful Deploy Web
  run's head_sha and passes the target to `planVerification`.
- **`scripts/releaseVerifyCatchUp.mjs`**: `expectedWebSha` = the target from the status on the
  newest successful Deploy Web run's head_sha.
- **Tests**: `scripts/releaseSmoke.test.ts`, `scripts/releaseVerifyCatchUp.test.ts`,
  `scripts/nextTaskReleaseRead.test.ts`, `scripts/rollbackTarget.test.ts` (workflow shape: statuses
  permission, the record step after the verification, the target in the description).
- **`docs/DEPLOY.md`**, **`docs/plans/REL-web-target-verify.md`**, **`docs/plans/assignments.json`**.

## What not to change

No change to the release gate, required checks, the deploy target resolution, the smoke checks,
the incident path, the picker's landing hold, or the rule that the web follows the API. No schema,
migration, switch, price, money, login, identity, privacy or legal-text change.

## Proof

- Unit tests for `webTargetOf`, `expectedWebSha`/`planVerification` with and without the status,
  `decideVerifyCatchUp`, and the release reader's `expectedWeb` (target present, absent, malformed).
- Workflow-shape test: `deploy-pages.yml` has `statuses: write` and records `release/web-target`
  after the live-site verification.
- Live readback after the first Pages run with the step: the run's head commit carries
  `release/web-target` = the deployed target, the picker's light 5 reads green, and a
  release-verify run sets `release/verified` on the deployed target.

## Status

- REL-web-target-verify: done — df328cea9 — new-provider-18/deepseekv4.1-flash-1214 · 8126 (takeover from d45b) — 2026-12-22 — branch agent/queue/rel-web-target-verify. `deploy-pages.yml` records `release/web-target` on the run head after the live-site verification; `nextTaskReleaseRead`, `releaseSmokeCore` (`webTargetOf`/`planVerification`), `release-smoke --plan` and `releaseVerifyCatchUp` read it (fallback `head_sha`); `release/verified` goes on the deployed target. Focused suites 157/157; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; full local vitest 30778 passed with only the known macOS-host git hook tests (`branchHygiene`, `syncClone`, `syncTidy`) and one `seekerAgents` flake that passes 28/28 alone. Live readback after the first Pages run with the step is unverified until deploy.
- REL-web-target-verify: label rule amended — DEPLOY-web-own-target (D-1312, issue #5774, 27 Dec 2026): the web target is now the web's own newest green `ci.yml` run on main (not the live API's commit), recorded as `release/web-target` on the run head as before; the readers here (`release/web-target` as expected web sha, light 5 comparing served `git-commit` with it and the API with `api-runtime`) are unchanged and now read a target that may be newer than the API commit.
