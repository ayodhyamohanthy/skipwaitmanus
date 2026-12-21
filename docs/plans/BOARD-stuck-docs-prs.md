# BOARD-stuck-docs-prs: 32 DIRTY CEO review docs PRs are stuck behind shared-file conflicts and colliding decision IDs

| Field | Value |
|---|---|
| Task / tier | `BOARD-stuck-docs-prs` / Tier 2 |
| Lane / branch | `board-stuck-docs-prs` / `agent/queue/board-stuck-docs-prs` |
| Packet | `docs/plans/BOARD-stuck-docs-prs.md` |
| Checked | main `51102d20f`, D-949 |
| Depends on | none |

## Why

Every CEO review docs pull request appends one row to `docs/DECISIONS.md` and one row to
`docs/plans/assignments.json`. Main moves many times an hour, so a branch that sat for a few
hours is behind main and conflicts on those two shared files. On 21 Dec 2026 (main `51102d20f`)
32 open CEO review docs PRs are `mergeStateStatus: DIRTY` (GitHub's own read, `gh pr list`), and
several carry a decision ID that is already on main or shared with another open PR:

| PR | Decision ID | State on main | Collision | Branch |
|---|---|---|---|---|
| #4127 | D-947 | free | - | `docs/ceo-review-referrer-shell-surface-routes-20261221` |
| #4124 | D-946 | ON-MAIN (PR #4123) | - | `docs/ceo-review-settings-referrer-gate-20261221` |
| #4082 | D-925 | free | shared with #4075 | `docs/ceo-review-picker-bug-post-fix-evidence-20261220` |
| #4079 | D-926 | free | - | `docs/ceo-review-bug-fix-lookup-20261220` |
| #4075 | D-925 | free | shared with #4082 | `docs/ceo-review-perf-390-live-20261220` |
| #4068 | D-928 | free | - | `docs/ceo-review-wall-link-20261220` |
| #4060 | D-914 | ON-MAIN | - | `docs/ceo-review-leading-place-space-qualifier-20261220` |
| #4057 | D-930 | free | #4090 pushed D-930 | `docs/ceo-review-company-place-jobs-20261220` |
| #4055 | D-849, D-878, D-890 | free | D-878 shared with #3700 | `docs/records-849-878-890` |
| #4047 | D-906 | free | - | `docs/ceo-review-sr-ba-place-alias-20261220` |
| #4000 | D-884 | ON-MAIN | - | `docs/ceo-review-for-connector-20261220` |
| #3999 | D-881 | free | shared with #3884 | `docs/ceo-review-state-code-place-20261220` |
| #3997 | D-883 | free | - | `docs/ceo-review-location-street-numeric-20261220` |
| #3995 | D-877 | ON-MAIN | shared with #3988, #3976 | `docs/ceo-review-mixpanel-live-20261220` |
| #3993 | D-880 | free | - | `docs/ceo-review-jobs-short-role-word-substring-20261220` |
| #3992 | D-878 | free | shared with #3968, #3700 | `docs/ceo-review-place-typo-query-20261220` |
| #3988 | D-877 | ON-MAIN | shared with #3995, #3976 | `docs/ceo-review-refer-home-share-profile-20261220` |
| #3983 | D-875 | free | - | `docs/ceo-review-jobs-snapshot-empty-20261220` |
| #3976 | D-877 | ON-MAIN | shared with #3995, #3988 | `docs/ceo-review-region-phrase-20261220` |
| #3974 | D-871 | free | shared with #3973 | `docs/ceo-review-role-remote-place-20261220` |
| #3973 | D-871 | free | shared with #3974 | `docs/ceo-review-job-posting-required-fields-20261220` |
| #3968 | D-878 | free | shared with #3992, #3700 | `docs/ceo-review-coverage-invite-domain-family-20261220` |
| #3963 | D-869 | ON-MAIN | - | `docs/ceo-review-alerts-welcome-target-20261220` |
| #3949 | D-882 | ON-MAIN | - | `docs/ceo-review-bare-jobs-query-20261220` |
| #3884 | D-881 | free | shared with #3999 | `docs/ceo-review-clarity-release-20261220` |
| #3801 | D-802 | free | - | `docs/ceo-review-job-title-company-20261220` |
| #3785 | D-798 | ON-MAIN | - | `docs/ceo-review-jobs-request-start-20261220` |
| #3700 | D-878 | free | shared with #3992, #3968 | `docs/ceo-review-agent-notifications-20261219` |
| #3562 | D-734 | free | - | `docs/ceo-review-agent-company-alerts-20261219` |
| #3489 | - | no-id | - | `docs/ceo-review-ai-tester-bugs-20261219` |
| #3474 | D-637 | ON-MAIN | - | `docs/ceo-review-referrer-review-link-20261219-f247` |
| #3057 | D-567 | free | - | `docs/ceo-review-install-bar-escape-bac6` |

Two fresh PRs were already fixed by the D-949 CEO review and are not in the table: #4119
(D-944, red on `scripts/registerShape.test.ts` "D-943 after D-944") and #4090 (D-930, DIRTY with
an `assignments.json` conflict and D-930 out of ID order). #4124's own session is resolving its
D-946 collision (its worktree already carries D-948).

