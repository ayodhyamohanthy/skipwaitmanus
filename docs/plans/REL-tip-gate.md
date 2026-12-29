# REL-tip-gate — gate the deploy on the tip, and batch main CI

> Row `REL-tip-gate`, decision `D-605`. Status: proposal for review, no runtime change in this pull request.
> This packet registers the work; the workflow and gate changes land on this row with their own red-first
> tests and a real deploy as proof.

## 1. The defect, measured

Main takes a merge every 60 to 90 seconds while agents work. Every merge starts a full CI run on main, and
`ci.yml:15` deliberately does not cancel a superseded main run (`cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}`,
#2804), because the release gate needs a CI run for each SHA that might deploy. Each Deploy Web run then waits
in its `release-gate` job for CI on the exact pushed commit (`scripts/require-green-release.mjs`,
`deploy-pages.yml` job `release-gate`).

The queue therefore grows faster than it drains, and live trails main.

Measured on 18-19 December 2026:

| Fact | Value | Source |
|---|---|---|
| Deploy Web run for the hero truth fix (merge `e484dcd`) | created 18:50:57Z, success 19:35:26Z: **44 m 29 s** | Actions run list for `deploy-pages.yml` |
| Two newer deploys during that run | `9c9ee94` created 19:09:07Z, `efd62986` created 19:29:56Z, both **cancelled while pending** | same |
| Why cancelled | one pending run per concurrency group; each new push replaces the pending one. Running deploys are never killed (`deploy-pages.yml:24-26`, `cancel-in-progress: false`) | workflow file |
| Live lag at the time | live commit `ee79625` while main was `17bb8ddf`, about 45 minutes behind | `meta[name=git-commit]` vs main |
| A deploy that failed | `9a24f884`, 18:44:21Z to 18:57:15Z, job `release-gate`, step "Require green CI on this exact commit": correct refusal, not a broken deploy | run jobs |

What a stranger saw: the landing hero named companies with no verified referrer until 19:35:26Z, 44 minutes
after the fix that stops it merged.

## 2. What the change is

1. **Batch main CI.** `ci.yml` cancels a superseded run on `main` as it already does on branches, so only the
   tip's run holds a runner for long.
2. **Gate the deploy on the tip.** The deploy resolves `main`'s tip when the run starts, checks that commit out,
   and passes it to the gate, so the SHA the gate approves is the SHA the build produces. A queued run that
   starts late ships the newest code instead of a commit that is already stale.

## 3. What it gives up

- **The exact-SHA release guarantee built in D-370, #748 and D-541.** Today every deployable commit carries its
  own main CI run, a deploy refuses a SHA whose own CI is not green, and a superseded SHA never deploys on
  another commit's evidence. After the change, a deploy ships the tip and stands on the tip's CI alone.
- **The per-commit record.** A cancelled superseded run leaves no green CI on that SHA, so "was commit X green
  on its own" becomes unanswerable for intermediate commits. Only the tip keeps that evidence.
- **Predictable release identity.** Live would move with whatever the tip is at the moment a run starts, so the
  deployed SHA is decided at run time rather than by the push that triggered it.

## 4. What it buys

- Deploys land minutes after the last merge instead of trailing main by up to 45.
- The CI queue stops growing without bound, so the tip's own CI starts sooner.
- Runner minutes go to the tip instead of to every intermediate merge.

## 5. Implementation on this row

- `ci.yml`: concurrency for `main` becomes cancel-in-progress, with a comment naming D-370/#748/D-541 and this
  decision so the change is not mistaken for an accident.
- `deploy-pages.yml`, `deploy-api.yml`: a first job resolves the tip (full SHA) and exports it; every later job
  checks out that SHA; `release-gate` runs `require-green-release.mjs` with that SHA.
- `scripts/require-green-release.mjs`: accept an explicit target SHA and refuse when it is not the current tip,
  so a run cannot approve a stale commit.
- Red-first tests in `scripts/requireGreenRelease.test.ts` for: tip resolution, refusal of a non-tip SHA, the
  superseded refusal still firing, and a cancelled CI on the tip still refusing release.

## 6. Proof this row owes

1. Red-first unit tests above, then green.
2. One real deploy on a day main moves at least every two minutes, showing the deployed SHA equals the tip at
   run start and that live lag is minutes, not tens of minutes.
3. `docs/DEPLOY.md` and the AGENTS.md release paragraph updated to describe the new guarantee in the same words
   the code enforces.

## 7. Counterargument, and the alternative that keeps the guarantee

The current design is deliberate: it never ships a commit on another commit's evidence, and the cost is lag,
not loss, because the newest queued run does eventually ship. If a stable release identity matters more than
minutes, the cheaper change is a scheduled deploy of the tip every 15 minutes beside the per-push runs. That
keeps the exact-SHA rule for anything a push deploys and bounds the lag without touching the gate. This packet
recommends the tip-gate because it also stops the queue growing, and names the scheduled alternative so the
reviewer can choose the smaller change instead.

Rated 6/10: real, measured, and visible to a stranger, but it trades away a guarantee the repo built on
purpose, and a scheduled deploy gets most of the benefit without that trade.
