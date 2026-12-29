# DEPLOY-api-catch-up: a refused API deploy ships by itself once main CI is green (D-541)

Tier 2 · lane `deploy-api-catch-up` · branch `agent/queue/deploy-api-catch-up` · epic D-212 ·
the API twin of [`DEPLOY-web-catch-up`](DEPLOY-web-catch-up.md) (D-388)

## The defect, observed on Dec 17 2026

`ci.yml` cancels in-progress runs by ref (`group: ci-${{ github.ref }}`, `cancel-in-progress: true`).
When a later push to `main` lands before an API-changing commit's CI finishes, that CI is cancelled
and `deploy-api.yml`'s release gate refuses the API commit
(`scripts/require-green-release.mjs --target api`):

| Deploy API run | Commit | Gate message | What followed |
|---|---|---|---|
| [49974026478](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49974026478) | `467adab08` | `RELEASE GATE REFUSED (api): … CI run 49974026395 (attempt 1, push) concluded cancelled` | the next API push `7c263a314` deployed it (run 49975311256) |
| [49976961846](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49976961846) | `6f47cb907` | `… CI run 49976961490 (attempt 1, push) concluded cancelled` | no API-path push followed; manual dispatch run [49980532997](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49980532997) |
| [49981995052](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49981995052) | `9791fb5e9` | `… CI run 49981995025 (attempt 1, push) concluded cancelled` | no API-path push followed; manual dispatch run [49984359988](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49984359988) |

`deploy-api.yml` starts only on a `push` whose paths match, or by hand. After the second and third
refusals the newer commits matched no API path, so nothing re-ran the deploy: the live API stayed
behind `main` and D-212 light 4 (Deployed, read from the newest Deploy API run) stayed red, holding
every landing, until a session dispatched Deploy API on `main` after main CI passed. `docs/DEPLOY.md`
names this as the "Remaining liveness limitation (API)". The web side was solved by
`DEPLOY-web-catch-up` (D-388); this row builds its API twin.

## The fix

A separate workflow, for the same two reasons the web twin found (its Build notes):
`require-green-release.mjs` (`contextProblem`) refuses every event but `push` and
`workflow_dispatch`, and `scripts/requireGreenRelease.test.ts` pins `deploy-api.yml`'s job graph.
`deploy-api.yml` is not edited.

1. `.github/workflows/deploy-api-catch-up.yml`: `on: workflow_run` of `CI`, `types: [completed]`,
   `branches: [main]`; `permissions: contents: read, actions: write`; concurrency group
   `deploy-api-catch-up` with `cancel-in-progress: true` (the newest CI completion decides); check out
   `main` with `fetch-depth: 0`; run the decision; report it as a notice (a warning when a person
   should look); when owed, `gh workflow run deploy-api.yml --ref main` with **no inputs**, so
   `reset_reviewer_passwords` keeps its default `false`. No wrangler, no Cloudflare secret, no secret
   but `GITHUB_TOKEN`.
2. `scripts/deployApiCatchUp.mjs`: a pure `decideApiCatchUp(c)` plus I/O that prints `deploy=`,
   `notice=` and `reason=` for `$GITHUB_OUTPUT`, like `scripts/deployWebCatchUp.mjs`. It reuses that
   module's `webPathsOf` (a generic reader of a workflow's `push.paths` block) and `matchesAnyPath`
   without editing it.

### Decision rule

A deploy is owed only when every check holds, in this order; the first that fails names the skip.

