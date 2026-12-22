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
- A real docs-only commit on its own branch, with the CI run id and what each job did: recorded in the row's board note and in the coordinator report when the run finishes.
- Not run, and named: a real docs-only push to main (only observable after this lands) and a real blocked deploy run (it would need production to be forced into the blocked state).
