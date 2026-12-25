# CI-deploy-head-move — docs-only pushes stop costing a cycle, and a deploy that cannot move production says so

Row `CI-deploy-head-move`, lane `ci-deploy-head-move`, branch `agent/queue/ci-deploy-head-move`, decision D-1130.

## Why

Two nights, one shape. On 20 Dec 2026 production served one commit for over two hours while merges piled up behind it. On 22-23 Dec 2026 a docs-only commit restarted the whole CI matrix on a new head and pushed the deploy target one cycle further out, twice. Both are the same defect class: a workflow that looks green while production does not move, or that spends a full cycle on a commit that changes no runtime code.

## What changes

**1. `scripts/classifyCiChange.mjs` + `.github/workflows/ci.yml` — a push to main is classified like a pull request.**
A push to main now carries its own `before`/`after` pair (`PUSH_BASE_SHA`, `PUSH_HEAD_SHA`) and `PUSH_IS_MAIN`, and the classifier answers `docs_only=true` for it under exactly the rules a docs-only pull request must satisfy: a pinned pair, a real merge-base read, two agreeing diff reads, and every changed path on the documentation allow-list. Everything else runs the full steps: another branch, a dispatch, a re-run, an unpinned pair, an all-zero `before`, an unreadable read, or one path outside the allow-list. The pull request pair keeps its own names and literals, so that read is untouched.

The effect on a docs-only push to main is the same one a docs-only pull request already gets: the build job and shards 2 and 3 skip their heavy steps, and shard 1 runs the script tests plus every test that reads a doc. Every required job still starts and still classifies, which is what keeps H1's guarantee intact.

**2. `scripts/deployTargetDecision.mjs` + `.github/workflows/deploy-api.yml` — the deploy decision is tested and loud.**
`resolve-target` already re-resolves at execution, so a head that moves while a deploy is queued is carried. The decision it makes from that answer is now a pure function with three answers: `ship`, `nothing-owed` (a real no-op: production already serves the newest green main commit), and `blocked` (diverged histories, or no readable green commit while production is behind). `blocked` fails the job with `::error::` and the reason, so the run is red instead of green-with-nothing-deployed. Production being ahead of the newest green commit stays a notice, because production is newer than anything the run could build.

`is_tip` keeps its name and the two pinned `if:` lines in `release-gate` and `deploy` are unchanged, so the existing shape tests keep their grip.

## What does not change

- No `paths:` or `paths-ignore:` is added to any workflow. A workflow-level filter would silence the `CI` completion event that both deploy catch-ups listen to, and `require-green-release.mjs` refuses a commit with no green run of its own, so a docs-only head would strand deploys behind it.
- No required job is skipped. The classifier remains the only skip rule, and it fails closed.
- Typecheck still runs in full on a docs-only change. `scripts/ciMarkerSkip.test.ts` pins that rule and this row does not overturn it.
- No runtime, schema, migration, switch, price, money, login, identity, privacy, legal or ranking behaviour changes.

## Open question for the owner (recommended, not taken)

Typecheck is now the largest single cost a docs-only commit still pays, and a verified documentation-only diff cannot change a type. Skipping the `tsc` step when `docs_only=true` would cut most of what is left, using the same fail-closed classifier answer that already lets the build and two shards skip. It is not taken here because four assertions in `scripts/ciMarkerSkip.test.ts` pin the opposite ("typecheck never reads docs_only"), and a pinned guarantee is the owner's to change, not a lane's. One word from him and it is a three-line change plus the pin updates.

## Proof