1. The CI run concluded `success`.
2. It was a `push` to `main`.
3. It was a green CI on `main`; being `main`'s tip is **not** required. The tip requirement was removed
   on 22 Dec 2026, the way the web twin removed it on 21 Dec 2026 (D-388). The dispatched run resolves
   its own target - the newest main commit whose own CI concluded green - so that commit, not this CI
   head, is the subject of checks 5-7 below. While the requirement held, main took merges every couple
   of minutes, so a green CI that was no longer the tip skipped with "main moved on", and when the
   tip's own CI concluded red nothing shipped the green commit underneath it. Measured 22 Dec 2026:
   `9409c6b10` (04:38:41Z), `13cfbbf85` (04:40:28Z), `b3b19eaa0` (04:41:07Z) and `2fad18ac1` (04:42:51Z)
   all concluded green on main, the catch-up raised at 04:43:47Z skipped with "main moved on to
   `ef7ee8542`; that commit's own CI decides", and the four fixes only went live because a later
   commit's own Deploy API run resolved `c8e3963c1` as its target.
4. The live API commit is readable: `https://skipwait.me/api/health`, JSON `commitSha`, a full
   40-character lowercase SHA. Anything else (unreachable, not JSON, short or missing SHA) skips with a
   warning.
5. The live commit differs from the target (otherwise production already serves what a dispatch would
   build, and the dispatch is a no-op success nobody can act on).
6. The live commit is an ancestor of the target; otherwise skip with a warning and never override it.
7. A file changed between the live commit and the target matches Deploy API's own `on.push.paths`, read
   from `deploy-api.yml`, never copied.
8. No rollback is in force or under way. Every `rollback.yml` target is a commit on `main`, so a
   rolled-back live commit is always an ancestor of `main`'s tip and check 6 never sees it. So: no
   `rollback.yml` run is queued or running, and no finished `rollback.yml` run whose `recover-api` job
   ran (any conclusion but `skipped`; a web-only rollback skips it) was created after the newest
   successful Deploy API run for the live commit. Otherwise skip with a warning: a deliberate
   rollback stays until a person dispatches Deploy API or a new API push deploys.
9. No Deploy API run (any event, any commit) is queued, waiting or in progress: it shares the
   `deploy-api` queue, its outcome decides, and the next green main CI checks again. (Wider than the
   web twin's "for this head", so a run already deploying an older API commit is not followed by a
   redundant release of the same runtime.)
10. The newest finished Deploy API run did not fail after its release gate passed. A refusal (failed
    `release-gate` job) or a run replaced in the queue before any job started is what the catch-up
    recovers. A run whose `release-gate` succeeded and which then failed or was cancelled is a real
    failure or a person's stop: skip with a warning, never retry around it.

Then it dispatches Deploy API on `main`. Every Deploy API gate runs unchanged in the dispatched run:
`require-green-release.mjs --target api` (green CI on that exact commit, the superseded refusal),
the `deploy-api` queue, migration-first, the `--once` rechecks, the reviewer-reset validation (no
reset requested), canonical exact-SHA verification and the `api-runtime` marker.

**Accepted side effect.** A dispatched Deploy API run always classifies as `runtime`. When the only
API-path change since the live commit is a deploy-pipeline file (`deploy-api.yml` or a deploy
script), its own push run leaves the runtime where it is, and the catch-up then makes a full
runtime release of unchanged code, as a manual dispatch would. Such commits are rare: 2 of the 1,307
first-parent `main` commits from Nov 1 to `8289e4bd2`.

**Known gap in the web twin (not changed here).** `deploy-web-catch-up.yml` relies on check 6 alone,
which cannot see a web rollback to an older `main` commit; after one, the next green main CI with a
web-path change since the rollback target dispatches Deploy Web on `main`. Reported for a separate row.

## D-437 precheck: what 10/10 means here

No person sees this directly; its users are every seeker, referrer and administrator who needs the
API `main` already carries, and every session whose landing a red light 4 holds.

- **Every entry path:** a refused push run (cancelled or red CI), a run replaced in the queue, a
  pipeline-only change, a docs-only push after any of those, a manual dispatch already running.
- **Never worse than today:** no release gate is skipped or weakened; no inputs are passed; a rollback,
  a real deploy failure, an unreadable live commit or a non-ancestor live commit is left alone with a
  warning in the run's annotations and summary; any GitHub read error fails the catch-up run red
  (visible) and dispatches nothing.
