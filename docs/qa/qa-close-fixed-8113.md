# QA-close-fixed-8113: verification record for issue #8113

Verification record for row `QA-close-fixed-8113` (Tier 2 · ROADMAP · decision `D-4004` · 2 Jan 2027), following [the packet](../plans/QA-close-fixed-8113.md). Verified by session `new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 28a5` on branch `agent/queue/qa-close-fixed-8113-20270102`, on a branch merged with origin/main `02fa90fee4` at 09:21 UTC.

## The fix on main

- Issue #8113: Picker landing text says merge commit and never squash, contradicting DEPLOY-squash-only (`bug,automated`, opened 2027-01-02T02:32:40Z).
- Merged PR #8125 ("Picker landing text squashes, matching DEPLOY-squash-only"), merge commit `1be44d66d8e6c04bf33ea560c0168d799fc99e9e` (2027-01-02T04:06:17Z): `git merge-base --is-ancestor 1be44d66d8e6c04bf33ea560c0168d799fc99e9e origin/main` exits 0 on origin/main `02fa90fee4` and was true on the earlier check base `5453bf38fa` / `e6f209921d`.
- **The four picker landing texts on main say squash:**
  - `scripts/nextTaskText.mjs:34` (shared `land` text): `gh pr merge <number> --squash`; never `--admin`, `--merge` or `--rebase`, DEPLOY-squash-only.
  - `scripts/nextTaskText.mjs:121` (bug-row land text): squash-merge with GitHub's squash-merge button (`gh pr merge <number> --squash`); the issue remains open.
  - `scripts/nextTaskText.mjs:210` (packet land text): squash-merge pinned to that head (`gh pr merge <number> --squash`; never a merge commit or a rebase-merge).
  - `scripts/nextTaskText.mjs:250` (fix-main text): land with GitHub's squash-merge button (`gh pr merge <number> --squash`; never `--admin`, `--merge` or `--rebase`).
- **No retired wording remains in the landing texts.** A grep for `merge.commit`, `--merge`, `--rebase` and `--squash` in `scripts/nextTaskText.mjs` shows only `:100` ("an earlier fix landed, but matching live QA still failed on a release containing its merge commit" — the QA round-fix sentence) and `:210` ("never a merge commit"); no landing text says `--merge` or `never --squash`.
- **Tests pin it.** `scripts/nextTask.test.ts:706-707` asserts the shared land text contains `gh pr merge <number> --squash` and does not contain `merge-commit`; `scripts/nextTask.test.ts:919-949` ("every landing text says squash, never the retired merge-commit instruction (BUG-8113, DEPLOY-squash-only)") checks every landing text for `gh pr merge <number> --squash`, no `merge-commit`, no "Create a merge commit" and no ``never `--squash` ``.
- **Focused run:** `pnpm vitest run scripts/nextTask.test.ts scripts/squashOnlyMergePaths.test.ts` → 2 files passed, 239 passed, 1 skipped (240), on the branch merged with origin/main `02fa90fee4` (2 Jan 2027 ~09:21 UTC).

## Issue state

- #8113 (`bug,automated`) was already **CLOSED** at 2027-01-02T08:06:28Z by the registration merge PR #8217 (`e545a0b5068e045eae69b97b69e7df663db5a5ec`) with no evidence comment. This row does not reopen it; it adds the one evidence comment naming PR #8125 `1be44d66d8`, origin/main `02fa90fee4`, the four landing-text locations and the focused test count (comment posted 2027-01-02 on #8113: https://github.com/ayodhyamohanthy/skipwaitmanus/issues/8113#issuecomment-8303677001).

## Device testing

Not applicable: the fix is picker CLI text (`scripts/nextTaskText.mjs`) pinned by focused unit tests, not a UI or device surface; no real-device run is claimed or required (the packet says the same).

## Outcome

- **Verified on main.** The squash landing text and its pins pass on a branch merged with origin/main `02fa90fee4`; #8113 is closed with one evidence comment. No remaining leg.
- Docs-only verification record; no code, test, workflow, schema, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
