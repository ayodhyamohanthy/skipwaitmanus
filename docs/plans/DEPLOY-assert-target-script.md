# DEPLOY-assert-target-script: the Deploy API assert step runs a script from the resolved target checkout, which can predate the script

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-assert-target-script` / Tier 2 |
| Lane / branch | `deploy-assert-target-script` / `agent/queue/deploy-assert-target-script` |
| Packet | `docs/plans/DEPLOY-assert-target-script.md` |
| Checked | main `7c7a3e437` (code read at `4b3f7c48a`), D-1030 |
| Depends on | none |

## Why

On 21 Dec 2026 Deploy API run `50858719220` (head `5258c6acd`, incident #4407) deployed and
verified the resolved target `c2f662f68`, then failed its last step:

```
node scripts/assertDeployShipped.mjs
Error: Cannot find module '/home/runner/work/skipwaitmanus/skipwaitmanus/scripts/assertDeployShipped.mjs'
```

The workflow file came from the triggering commit `5258c6acd`, which includes the step added by
`7c49a142a` (`deploy: a run that ships nothing fails instead of reporting success`). The deploy job
checks out the resolved target instead:

- `.github/workflows/deploy-api.yml` deploy job: `actions/checkout@v4` with
  `ref: ${{ needs.resolve-target.outputs.target }}` and `fetch-depth: 0`.
- `.github/workflows/deploy-api.yml` step `Assert production serves the commit this run deployed`:
  `run: node scripts/assertDeployShipped.mjs`.

`resolve-target` picks the newest commit on `main` with a successful CI run. `5258c6acd`'s CI had
not completed yet, so the target was the previous green commit `c2f662f68`, which predates
`7c49a142a` and has no `scripts/assertDeployShipped.mjs`. The step therefore failed with
`MODULE_NOT_FOUND` after the container was already deployed and verified, opening incident #4407
and turning the live release red on lights 5 and 7 (D-212), which holds every landing (D-520 (5)).

The same race recurs whenever a workflow step runs a script that was added after the resolved
target: the workflow definition comes from the triggering commit, the checkout comes from the
target.

## What to build (`owns`)

- **`.github/workflows/deploy-api.yml`**: in the `Assert production serves the commit this run
  deployed` step, run the script from the triggering commit (`github.sha`, the commit the workflow
  file came from) instead of the target checkout, for example:

  ```yaml
  run: |
    git show "${{ github.sha }}:scripts/assertDeployShipped.mjs" > "$RUNNER_TEMP/assertDeployShipped.mjs"
    node "$RUNNER_TEMP/assertDeployShipped.mjs"
  ```

  The script is self-contained (Node builtins, `fetch`, `EXPECTED_SHA`, `LIVE_BEFORE`,
  `GITHUB_STEP_SUMMARY`), and the deploy job already checks out with `fetch-depth: 0`, so the
  triggering commit is in the repository. Keep `EXPECTED_SHA` and `LIVE_BEFORE` unchanged and keep
  the step's `if: steps.changes.outputs.classification == 'runtime'` condition. Do not weaken the
  assert or skip it on an older target: the no-op check must still run.
- **`scripts/assertDeployShipped.test.ts`**: add a red-first test that reads
  `.github/workflows/deploy-api.yml` and asserts the assert step runs the script from the triggering
  commit (`github.sha`), failing on current main and passing after the fix; keep every existing
  clause test unchanged.
- **This packet**, **`docs/plans/tasks/1356-DEPLOY-assert-target-script.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No application runtime, schema, migration, route, API shape, switch,
environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order
change.

## 10/10 precheck (D-437)

- **A deploy run whose target predates a workflow script** still runs the assert from the workflow's
  own commit and fails only when the deploy shipped nothing or production does not serve the target.
- **A deploy run whose target includes the script** behaves exactly as today.
- **Failure stays honest:** a missing script on the triggering commit still fails loudly with the
  module error; a no-op deploy still fails with its clause in the run summary.
- **No new cost or risk:** one `git show` into `$RUNNER_TEMP`; no new secret, permission, dependency
  or runtime change.

## Acceptance

- Red-first test fails on current main and passes after the fix; existing
  `scripts/assertDeployShipped.test.ts` clauses stay green; `pnpm check`, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- A Deploy API run whose resolved target predates the script (or a dry-run reproduction of the
  step against an older target) completes the assert step instead of `MODULE_NOT_FOUND`.
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528).

## Sources

- Incident #4407 (`Deploy failed: Deploy API (Cloudflare Containers)`, opened 21 Dec 2026
  17:47:16Z); Deploy API run `50858719220` (head `5258c6acd`, target `c2f662f68`); deploy job log
  `Error: Cannot find module .../scripts/assertDeployShipped.mjs` at 17:47:15Z.
- `.github/workflows/deploy-api.yml` deploy job checkout (`ref: ${{ needs.resolve-target.outputs.target }}`)
  and the `Assert production serves the commit this run deployed` step; `scripts/assertDeployShipped.mjs`
  added by `7c49a142a`; `resolve-target` log of run `50858719220` (`deploy target: c2f662f68`).
- D-212, D-520 (5), D-082, D-370, D-200, D-085.

## Status

- DEPLOY-assert-target-script: done — 57e26cd02 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · dab6 — 2026-12-22 — branch agent/queue/deploy-assert-target-script
- Evidence: the workflow fix the packet asks for was already on main before the build: PR #4410 (`57e26cd02`, merged 2026-12-21T18:08:45Z) makes the `Assert production serves the commit this run deployed` step fetch the triggering commit and run `node .deploy-assertion/scripts/assertDeployShipped.mjs` from a detached worktree of `$GITHUB_SHA` (the packet's own suggested `git show "${{ github.sha }}:..."` is the same idea; the merged form keeps the one tested implementation). This branch adds the regression pin in `scripts/assertDeployShipped.test.ts` that reads `.github/workflows/deploy-api.yml` and asserts the step still runs the script from the triggering commit (never `node scripts/assertDeployShipped.mjs` from the target checkout) while keeping the runtime-only condition and `EXPECTED_SHA`/`LIVE_BEFORE`; it failed 1 / 12 against the pre-fix `node scripts/assertDeployShipped.mjs` form and passes 13/13 on the fixed workflow. No change to `.github/workflows/deploy-api.yml` was needed beyond the already-landed fix. `pnpm check`, migration lint, deploy-trigger check and `pnpm build` pass; required CI on the exact head is the landing gate.
