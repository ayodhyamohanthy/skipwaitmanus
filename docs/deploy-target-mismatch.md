# A Deploy API run that ships a commit other than the one it was dispatched for, and reports success

Recorded 1 Jan 2027 from run logs and live reads. This is the row, not a theory: every value below is
quoted from the run's own output or from production at the time of reading.

## What happened

- Deploy API run **53088125303**, event `workflow_dispatch`, dispatched 2027-01-01T04:24:49Z (09:54:49 IST)
  for head **5f3a4353b72e24547a08ea12e73dd442d5d365fd** (PR #7553, the job page's inlined font fallbacks).
- Its `resolve-target` job printed, at 04:25:50Z (09:55:50 IST):
  `deploy target: 3cbd0d767dd53d0f6474745dcc767aa15b1522ca`
- Every job in that run concluded **success**: resolve-target, release-gate, reviewer-reset-preflight,
  source-retirement, behind-check, migrate-db, deploy. (`red-fallback-check` skipped, by design.)
- The deploy job's log names `sha=3cbd0d767dd5`, not 5f3a4353.
- Production answered `3cbd0d767dd53d0f6474745dcc767aa15b1522ca` afterwards
  (`https://skipwait.me/api/health/ready`, `build-info.json` targetSha the same, builtAt
  2027-01-01T04:48:23Z).
- **5f3a4353 is not an ancestor of 3cbd0d76.** 3cbd0d76 is 24 commits behind main's tip at the time of
  reading. So the commit the run was dispatched for never shipped, and the run said success.

## Second instance, the same shape, later the same morning

- Deploy API run **53090281008**, `workflow_dispatch`, dispatched 2027-01-01T04:45:59Z (10:15:59 IST)
  for head **82ebecc231306afe8b3b7349dfecaa41b4827d91** (PR #7830).
- Its `resolve-target` job printed, at 04:47:36Z (10:17:36 IST):
  `deploy target: c9a9d57fd44588385f7688d1e8922f556911979d`
- At the time of writing the run was still in flight (deploy job running) and production answered
  `3cbd0d767dd53d0f6474745dcc767aa15b1522ca`, the previous run's target.
- c9a9d57f is 26 commits behind main's tip; the dispatched head 82ebecc2 is 15 behind. 3cbd0d76 is an
  ancestor of c9a9d57f, so this run moves production forward - and still ships a commit that is not the
  one it was dispatched for, which is the point: the run will report success for a target nobody asked
  for, and a reader will conclude the head shipped.

Two dispatches in under an hour, two different heads, the same substitution. This is not one bad run.

## Why it is worse than a plain bug

The run is internally consistent. It resolved a target, built that target, shipped that target, and every
step passed. Nothing lied. The only wrong thing is that the target it resolved was not the thing the
dispatch asked for, and **no step compares those two values**. That is the same shape as the deploy gate:
a check that answers a narrower question than the reader assumes, reporting green. A reader sees "Deploy
API: success" and concludes the tip shipped. It did not.

It also explains, without a second cause, why production sat 24 commits behind main while three of that
day's merges (and #7553) were in the gap: a run dispatched for the tip can resolve an older target and
report success, so the queue looks alive and moves backwards relative to main.

## Fix shape (owner, 1 Jan 2027, verbatim intent)

1. `resolve-target` must either honour the dispatched head or refuse and say why it is not honouring it.
2. The run must fail when the sha it built is not the sha it was asked for.
3. A deploy that cannot ship the commit it was dispatched for is red, not green.

Status, 1 Jan 2027: step 1 is `DEPLOY-honour-dispatched-head` (landed as PR #7924; "Step 1 built" below);
steps 2-3 are the separate witness workflow described under "Witness workflow" below, because
`scripts/requireGreenRelease.test.ts` pins that a job in `deploy-api.yml` carrying a require-green-release step may
have no `if:` beyond its needs condition and a check inside the deploy job is skipped whenever the deploy is. The
resolver walk is `scripts/releaseTarget.mjs`, the decision is `scripts/deployTargetDecision.mjs`, and the workflow
that prints `deploy target:` is `.github/workflows/deploy-api.yml`.

## Step 1 built, 1 Jan 2027: the run honours the dispatched head or refuses it

`DEPLOY-honour-dispatched-head` (incident #7856) implements step 1. `resolve-target` no longer ships the newest
journey-tested commit in the dispatched head's place:

- It asks `node scripts/releaseTarget.mjs --requested <github.sha>` for a verdict on the head the run was dispatched
  for: **qualified** (its own green run executed the journeys, or an identical tree was tested), **pending** (its own
  run is still queued or running) or **refused** (red, green without the journeys, superseded before any verdict, or no
  run), with the reason.
- `scripts/deployTargetDecision.mjs` then decides about that head only: `ship what was requested` when production is
  behind it and it is qualified or pending; `nothing owed` when production runs it or is ahead; `blocked: <reason>`
  otherwise, naming the requested head, why, and the newest journey-tested commit - which is named so a person knows
  what would ship, and is never shipped in its place.
- `deploy target:` and `decision:` are printed from the decision, so `deploy requested:` and `deploy target:` agree on
  every run that ships. The requested-vs-shipped verdict (steps 2-3) is the separate witness workflow under "Witness
  workflow" below: a refused head fails this job and prints an empty `deploy target:`, which the witness reports red
  as no target resolved.

A pending head ships because a dispatch can only name `main`, and the catch-up dispatches exactly when the tip's own CI
run starts; the release gate waits for that run and refuses anything but green with the journeys. The ruling and its
costs (a run waits up to one CI cycle in the gate; under a red tip production holds instead of catching up to the last
green commit) are in [the decision](./decisions/D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000073514.md), rated 8/10.

The incident closes on one real Deploy API run after the merge whose requested, resolved and answered shas agree.

## Correction, 1 Jan 2027: build-info.json never spoke for the API

Every "production answers X" line above that quoted `/api/health/ready` and `/build-info.json` as a pair was
reading two different deploy tracks and calling them one value. The evidence:

- `scripts/writeBuildInfo.mjs` is invoked in exactly one place, the "Build web app" step of
  `.github/workflows/deploy-pages.yml`, and writes `dist/public/build-info.json`, which Pages serves at
  `/build-info.json`.
- The served file says so itself: `"workflow": "Deploy Web (Cloudflare Pages)"`, with that run's `runId`,
  `ref: refs/heads/main` and all 24 `VITE_*` values that build was given.
- No server code writes or reads it (`grep -rn build-info server/` finds nothing), and the response is a static
  asset: it carries an `etag` and no `server-timing`, while `/api/health/ready` carries `server-timing: app;dur=...`
  from Express.
- The page's own `<meta name="git-commit">` matches `build-info.json`'s `targetSha`, because both are the web build.

So `build-info.json` can never carry the API's identity. The API's identity is `/api/health/ready` `.commitSha`
and nothing else. A comparison of the two values agreeing proved nothing about the API - a tautology, and the same
shape as the rest of this document: a check that answers a narrower question than the reader assumes.

## How often the substitution actually happens

Measured across the last twenty Deploy API runs (requested = the run's `head_sha`, resolved = the
`deploy target:` line in that run's resolve-target log): **six shipped the requested head, fourteen shipped a
different one.** The resolver is not broken - it selects the newest commit on main whose own tree executed and
passed the journeys, with guards against downgrades and a bounded walk - but the effect is that the API
systematically trails the head a dispatch asked for, and before the comparison step nothing could see it.

## How to check it again

    GET /repos/ayodhyamohanthy/skipwaitmanus/actions/runs/<run_id>/jobs
    # resolve-target job log, the line "deploy target: <sha>"
    GET https://skipwait.me/api/health/ready?cb=<ns>          -> .commitSha
    GET https://skipwait.me/build-info.json?cb=<ns>           -> .targetSha, .builtAt

Compare the three shas: the run's `head_sha`, the resolved `deploy target`, and what production answers.

## Witness workflow (1 Jan 2027)

The requested-vs-shipped verdict is its own workflow, `.github/workflows/deploy-verdict.yml`, running
`scripts/deployVerdict.mjs` on every completed `Deploy API (Cloudflare Containers)` run (`workflow_run`).
It never deploys and never stops a deploy. It reads the completed run's `head_sha` and the resolve-target
job log's `deploy requested:` / `deploy target:` pair, asks the compare API for their ancestry, reads the
live API commit from `/api/health/ready`, and fails its own run loudly naming both shas, the ancestry and
the live sha when they differ. A run whose resolve-target output carries no target (cancelled before it ran,
never started, or a refused head) is red naming that fact rather than passing silently. After
`DEPLOY-honour-dispatched-head` (PR #7924) every run that ships prints `deploy requested` equal to `deploy target`,
so the witness passes it; the pair is printed by `resolve-target`
in `.github/workflows/deploy-api.yml`; the in-workflow step added by PR #7840 was removed because every
mismatched run failed there instead of only reporting the verdict.