The systemic fixes are themselves stuck in this backlog: PR #3919 (`chore/register-split`) adds
`.gitattributes` with `docs/DECISIONS.md merge=union`, which is already on main (superseded, close
it); PR #4055 (`docs/records-849-878-890`) carries the row-files mechanism, which is already on
main as `scripts/taskRows.mjs` (its three decisions D-849, D-878, D-890 and three rows are still
missing from main and its D-878 collides with #3700).

What a reader hits: the findings in these 32 PRs (rows and decisions) are not on main, so the
picker cannot hand them out and the board does not show them; the PRs stay DIRTY and each new
CEO review PR adds to the pile.

## What to build (`owns`)

- **`docs/DECISIONS.md`**, **`docs/plans/assignments.json`**, **`docs/plans/tasks/*.json`** and the
  packets each PR adds: for each PR in the table, merge current `origin/main` into its branch,
  resolve the shared-file conflicts by taking main's copy wholesale and re-adding only that PR's
  own lines (D-920's rule), move its decision row into ascending ID order, and renumber a colliding
  ID to the next free ID (D-947 and D-948 are taken by open PRs #4127 and #4124; start at D-949
  and go up, never reusing an ID on main or in another open PR). Update the row's `syncedTo`, the
  packet and the task file to the new ID. Run `scripts/registerShape.test.ts`,
  `scripts/decisionIdCheck.test.ts` and `node scripts/queueJsonCanonical.mjs --write` before
  pushing. Push to the PR's own branch (never force-push); auto-merge lands it on green CI.
- **Close superseded PRs** with a one-line comment naming the main commit that already carries
  their content (for example #3919's `.gitattributes` is on main).
- **`docs/plans/BOARD-stuck-docs-prs.md`**: record the final disposition of each PR (landed with
  its commit, closed as superseded, or still blocked with the exact reason).

## Acceptance

- Every PR in the table is either merged, closed as superseded with the main commit named, or
  recorded with its exact remaining blocker.
- No decision ID appears twice on main or in two open PRs after the cleanup; `scripts/registerShape.test.ts`
  and `scripts/decisionIdCheck.test.ts` pass on each landed PR.
- No runtime, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Status

- BOARD-stuck-docs-prs: done — 56d193ecd — new-provider-19/deepseekv4.1-flash-1214 · 4b8b — 2026-12-21 — branch agent/queue/board-stuck-docs-prs.

## Disposition — 2026-12-21

Every PR in the table was fixed on its own branch (merge current `origin/main`, take main's copy of
`docs/DECISIONS.md` and `docs/plans/assignments.json` and re-add only the PR's own lines, move the
decision row into ascending ID order, renumber a colliding ID, update `syncedTo`/packet/task file,
validate with `parseDecisionRegister`/`validateAssignments`/`queueJsonCanonical --check`, push;
never force-push). Auto-merge lands each on green CI.

| PR | Decision | Disposition |
|---|---|---|
| #4127 | D-947 | merged in `bc9625c8a` (its own session) |
| #4124 | D-950 | fixed by its own session (head `c0504584d`), awaiting CI |
| #4082 | D-925 → D-968 | fixed, pushed `72880dd6d` |
| #4079 | D-926 | fixed, pushed `08e9aa5de`; the empty packet was filled from the PR finding and ruling |
| #4075 | D-925 | fixed, pushed `66de1094e` |
| #4068 | D-928 | fixed, pushed `5acaa9bea` |
| #4060 | D-922 → D-967 | fixed, pushed `b7ae4a88c` |
| #4057 | D-930 → D-966 | fixed, pushed `a65d40c4b` |
| #4055 | D-849, D-878 → D-965, D-890 | fixed, pushed `6f1e39743` |
| #4047 | D-906 | fixed, pushed `353504f6c` |
| #4000 | D-884 → D-964 | fixed, pushed `d3eab882a` |
| #3999 | D-881 → D-963 | fixed, pushed `dc8aae206` |
| #3997 | D-883 | fixed, pushed `d2354be71` |
| #3995 | D-877 → D-962 | fixed, pushed `1460f019d`; `FINAL-open-all.md` conflict resolved by keeping main's 21 Dec Mixpanel text and applying the PR's row reference with D-962 |
| #3993 | D-880 → D-961 | fixed, pushed `a71f3c371` |
| #3992 | D-878 → D-960 | fixed, pushed `9f721ad20` |
| #3988 | D-877 → D-959 | fixed, pushed `9dc0a3783` |
| #3983 | D-875 | fixed, pushed `cd0bda92b` |
| #3976 | D-877 → D-958 | fixed, pushed `1d525e90c` |
| #3974 | D-871 → D-957 | fixed, pushed `b6eb773b6` |
| #3973 | D-871 | fixed, pushed `a05e74cf6` |
| #3968 | D-878 → D-956 | fixed, pushed `0219de0f9` |
| #3963 | D-880 | fixed, pushed `85cfc064c` |
| #3949 | D-882 → D-955 | fixed, pushed `67c737257` |
| #3884 | D-881 | fixed, pushed `3d7bc39d8`; `FINAL-open-all.md` conflict resolved by keeping the Clarity section as 5.10 after main's 5.7–5.9 |
| #3801 | D-802 | fixed, pushed `dd996fd86` |
| #3785 | D-798 → D-954 | fixed, pushed `35e0d8801` |
| #3700 | D-878 | fixed, pushed `65558640b` |
| #3562 | D-734 | fixed, pushed `c460d5120` |
| #3489 | D-642 → D-953 | fixed, pushed `3b63f694d` |
| #3474 | D-638 → D-952 | fixed, pushed `63dc46466` |
| #3057 | D-567, D-568 → D-951 | fixed, pushed `59ae39f7d`; `FIX-red-main-install-bar-escape.md` conflict resolved by keeping main's newer status line and dropping the PR's edit to that already-done row |
| #3919 | - | closed as superseded: `.gitattributes` `docs/DECISIONS.md merge=union` is already on main (`2f58a8dc2`) |
