# PROCESS-squash-only-instructions: align the landing instructions with the squash-only rule the deploy resolver enforces

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-25000000000.md) · `agent/queue/process-squash-only-instructions` · no dependencies.

**Human:** every session reads `AGENTS.md`, `docs/BRIEF.md` and `docs/DELEGATION.md` before it lands a pull request. Two of those files still tell it to use a merge commit and never squash, while the picker's auto-merge and `docs/DEPLOY.md` squash — and the deploy resolver steps over a merge commit, so a change landed that way never ships.

## Evidence (31 Dec 2026; origin/main `de5b957a8e780e4c6b82a9af500854f21af18066`)

- **The landing code enforces squash-only.** PR #7414 (`DEPLOY-squash-only: every landing path squashes, because a merge commit never ships`, merged 2026-12-31T05:26:58Z as `b80dc4a377`) changed all four merge literals to squash: `.github/workflows/dependabot-auto-merge.yml` `gh pr merge --squash`, `scripts/autoLand.mjs` `merge_method: "squash"`, `scripts/next-task.mjs` the auto-merge mutation (`mergeMethod: SQUASH`) and merge-now call (`merge_method: "squash"`), and added `scripts/squashOnlyMergePaths.test.ts` so a merge-method literal fails the suite if it returns. `scripts/autoLand.mjs:7,195` states auto-merge always squashes.
- **`docs/DEPLOY.md:23-25` already states the rule:** "**Merge with a squash of a branch rebased onto the current tip, always.** The deploy resolver accepts a commit only when a pull-request run tested that exact tree ... A merge commit's tree is never the tree any pull-request run tested ... so the walk steps over it"; "**Rebase immediately before merging, and merge inside the window you tested.**"
- **The live instruction files still teach a merge commit:**
  - `AGENTS.md:305` — "Merge with GitHub auto-merge (merge commit) on your own ready pull request, with no landing slot."
  - `AGENTS.md:511-512` — "Use GitHub auto-merge with a merge commit; never push directly to `main`, squash, rebase-merge or use an admin bypass."
  - `docs/BRIEF.md:56` — "protected PR auto-merge (merge commit) needs exact required CI + green main CI."
  - `docs/DELEGATION.md:68` — "mark it ready and turn on auto-merge (merge commit)"; `:73` — "land it with GitHub's merge-commit button (`gh pr merge <number> --merge`; never `--admin`, `--squash` or `--rebase`, D-134 (6), D-200)."
- **Live contradiction.** This session's verification PR #7422 was merged with `gh pr merge --merge` at 05:25:36Z, 82 seconds before PR #7414 landed, because `AGENTS.md` told it to; a merge commit is what the deploy resolver now steps over. D-068 makes a stale instruction a defect.
- **Not covered** (31 Dec 2026, origin/main `de5b957a8e`; `docs/plans/rows/`, `docs/decisions/` and all open pull requests' files checked): no row, decision or open PR names this drift, and no open PR edits `AGENTS.md`, `docs/BRIEF.md` or `docs/DELEGATION.md`.

## What to change (`owns`)

`AGENTS.md`, `docs/BRIEF.md`, `docs/DELEGATION.md`, this packet and its row file.

- **`AGENTS.md:305`** (rule 5, protected landing): "Merge with GitHub auto-merge (squash) on your own ready pull request, with no landing slot" — naming PR #7414 (`b80dc4a377`) and `docs/DEPLOY.md`.
- **`AGENTS.md:511-512`**: "Use GitHub auto-merge (squash), which is what the picker arms and what `docs/DEPLOY.md` requires — the deploy resolver accepts only a commit whose tree a pull-request run tested and steps over a merge commit; never push directly to `main`, merge-commit, rebase-merge or use an admin bypass."
- **`docs/BRIEF.md:56`**: "(merge commit)" → "(squash)".
- **`docs/DELEGATION.md:68`**: "turn on auto-merge (merge commit)" → "(squash)"; **`:73`**: "land it with GitHub's squash button (`gh pr merge <number> --squash`; never `--admin` or `--rebase`, PR #7414, D-200)" — delete "never `--squash`" and note that D-134 (6)'s merge-commit clause is superseded for the landing rule while its history entry stays in `docs/DECISIONS.md`.
- Keep the rest of each file unchanged.

**Not in scope:** `docs/DEPLOY.md` (already states the squash rule), code, workflows, tests, historical packets and captures (`docs/plans/PICKER-PARALLEL.md`, old goal-UI proofs etc.), the `docs/DECISIONS.md` history, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Acceptance

- The three instruction files state the squash-only landing rule with `docs/DEPLOY.md` and PR #7414 as the source; no live instruction file tells a session to use `--merge` or "never `--squash` for landing".
- `git grep -n "merge commit"` on `AGENTS.md`, `docs/BRIEF.md` and `docs/DELEGATION.md` finds no landing instruction contradicting the squash rule (historical mentions of merge commits in other contexts stay).
- Docs-only focused checks and required CI green on the exact head (D-082); the picker's `squashOnlyMergePaths.test.ts` stays green (no code touched).

## 10/10 precheck (D-437)

- **Any session:** the first three files a session reads tell it to squash, matching the picker's own auto-merge and `docs/DEPLOY.md`.
- **Truth:** every edit matches the merged code (`b80dc4a377`) and the deploy doc; no rule is weakened.
- **No new risk:** docs-only; no runtime, schema, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- PR #7414 (`b80dc4a377`, 31 Dec 2026): `.github/workflows/dependabot-auto-merge.yml`, `scripts/autoLand.mjs`, `scripts/next-task.mjs`, `scripts/squashOnlyMergePaths.test.ts`.
- `docs/DEPLOY.md:21-27`; `AGENTS.md:305,511-512`; `docs/BRIEF.md:56`; `docs/DELEGATION.md:64-78`.
- Decisions: D-25000000000, D-068, D-134 (6), D-082, D-370, D-373, D-497, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- PROCESS-squash-only-instructions: todo — registered by CEO review (D-085, D-515 stand-in — the board's red, blocked and re-sync rows), 31 Dec 2026, origin/main `de5b957a8e780e4c6b82a9af500854f21af18066`.
