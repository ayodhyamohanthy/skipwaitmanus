# DEPLOY-gate-target-sha: the release gate judges the run's own commit, not the resolved target — GitHub Actions ignores an `env: GITHUB_SHA` override (D-212, D-509, D-520 (5), D-376)

Fixes incident: #4262

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-gate-target-sha` / Tier 2 |
| Lane / branch | `deploy-gate-target-sha` / `agent/queue/deploy-gate-target-sha` |
| Depends on | none |
| Tracked issue | incident #4262 (`Deploy failed: Deploy Web (Cloudflare Pages)`, open, light 7 red) |
| Checked | main `a7e404c3c`, 21 Dec 2026, D-998 |

## Why

`deploy-api.yml` resolves the commit to ship in `resolve-target` (the newest main commit whose own CI run
concluded green, `.github/workflows/deploy-api.yml:64-176`) and passes it to the release gate as a step
environment variable: `GITHUB_SHA: ${{ needs.resolve-target.outputs.target }}` (`:191`). GitHub Actions does not
let a workflow `env:` override the default `GITHUB_SHA` (the workflow's own commit); the runner prints the step env
block with the override, but the process receives the default. `scripts/require-green-release.mjs:325` reads
`env.GITHUB_SHA` as the commit to judge, so the gate judges the run's own commit, not the resolved target.

Measured on the live runs (21 Dec 2026):

- **Deploy API run `50739209890`** (workflow_dispatch on `2ebb076f27`, created 05:58:08Z): `resolve-target` printed
  `deploy target: 97e995abe920f5c74fe16ea77fadc933ea8b5c90`; the release-gate step env printed
  `GITHUB_SHA: 97e995abe920f5c74fe16ea77fadc933ea8b5c90`; the verdict was
  `RELEASE GATE REFUSED (api): 2ebb076f272c38648bbc87ee0cb4246bc088218b — every CI run of 2ebb076f27 was cancelled
  or skipped (CI run 50739094243 (attempt 1, push))` — the run's own commit, whose CI was cancelled as main moved.
  The API stayed on `528555206`; Deploy Web run `50734935352` for `97e995abe` then failed
  `Wait for the live API to run this commit` ("the API did not converge on 97e995abe within 12 min: the live API
  runs 528555206") and opened incident #4262 at 06:23:17Z. Live release lights 4 (Deployed) and 7 (open incident)
  are red and landings are held (D-212, D-520 (5)).
- **Deploy API run `50730608415`** (head `20318d5d9`, created 04:48:05Z): `resolve-target` printed
  `deploy target: 2f9c8e2231a0ffd4f756adba3445f91695018cf8`; the release-gate env printed
  `GITHUB_SHA: 2f9c8e2231a0ffd4f756adba3445f91695018cf8`; the verdict was
  `RELEASE GATE PASS (api): 20318d5d995d89258325fb35b541e418fca2d0a6 — CI run 50730556071 ... succeeded on
  20318d5d9` — again the run's own commit. The deploy job checked out and deployed the resolved target
  (`:299` `ref: ${{ needs.resolve-target.outputs.target }}`), so the gate's "green CI on this exact commit"
  guarantee was never checked for the commit that shipped.
- The two re-checks in the same workflow (`Re-check green CI before migrating` `:271`, `Re-check green CI before
  deploying` `:351`) pass no target at all and also judge the run's own commit.

The same class of failure was the visible symptom of incident #4166 (D-977): a run whose own commit's CI was
cancelled refuses at the gate even when a green target exists. The three #4166 fixes (12-minute API wait bound,
one main CI concurrency group, cancelled CI as no verdict) are on main; this defect is the remaining cause of the
red live release.

## What to build (`owns`)

- **`scripts/require-green-release.mjs`**: read the commit to judge from `RELEASE_TARGET_SHA` when it is a full
  40-hex SHA, else `GITHUB_SHA` (keep `workflowSha: env.GITHUB_SHA` for the recovery schema comparison and keep
  every existing rule, verdict text and exit code unchanged). The `--recovery` path keeps reading
  `RECOVERY_COMMIT`.
- **`.github/workflows/deploy-api.yml`**: pass the resolved target to all three gate invocations as
  `RELEASE_TARGET_SHA` (release-gate `:187-192` and deploy re-check `:347-351` directly from resolve-target;
  migrate-db re-check `:268-271` through source-retirement, which already needs resolve-target and publishes the
  target as a job output). The migrate-db re-check uses that published target instead of a new `needs` edge
  because `server/cloudflareContainerRelease.test.ts:59`, which is outside this row's `owns`, pins migrate-db's
  three dependencies; all three gates still judge the one resolved target. Keep `GITHUB_SHA` untouched (it is the
  workflow commit). Do not change `deploy-pages.yml`: it has no `resolve-target` and ships `github.sha`, which is
  the commit the gate already judges.
- **Red-first tests** in `scripts/requireGreenRelease.test.ts`: the gate judges `RELEASE_TARGET_SHA` when set and
  falls back to `GITHUB_SHA`; `workflowSha` stays `GITHUB_SHA`; a non-SHA or empty `RELEASE_TARGET_SHA` falls
  back; the workflow passes `RELEASE_TARGET_SHA` on all three gate steps (shape pin, including the migrate-db
  target through source-retirement).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1336-DEPLOY-gate-target-sha.json`** and **`docs/plans/assignments.json`**: the row.

