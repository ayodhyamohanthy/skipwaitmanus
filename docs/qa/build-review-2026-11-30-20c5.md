# Build workflow review — November 30, 2026

Session: GPT-6.1 Sol · 20c5. The official picker returned **CEO REVIEW (D-085)**, not an implementation row, on main `50fcab51941ff34ab5060b37677e86e313e4007e`. The checkout was refreshed to current main `5c3d33064e2b94f0baf28eaadbfa95019966035c` before this review. No product task or holder was overridden.

## Scope and continuity

Read `docs/BRIEF.md`, `AGENTS.md`, `docs/DECISIONS.md` through D-421, `docs/BUILD_CONTINUITY.md`, `COLLABORATION.md`, `docs/PRD.md`, build-plan §§3b/6, `docs/BUGFREE_GATE.md`, `docs/DELEGATION.md`, `docs/plans/README.md`, `docs/plans/assignments.json`, the prior D-206 cursor and relevant task packets.

Prior outcomes: #1773 restored `PICKER-claim-cost` on its fresh carrier; #1775 merged the launch-gate correction and D-106 review; #1781 merged the accepted decision review through D-171 and D-421, making D-172 the next cursor. Open #1786 also contains a D-135–D-163 review on a conflicting older base. I did not copy or edit its branch; the current ledger uses the accepted #1781 cursor. I informed #1786's coordination record.

## Current release and delivery evidence

- Official scorecard run after pool-release PR #1780 merged, on main `7cf6ff510`: **92 merged PRs** (25 product, 2 tests, 16 scripts, 49 docs) in a 100-PR sample covering only five days; 0 unmatched product merges and 0 reverts. It counted 373 reports (24 green, 9 red, 31 blocked, 227 review, 82 landed). Its 21 historical Tier 1 merges without an independent pass are not a violation under D-370. These are delivery metrics, not referral conversion or supply outcomes.
- That scorecard read API `c43d5669` and web `1fb31406`; those older surface SHAs are not by themselves drift because deploys are path-filtered. Private funnel, supply and money-check data remain unverified.
- On current main, `POOL_NUDGES_ENABLED` is true (PR #1780); `REQUEST_INBOX_LINK_ENABLED` remains false. The newest `Live QA (signed in)` run readable during this review was [46426355325](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46426355325) on `c43d5669`, before #1780. No post-#1780 signed-in run or 24-hour Sentry watch was read. The owner-approved release does not substitute for those post-release observations.
- Issues [#1730](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1730), [#1756](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1756) and [#1759](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1759) were OPEN on the last successful read. These are reports, not reproductions or fixes by this session; `PICKER-bug-issues` owns issue routing.
- GitHub REST reads then returned HTTP 403 `API rate limit exceeded`; current-head CI/PR status and later post-release QA are therefore unverified. Last confirmed main CI is [46435741006](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46435741006) on `92df7834e`, not current-main verification.

## Current top-five rows

The accepted current-board review (#1781) lists `PICKER-claim-cost` (8/10: equivalent-snapshot phase and latency proof without stale authority), `DEVICE-SIGNIN-seeker-release` (8/10: owner-present phone/laptop ceremony and migration proof), `DEVICE-SIGNIN-referrer-passkeys` (8/10: work-account, 30-day and suspension negatives), `PICKER-bug-issues` (9/10: real issue-to-claim and matching post-fix QA), and `D-180-referral-words` (8/10: preserve legal/money meaning and dependencies). Existing owners and packets retain all closing work.

## Decision review

The ledger appends ratings for the next 20 active entries after D-172, through D-195. D-184, D-185 and D-190 are treated as superseded history; absent D-192 is not invented. D-421 was already rated in #1781 and is not duplicated. All below-10 gaps point to existing acceptance or existing owner-controlled decisions. No new decision, owner question, task, reorder, price, legal wording, sign-in method, setting or activation is proposed.

Verification boundary: docs-only; no browser interaction, application regression run, deployment or live acceptance. `POOL_NUDGES_ENABLED`/`REQUEST_INBOX_LINK_ENABLED` are read from current main source. `node scripts/decision-id-check.mjs` passed; `pnpm vitest run scripts/briefContract.test.ts` passed all 56 tests. The corrected inline check passed: prior accepted history byte-identical, one new session, 20 ordered active ratings, D-196 cursor, existing linked targets, no trailing whitespace, all 490 current assignments valid through D-421. Its initial invocation used the wrong `validateAssignments` argument shape and failed before validation; no source changed. No inference of green main CI or completed release acceptance.