- **Empty and error states:** no API-path change, production already serves the newest green commit,
  CI not green, a run already queued: each a one-line notice naming the commits.
- **Trust:** the dispatch is the documented manual recovery (`docs/DEPLOY.md`), run by
  `github-actions[bot]`, the same path the web twin has used since D-388.

## Tests (red first)

`scripts/deployApiCatchUp.test.ts` (Vitest):

- Every skip reason of the ladder above, each with its notice flag, and the deploy case.
- Path matching against the real `deploy-api.yml` `push.paths` (`server/**`, `shared/**`,
  `drizzle/**`, `src/worker.ts`, `wrangler.jsonc`, the workflow itself; `docs/**`, `client/**` and
  `README.md` do not match).
- Health parsing: a full SHA is read; a short, uppercase, missing or non-string `commitSha`, invalid
  JSON or an empty body give `null`.
- The rollback and newest-run classifiers: a rollback whose `recover-api` was skipped is ignored; one
  that ran after the live commit's deploy is in force; one before it is not; a queued rollback is
  under way; a refused run, a replaced run and a run that failed after its gate are told apart.
- The workflow contract: the `workflow_run` trigger on CI/completed/main; `contents: read`,
  `actions: write`; the `deploy-api-catch-up` concurrency group with `cancel-in-progress: true`; the
  dispatch only when owed, with no `-f`/`-F`/`--field`/`--raw-field`/`--json` and no mention of
  `reset_reviewer_passwords`; no wrangler, no Cloudflare secret, no secret but `GITHUB_TOKEN`; and
  `deploy-api.yml` keeps its own triggers and gate.

## Acceptance

Focused tests, `scripts/requireGreenRelease.test.ts`, `scripts/deployWebCatchUp.test.ts`,
`node scripts/check-deploy-triggers.mjs` and `pnpm check` green; `scope-check` clean; required CI
green. `docs/DEPLOY.md` replaces "Remaining liveness limitation (API)" with an "API catch-up"
paragraph; `docs/SYSTEM_MAP.md` names the job on the runtime-deploy row. After landing, the first
real catch-up run on `main` is linked here; until then it is unverified.

## Build notes (Claude Code · db76, Dec 17)

- **After registration, #2805 (issue #2804) stopped CI on `main` cancelling itself**: every main commit now
  has its own CI group and runs to the end. The catch-up still owns the cases that remain: a red main CI at
  the API commit followed by green non-API commits, a Deploy API run replaced in the `deploy-api` queue,
  and a CI run cancelled by a person.
- `scripts/deployApiCatchUp.mjs` makes no GitHub read until checks 1-7 owe a deploy; checks 8-10 then read
  the newest 20 Deploy API runs (the queue allows one running and one pending, so an active run is always
  among them), the jobs of the newest finished one, the newest successful Deploy API run for the live
  commit (`head_sha` filter) and the newest 30 `rollback.yml` runs, reading jobs only for a rollback that
  could hold the live commit. A rollback found while no successful Deploy API run for the live commit is
  known counts as in force (the safe answer).
- **Dry run, read-only, 09:41 UTC**: run locally with a real token and the live `/api/health`
  (`e52b43118`) against the branch head, it passed checks 1-8 (rollback state `none`: both `rollback.yml`
  runs, Nov 23, predate the live commit's deploy) and skipped at check 9, because Deploy API runs
  50020328953 (in progress) and 50021543905 (pending) were in the queue. With `CI_CONCLUSION=cancelled` it skipped at check 1. Nothing was dispatched.
- `docs/DEPLOY.md` also corrects the web catch-up line that said it "never overrides a rollback": per
  D-541 (4) it relies on ancestry alone and cannot see a web rollback to an older `main` commit.

## Status

- DEPLOY-api-catch-up: in progress — Claude Code · db76 — 2026-12-17 — branch agent/queue/deploy-api-catch-up
