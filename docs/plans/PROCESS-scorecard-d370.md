# Packet PROCESS-scorecard-d370: the scorecard counts closed gaps after D-370 (CEO review, Dec 17 2026)

> Read `docs/BRIEF.md`, `docs/DECISIONS.md` (D-166, D-370, D-520) and `AGENTS.md` first. Any session may add a row through a docs pull request that says why (D-200).

## 1. Finding (CEO review, Claude Sonnet 4.5 · b607, December 17 2026)

Read receipt: main `c3254be37`; `docs/BRIEF.md`, `docs/DECISIONS.md` through D-546, `scripts/scorecard.mjs`, `scripts/scorecard.test.ts` and `scripts/queue-gate.mjs` read. `node scripts/scorecard.mjs` on main printed:

- `Tier 1 code merges without an independent pass: 30 (#2121, #2728, …)`
- `Tier 1 code merges whose pass predates head-pinned verdicts: 0`
- `Product-code merges with no queue row: 5 (#2748, #2824, #2832, #2851, #2893)`

Both lines now misstate the rule.

1. **Retired review rule.** `scripts/scorecard.mjs` was written Oct 31 (`c3ee57b50`, D-166). D-370 (owner, Nov 20 2026) then ruled: "green required CI alone lands every pull request, at every tier; no independent review is required or handed out, and no rule reads a session's model name". Counting 30 Tier 1 code merges as "without an independent pass", and its two companion lines, measures a requirement that no longer exists. `scripts/scorecard.test.ts:148-150` pins the wording.
2. **"No queue row" is any queue-gate violation.** `scripts/scorecard.mjs:102` prints `untracked` for any non-null `queueGateViolation(...)`, and `:229-238` passes no `issues`, `pullRequestBody` or `closingIssues`. So:
   - #2824, #2832, #2851 and #2893 are `agent/bug/<issue>-…` branches that the gate accepts when the PR names the bug issue it closes (`scripts/queue-gate.mjs:62-81`); the scorecard calls them "no queue row".
   - #2748's `GROUP-provider` row exists and carries its branch `agent/queue/group-provider-mapping-complete` (so `queueGateViolation` at line 70 returns null); the violation is `docs/plans/assignments.json`, which is outside that row's four owned paths. One row's path list, not the absence of a row, is the finding.

## 2. What to change

Script and docs only; no product, money, identity, privacy, sign-in, provider, migration, dependency or switch change. Keep the scorecard's other counts and the queue gate itself unchanged.

- Treat the three Tier 1 independent-review metrics as history under D-370: drop them or label them (for example "before D-370") and stop presenting them as current gaps; update `scripts/scorecard.test.ts` to pin the new wording.
- Count "no queue row" only for merges that truly have no row and no bug-issue fix branch: pass the PR's closing issues and body into the gate, or print the actual `queueGateViolation` reason (for example a path outside the row's owns). Exclude a registered-row or bug-issue merge from the "no queue row" list.
- Add tests for: a `agent/bug/<n>` merge with its closing bug issue is not "no queue row"; a merged PR whose branch matches a row but touches a path outside that row's owns reports that reason; a Tier 1 merge after D-370 is not reported as an independent-review gap.

## 3. Verification

`LANG=en_US.UTF-8 pnpm vitest run scripts/scorecard.test.ts scripts/queueGate.test.ts`, `pnpm check`, token audit, migration lint and deploy-trigger checks; the docs pull request lands with required CI green.

## 4. Rating

9/10: the CEO review's headline numbers stop counting 30 merges as missing a retired pass and 5 as untracked (four bug fixes and one existing row). Strongest counterargument: the scorecard already says its PR sample is one page (a floor) and its numbers are informational, and the review can read D-370 itself. The wording still misleads every weekly review that trusts the count.

## 5. 10/10 precheck

On every run, a maintainer can distinguish a genuinely unregistered product merge from a bug-fix branch or a path outside a registered row’s declared `owns`. If a row moved after the merge, report what was true at merge time or mark it unknown. Today’s queue cannot establish that CI failed or that independent review was required (D-370).

The plain-text CLI distinguishes normal counts, zero results and unknowns, and states when a read fails, including offline. It prints no names or PR body data. No UI, device or location-specific behavior changes.

## 6. Correction and replay (Dec 18, 2026)

The CLI retired all three Tier 1 review lines and the review-lock reads (D-370). It counts bug branches by format without inferring historical issue eligibility. The live gate requires non-closing `Refs #<issue>` and rejects closing associations (see [the queue gate](../../scripts/queue-gate.mjs#L44-L58)). #2832 used `Refs #2823` but had a nonstandard branch.

Correction to §1: #2748 repointed the `GROUP-provider` row in that very merge (`548d391c`). Looking only at today's registry missed the old branch; the merge's first parent still matched it. This was not a scope denial: `scope-check.mjs` always allows `docs/plans/assignments.json`, even outside declared `owns`.

Replaying #2921's five PRs against registry `1900b7a7` and their first-parent diffs found **0 missing rows**, **3 numbered bug-fix branches** (#2824, #2851, #2893), **1 nonstandard bug branch** (#2832) and one notice: `Outside declared owns (notice): #2748 GROUP-provider: docs/plans/assignments.json`.

## Status

- PROCESS-scorecard-d370: done — [8e324b80e](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/8e324b80e7667df4148b1867ee782b0255fa605c) — gpt-6.3-astra · 5cab — 2026-12-18 — retired review metrics and corrected queue matching; 54/54 focused tests passed; required CI and PR merge pending. Make-green takeover — Claude Code · db76 — 2026-12-18: the only red check on #3130 was the `e2e/device-auto-prompt.e2e.ts` cookie-notice race, also red on main and fixed there by #3149 (BUG-3148); merged origin/main 80ec87dd5, no scorecard change needed.