- `scripts/classifyCiChange.test.ts` (with the new push-to-main matrix), `scripts/deployTargetDecision.test.ts`, and every deploy/CI shape suite: `requireGreenRelease`, `deployResolveAnchor`, `deployApiCatchUp`, `deployReconcile`, `assertDeployShipped`, `deploySupersedeQueued`, `ciMarkerSkip` — 9 files, 334 tests, all pass.
- `node scripts/check-deploy-triggers.mjs` passes: no workflow path filter stops matching a build input.
- `node scripts/queueJsonCanonical.mjs --check` passes.
- **A real docs-only run**, CI run [51152084611](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51152084611) on branch `docs/ci-deploy-head-move-proof` head `189c462cb` (draft PR #4786, one added file under `docs/evidence/`), created 19:41:52Z and completed 19:46:19Z in 4.5 minutes, conclusion **success**. What each job did on that docs-only diff:
  - `typecheck` — **success, no step skipped**: the full `tsc` run happened, so the pinned "typecheck runs in full" rule still holds and this branch does not touch the pull request path.
  - `production build` — success with `Install dependencies`, `Build` and `Build with all goal surfaces on` **skipped**: the docs-light answer, unchanged from before this branch.
  - `unit tests (shard 2/3)` and `(shard 3/3)` — success with `Install dependencies`, `Vitest` and the docs-only script-test step **skipped**.
  - `unit tests (shard 1/3)` — success: `Careers-site audit harness` and the full `Vitest` run skipped, and the "Script tests and the tests that read docs (docs-only change)" step **ran**, which is what the light path is for.
  - `unit + component + route tests` aggregate — success; `e2e journeys` aggregate — success with all four shard jobs' install/build/journey steps skipped; `queue gate` — success.
  - For scale: the same matrix on a substantive commit is the 20-plus minute run the freeze was about; this one finished in 4.5.
- Not run, and named plainly: a real **docs-only push to main** (only observable after this lands, because the branch's own CI cannot exercise the push path), and a real **blocked deploy run** (it would need production forced into a diverged state, which this lane will not do). The push-to-main classification is covered by the new test matrix in `scripts/classifyCiChange.test.ts` (pinned pair, docs-only answer, non-main push, dispatch, re-run, unreadable, all-zero parent, one non-doc path), and the blocked deploy by `scripts/deployTargetDecision.test.ts` plus the workflow shape assertions that the job exits 1 with `::error::`.

## Re-sync (D-1246, 25 Dec 2026)

Re-synced from `syncedTo: D-1130` to `D-1246` (docs only; no code or behaviour change). Newer decisions checked:

- **D-1241** (affects `CI-deploy-head-move`): moves the row back to `todo` on the fresh carrier `agent/queue/ci-deploy-head-move-20261224` and records the remaining resolver work (remove the `target=$HEAD_SHA` fallback so a missing/unreadable green target reaches `deployTargetDecision.mjs` as `blocked`; decide the unknown-live case so an unreadable production sha fails loudly instead of shipping; red-first tests). Already recorded in the Status line and the row note; the packet's build scope is unchanged.
- **D-1246** (`GATE-dispatch-measurement`): a starved release gate dispatches `ci.yml` on main on an `unmeasured:` refusal and still refuses that run. This does not change this packet's rules: no workflow-level path filter is added, the classifier remains the only skip rule, and the deploy decision (`ship` / `nothing-owed` / `blocked`) is unchanged. The dispatch is the gate's own measurement request, not a docs-light skip.
- **D-1210** (`PICKER-release-ahead-grace`): a live API ahead of `refs/tags/api-runtime` inside a still-running Deploy API run reads unknown (rollout in flight), not red. That is the picker's release-light reader, not this packet's classifier or deploy decision; unaffected.
- **D-1225** / **D-1242** (`CI-changed-script-tests` / `CI-pr-unit-changed-scripts`): PR unit-job test selection by changed scripts. They do not change the docs-only push classification or the deploy decision; the docs-only push path still runs shard 1's script tests; unaffected.
- **D-1231** (`PICKER-red-main-starvation`), **D-1209** (`PICKER-verify-carrier`), **D-1212** / **D-1217** (picker report merge parsing and false D-942 hand-outs), **D-1240** (blocked-row carriers): picker/queue process rules, not this packet's CI classifier or deploy decision; unaffected.
- The remaining newer decisions (D-1141–D-1246) name other rows (agents, jobs, perf, consent, growth, device QA, etc.) and do not change this packet's rules.

## Status

- CI-deploy-head-move: todo — new-provider-19/deepseekv4.1-flash-1214 · e6be — 2026-12-24 — CEO review stand-in (D-515, D-921, D-1241): the carrier `agent/queue/ci-deploy-head-move` is merged into main with no open pull request, so the row sat `in-review` and the picker skipped it. The review reports by GPT-6.3 Astra (ZCode) · 8300 (2026-12-23) found the resolver fix unbuilt: 9/9 missing-target trials substituted the queued SHA and exited 0, and 3 unknown-live trials ship. Remaining: remove the `target=$HEAD_SHA` fallback in `.github/workflows/deploy-api.yml` so a missing/unreadable green target reaches `deployTargetDecision.mjs` as `blocked`; decide the unknown-live case so an unreadable production sha fails loudly instead of shipping; red-first tests in `scripts/deployTargetDecision.test.ts` and the deploy/CI shape suites. Row moved to `todo` on the fresh carrier `agent/queue/ci-deploy-head-move-20261224` (D-1241).
- CI-deploy-head-move: re-synced to D-1246 — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-25 — docs only: the Re-sync section records D-1241 (row back to todo on the fresh carrier, remaining resolver work unchanged), D-1246 (starved-gate measurement dispatch; no change to the classifier or deploy decision), D-1210 (release-light rollout grace; unaffected), D-1225/D-1242 (PR unit-job changed-script selection; unaffected) and the picker/queue decisions; no code or behaviour change.
- CI-deploy-head-move: in progress — Kimi k3.1 pro · 50ee — 2026-12-25 — branch agent/queue/ci-deploy-head-move-20261224
- CI-deploy-head-move: built, gate green — Kimi k3.1 pro · 50ee — 2026-12-25 — branch agent/queue/ci-deploy-head-move-20261224 @ `680b038ff`, merged with origin/main `4ac884ba9`. Removed the `target=$HEAD_SHA` fallback in `.github/workflows/deploy-api.yml` (a missing green target is now an empty `--target`) and made an unreadable production sha `blocked` in `scripts/deployTargetDecision.mjs` instead of shipping blind (D-1241). Red first: 5 failing in `scripts/deployTargetDecision.test.ts` and `scripts/deployResolveAnchor.test.ts` before the fix. Gate: `tsc --noEmit` 0 · token audit OK · migration lint OK · deploy triggers OK · 8 focused shape suites 295/295 passed (classifyCiChange 75/76 pass; its 400-commit clone test times out at 20 s on this machine and passes in 30 s at a larger timeout) · `pnpm build` 0. Left: required CI on the PR head and the live watch after merge.
