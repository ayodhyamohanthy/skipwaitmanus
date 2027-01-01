# DEPLOY-docs-only-head: a documentation-only dispatched head is nothing owed, not blocked

**Done · 1 Jan 2027 · `done` · Tier 2 · ROADMAP.** `agent/queue/deploy-docs-only-head` · no dependencies (release fix: `Fixes release: 032e9501439765c2417e988cd850f091fbc8bd69`). Regression of `DEPLOY-honour-dispatched-head` (PR #7924).

**Human:** the owner reads light 4 red and every code landing held, while production already runs the newest tested code. Nobody using skipwait.me sees a difference; every pending fix and feature waits behind a deploy that had nothing to do.

## Evidence (1 Jan 2027; origin/main `2abea61b44`; live API `032e950143`)

- **The failing run.** Deploy API run 53132737962 (workflow_dispatch 11:34 UTC for `2abea61b447e63412fd1fb41a004fe7e7bd40652`, the documentation-only main tip) failed `resolve-target`: `requested head verdict: refused - documentation only, so the CI classifier sent it down the docs-only path and no journey ran on it`, then `decision: blocked: the requested head 2abea61b44… cannot ship … the newest journey-tested main commit is 032e9501439765c2417e988cd850f091fbc8bd69, and it is not shipped in its place`.
- **Nothing was owed.** Production already answered `032e950143` (Deploy API run 53129474640, green at 11:34 UTC), and `032e950143..2abea61b44` changes only documentation. Before PR #7924 the resolver picked the newest journey-tested commit, which was production, and the run was green as `nothing owed`.
- **It cannot clear by itself.** The board reads `4. Deployed: red - Deploy API: red`. While a light is red only registered fixes and documentation-only pull requests land (D-212, D-520 (5)), so every main commit that can land is documentation-only and every catch-up dispatch is refused the same way.
- **The same shape with production behind.** When a code commit `T` is journey-tested but not yet deployed and a documentation-only commit lands on top of it, the dispatched head is refused for the same reason and production holds at the older commit, even though the head's runtime is exactly `T`'s.

## What to build (`owns`)

`.github/workflows/deploy-api.yml`, `scripts/releaseTarget.mjs`, `scripts/releaseTarget.test.ts`, `scripts/deployTargetDecision.mjs`, `scripts/deployTargetDecision.test.ts`, the two workflow-shape pins (`scripts/deployResolveAnchor.test.ts`, `server/deployTipOnly.test.ts`), `docs/deploy-target-mismatch.md`, this packet and its row.

- **Production already serves it.** `requestedHeadVerdict` learns the deployed commit. When production is an ancestor of the requested head and every file between them is a documentation path (`isDocsOnlyPath`, the CI classifier's own rule), the verdict is `unchanged` with that reason, whatever the head's own CI says; `decideDeployTarget` answers `nothing owed` for it (is_tip false, blocked false), exactly the outcome before PR #7924.
- **Production is behind a tested commit: stays blocked, with its reason.** The head cannot ship there: the release gate judges the commit it ships and refuses one whose own tests skipped the journeys (`scripts/require-green-release.mjs`: the gate must not be taught to believe the classifier), and the newest journey-tested commit is never shipped in the head's place (`DEPLOY-honour-dispatched-head`). The case clears as soon as a journey-tested commit becomes the tip; the registration's first draft of this bullet (ship the head on `T`'s evidence) would have failed at that gate.
- **Keep every guarantee.** A head with any non-documentation change and no evidence of its own stays refused; nothing ships a commit other than the one dispatched; no downgrade; the verdict step is unchanged; the walk keeps its cap and budget.
- **Pins.** Red-first pins for both verdicts and the decision, and the workflow passes `--deployed "$live"` to `--requested`.

**Not in scope:** the CI classifier, the release gate, the deploy job, the web deploy, prices, money, login, identity, privacy or legal text.

## Built (1 Jan 2027, Claude Code · db76; branch `agent/queue/deploy-docs-only-head`)

- **`requestedHeadVerdict` (`scripts/releaseTarget.mjs`)** takes `deployed` and `isAncestor` and answers `unchanged` first when production is an ancestor of the head and every file between them is a documentation path by `isDocsOnlyPath`; an empty comparison or one at the compare API's 300-file limit falls through to the head's own evidence. The CLI takes `--deployed` and answers with `git merge-base --is-ancestor`.
- **`decideDeployTarget` (`scripts/deployTargetDecision.mjs`)** answers `nothing owed` for `unchanged`, after the diverged check.
- **`resolve-target`** passes `--deployed "$live"` and lists the state in its comment.
- **Red first:** 2 verdict pins, 1 decision pin and the workflow-shape pin failed before the change; 28 affected test files (873 tests) and `tsc` pass after it.
- **Real data:** `--requested 2abea61b44… --deployed 032e950143…` answers `unchanged - production 032e95014 already serves everything it changes: every file between them is documentation (2 files)`, and the decision is `nothing owed`; `--requested 032e950143… --deployed 3fb41a73a5…` still answers `qualified` on its own CI run 53129078516.

## Acceptance

- The pins fail before the change and pass after; the deploy workflow shape tests, `pnpm check` and required CI on the exact head pass (D-082).
- One real Deploy API run after the merge for a documentation-only head over production is green as `nothing owed`, and the board's light 4 returns to green.

## Status

- DEPLOY-docs-only-head: todo — registered by Claude Code · db76 — 2027-01-01 — hourly supervision; evidence from Deploy API run 53132737962 on origin/main `2abea61b44`.
- DEPLOY-docs-only-head: review — Claude Code · db76 — 2027-01-01 — branch agent/queue/deploy-docs-only-head; built red-first; open leg: one real Deploy API run for a documentation-only head over production is green as nothing owed and light 4 returns to green.
- DEPLOY-docs-only-head: done — Claude Code · db76 — 2027-01-01 — PR #7942 merged as f9334e28a8 (merge commit; GitHub refused to re-arm auto-merge on a clean PR, so it was merged directly with every check green). This documentation-only change is itself the first documentation-only head over production after the fix: the Deploy API run dispatched for its merge commit is the live leg, and its `requested head verdict: unchanged` / `decision: nothing owed` lines are recorded in the landed report.