No application runtime, schema, migration, switch, environment key (the new name is a workflow step env, not a
Worker/container variable), dependency, price, money, login, identity, privacy, legal-text or ranking-order
change.

## 10/10 precheck (D-437)

- **The commit that ships is the commit the gate checked:** the release gate, the migrate-db re-check (target
  published by source-retirement) and the deploy re-check all judge the resolved target, the same SHA the deploy
  job checks out.
- **A cancelled CI run on the run's own commit no longer refuses a green target:** the gate reads the target's CI
  runs, so a green target deploys even when the triggering commit's CI was cancelled.
- **No weaker guarantee:** the gate still refuses a target with no green CI run, a red or cancelled run, a
  missing required job, a superseded target, or a commit not on main.
- **Recovery unchanged:** `--recovery` still judges `RECOVERY_COMMIT` and compares the schema contract against
  `GITHUB_SHA`.
- **Failure stays honest:** a missing or malformed `RELEASE_TARGET_SHA` falls back to `GITHUB_SHA` (today's
  behaviour), never to an empty or guessed commit.

## Sources

- Live runs 21 Dec 2026: Deploy API `50739209890` (resolve-target `deploy target: 97e995abe`, release-gate
  `GITHUB_SHA: 97e995abe`, verdict `RELEASE GATE REFUSED (api): 2ebb076f27`), Deploy API `50730608415`
  (resolve-target `2f9c8e223`, verdict `RELEASE GATE PASS (api): 20318d5d9`), Deploy Web `50734935352`
  (`API WAIT DID NOT CONVERGE: 97e995abe`), incident #4262 (opened 06:23:17Z).
- Code read 21 Dec 2026 (main `a7e404c3c`): `.github/workflows/deploy-api.yml:64-176,187-192,268-271,299,347-351`;
  `.github/workflows/deploy-pages.yml:61,165`; `scripts/require-green-release.mjs:325,329`;
  `scripts/nextTaskCore.mjs:2172-2180` (`releaseFixTasks`).
- D-212, D-509, D-520 (5), D-376, D-977, D-890, D-437, D-434, D-200, D-085.

## Status

- DEPLOY-gate-target-sha: done — d191a24c7 — DeepSeek V4.1 Flash · 91f3 — 2026-12-21 — branch agent/queue/deploy-gate-target-sha. The release gate now judges RELEASE_TARGET_SHA when it is a full 40-hex commit, and all three API gate steps pass the resolved target; migrate-db reads it through source-retirement, keeping its pinned needs unchanged.
- Evidence — DEPLOY-gate-target-sha — DeepSeek V4.1 Flash · 91f3 — 2026-12-21
  Branch agent/queue/deploy-gate-target-sha @ d191a24c7, merged with origin/main aa0b2ec73.
  Red first: new release-target and workflow-shape tests failed before the script/workflow fixes.
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1,640 files passed / 28,936 tests passed / 70 skipped / 6 failed (3 known macOS script-harness failures branchHygiene, syncClone, syncTidy; 3 server flakes workosAuth, chatMoneyGuardRoutes, skippieAdmin all passed focused) · build 0.
  Live: pending deploy (incident #4262 open). Left out / follow-ups: none.
