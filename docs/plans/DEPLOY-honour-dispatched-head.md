# DEPLOY-honour-dispatched-head: resolve-target honours the dispatched head or refuses loudly (incident #7856)

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-271828182845904523536.md) · `agent/queue/deploy-honour-dispatched-head` · no dependencies (incident fix).

**Human:** on 1 Jan 2027 every Deploy API (Cloudflare Containers) run has been failing the new step `The commit this run was asked for is the commit it shipped` (PR #7840) while still deploying: the latest run, 53113097573, was dispatched for `a988afe1d6` and shipped `4391d026b1` because the resolver picks the newest journey-tested main commit at execution. The owner's fix shape in `docs/deploy-target-mismatch.md` has three steps; only the red verdict (steps 2-3) exists. Production keeps moving but incident #7856 stays open, the board reads `No open incident: red`, and **landings are held** (D-520 (5)).

## Evidence (1 Jan 2027; origin/main `005b9eeda0`; live API `4391d026b1`; workflow, scripts, run logs and issue #7856 read)

- **Incident.** Issue #7856 (`incident`, open 05:56 UTC 1 Jan 2027): seven Deploy API failures in a row that morning (runs 53099180345, 53100815286, 53102452279, 53106229365, 53107347297, 53109786586, 53113097573), each a comment on the issue. The board (`node scripts/next-task.mjs --status`): `7. No open incident: red — open incident issues: 1`; `Confirmed red: landings only are held except registered incident/release fixes and documentation-only pull requests (D-520 (5))`.
- **The failing step.** `.github/workflows/deploy-api.yml:554-598` (PR #7840, commit `970f4bfe92`, `DEPLOY-requested-vs-resolved`): `if [ -n "$REQUESTED" ] && [ "$REQUESTED" = "$RESOLVED" ] … else … exit 1`, printing `::error title=Shipped a commit this run was not dispatched for::requested …, resolved and shipped … - <relation>`. Run 53113097573's log: `requested: a988afe1d6c8e42d75d037e06bdbd0594d378159`, `resolved: 4391d026b1f7fa7dacdf9711c0ac20579dd2a32d`, "resolved is an ancestor of requested: the resolver chose an older commit". Production answers `4391d026b1` (`/api/health/ready` `commitSha`).
- **The resolver.** `resolve-target` (`deploy-api.yml:100-144`) reads the live tip of main, then `target=$(node scripts/releaseTarget.mjs --deployed "$live" --cap 25 --budget-ms 90000)` (`:134`), prints `deploy target: $target` (`:138`) and `deploy requested: $GITHUB_SHA` (`:144`). `scripts/releaseTarget.mjs` selects the newest commit whose own tree passed the journeys (`journeyTestedMainTarget`, `:215`; `TARGET_CAP = 25` `:28`; `WALK_BUDGET_MS = 90_000` `:45`) — `DEPLOY-newest-tested-at-execution` and `RELEASE-target-journey-tested` (owner, 27 Dec 2026). `scripts/deployTargetDecision.mjs` `decideDeployTarget` answers `ship` / `nothing-owed` / `blocked` for the resolved target only and never compares it with the requested head.
- **The conflict.** `DEPLOY-requested-vs-resolved` makes resolved ≠ requested red; the resolver still deliberately picks the newest tested commit at execution, and merges outrun CI (docs/deploy-target-mismatch.md measured 14 of 20 runs shipping a different commit). Before #7840 that reported success; after #7840 it fails every such run.
- **The owner's fix shape (docs/deploy-target-mismatch.md, 1 Jan 2027, verbatim intent).** "1. `resolve-target` must either honour the dispatched head or refuse and say why it is not honouring it. 2. The run must fail when the sha it built is not the sha it was asked for. 3. A deploy that cannot ship the commit it was dispatched for is red, not green." Step 1 is not implemented. The doc: the comparison belongs in the decision script so it is tested rather than only read.
- **Not covered** (1 Jan 2027; origin/main `005b9eeda0`; rows, decisions, open PR titles checked): no row, decision or open PR names #7856, `DEPLOY-requested-vs-resolved` or the resolver decision. Related: `PROCESS-deploy-lag-structural` (owner), done rows `DEPLOY-merging-publishes` (D-3000), `DEPLOY-web-target-5xx-retry`, `DEPLOY-rollback-outcome-truth`.

## What to build (`owns`)

`.github/workflows/deploy-api.yml`, `scripts/releaseTarget.mjs`, `scripts/releaseTarget.test.ts`, `scripts/deployTargetDecision.mjs`, `scripts/deployTargetDecision.test.ts`, `docs/deploy-target-mismatch.md`, this packet and its row file.

- **Decide the pair in the tested decision script.** `scripts/deployTargetDecision.mjs` gains the requested head (`headSha` is already an input of `decideDeployTarget`): when the requested head differs from the resolved target, honour the requested head if it qualifies under the release rule — its own tree executed and passed the required jobs and the journeys, and shipping it does not move production backwards — so `resolve-target` builds that head and `deploy target` equals `deploy requested`; when it does not qualify (no journey evidence, CI not concluded, not on main, production already ahead of it) the run refuses with `blocked` and a reason that names both shas and why, instead of silently shipping a different commit. Production already serving or passing the requested head stays a quiet `nothing owed`.
- **Keep every guarantee.** Never ship a commit whose own tree has not passed the journeys (`RELEASE-target-journey-tested` stays whole); never downgrade production past a commit it already serves; keep the bounded walk and its budget (`WALK_BUDGET_MS`, `TARGET_CAP`); keep D-1241's blocked on an empty/unreadable target; **do not weaken or remove the red verdict step** (`.github/workflows/deploy-api.yml:554-598`) — it must pass because the run shipped what it was dispatched for.
- **Print it and pin it.** `resolve-target` prints `deploy target:`, `deploy requested:` and the decision line (`ship what was requested` / `nothing owed` / `blocked: <reason>`). Red-first pins in `scripts/deployTargetDecision.test.ts` and `scripts/releaseTarget.test.ts`: requested equals resolved → ship; requested differs and qualifies → honours the requested head; requested differs and does not qualify → blocked naming both shas and the reason; production ahead of requested → nothing owed; production behind requested → ship; existing walk/budget/no-downgrade pins stay green.
- **Close the incident on proof.** Once a Deploy API run on the merged fix ships the commit it was dispatched for, or is green because nothing was owed, comment on #7856 with the run id, the requested, resolved and answered shas and close it. Update `docs/deploy-target-mismatch.md` with the resolved rule and the closure.

**Not in scope:** the deploy gates and readiness polls, the Cloudflare container build or image, the deploy-pages web resolver, the release gate's own evidence walk, the red verdict's wording beyond what the decision needs, prices, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any run and any head:** a dispatched or push run whose head qualifies ships exactly that head and its verdict step passes; a head that does not qualify is a loud `blocked` with the reason, never a silent substitution; nothing owed stays quiet; no run ships an untested tree or moves production backwards.
- **Truth (D-153):** `deploy target:`, `deploy requested:` and the decision line tell the same story the run acts on; incident #7856 closes only on a run that proves it.
- **No new cost or risk:** no new provider, dependency, switch or spend; no change to the deploy target's guarantees; the workflow change is limited to passing the pair and printing the decision.
- **Exact-head proof:** unit tests for the decision and resolver, the deploy workflow shape tests, required CI on the exact head (D-082), and one real Deploy API run on the merged fix whose requested/resolved/answered shas agree.

## Acceptance

- Red-first pins fail before the change and pass after; `scripts/deployTargetDecision.test.ts`, `scripts/releaseTarget.test.ts`, the deploy workflow shape tests, `pnpm check` and required CI on the exact head pass (D-082).
- One real Deploy API run after the merge: the run log's `deploy requested:` equals `deploy target:` and `The commit this run was asked for is the commit it shipped` passes (or the run is green as nothing owed), production answers `commitSha` equal to the requested head, and incident #7856 is commented and closed with those shas and the run id.
- No change to the gates, readiness poll, container build, web resolver, prices, money, login, identity, privacy, legal text or ranking order, and the red verdict step is not weakened.

## Sources

- Code on origin/main `005b9eeda0`: `.github/workflows/deploy-api.yml:100-144,554-598`; `scripts/releaseTarget.mjs:21,28,45,215,318`; `scripts/deployTargetDecision.mjs`; tests `scripts/releaseTarget.test.ts`, `scripts/deployTargetDecision.test.ts`.
- Docs: `docs/deploy-target-mismatch.md` (1 Jan 2027, owner fix shape and correction); decisions D-1130, D-1241, D-1324, D-3000, D-153, D-437, D-434, D-520 (5), D-200, D-271828182845904523536.
- Issue #7856 (`incident`, open 1 Jan 2027 05:56 UTC) and its comments; run 53113097573 log; live `GET https://skipwait.me/api/health/ready` → `commitSha` `4391d026b1f7fa7dacdf9711c0ac20579dd2a32d`.

## Status

- DEPLOY-honour-dispatched-head: in progress — Claude Code · db76 — 2027-01-01 — branch agent/queue/deploy-honour-dispatched-head (registered by CEO review, D-085, D-515 stand-in, on origin/main `005b9eeda0`).
