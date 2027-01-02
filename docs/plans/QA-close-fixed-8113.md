# QA-close-fixed-8113: verify the merged picker landing-text fix (PR #8125) on main and close issue #8113

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4004.md) · row `docs/plans/rows/202701020730-QA-close-fixed-8113.json` · branch `agent/queue/qa-close-fixed-8113`.

Refs issue: #8113

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-8113` / Tier 2 |
| Lane / branch | `qa-close-fixed-8113` / `agent/queue/qa-close-fixed-8113` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8113 (`bug,automated`, opened 2027-01-02T02:32:40Z, no `live-qa-key`: Picker landing text says merge commit and never squash, contradicting DEPLOY-squash-only) |
| Out of scope | every other open bug/incident issue (#8208, #8179, #8058, #8057, #8056, #7876, #7875, #7847, #5774, #2935, #2914), open PR #7470 (`AGENTS.md`/`docs/BRIEF.md`/`docs/DELEGATION.md` wording), any picker claim/land logic or script change, any code, test, workflow, schema, switch, environment key, price, money, login, identity, privacy, legal text or ranking change |
| Checked | origin/main `33bb5a9541fd6056ae69542f2ac6dbb5e6273254` (2 Jan 2027); issue #8113; merged PR #8125 (`1be44d66d8e6c04bf33ea560c0168d799fc99e9e`, 2027-01-02T04:06:17Z); `scripts/nextTaskText.mjs`; `scripts/nextTask.test.ts`; rows and open PRs |

## Why

Issue #8113 records that the picker's landing instructions told every session to land with GitHub's merge-commit button and never squash (`scripts/nextTaskText.mjs:34,121`, pinned by `scripts/nextTask.test.ts:706,926-931`), contradicting DEPLOY-squash-only (`b80dc4a377`, 31 Dec 2026; `docs/DEPLOY.md` "What a merge publishes": squash, always).

Merged PR #8125 ("Picker landing text squashes, matching DEPLOY-squash-only", merge `1be44d66d8e6c04bf33ea560c0168d799fc99e9e`, 2027-01-02T04:06:17Z) changes all four picker landing texts in `scripts/nextTaskText.mjs` to squash — shared land text (`:34`: `gh pr merge <number> --squash`; never `--admin`, `--merge` or `--rebase`, DEPLOY-squash-only), bug-row land text (`:121`), packet land text (`:210`) and fix-main text (`:250`) — with no `merge-commit` wording left, and pins them in `scripts/nextTask.test.ts` (`:706` and the `:919-950` "every landing text says squash" test). On origin/main `33bb5a9541`: `pnpm vitest run scripts/nextTask.test.ts scripts/squashOnlyMergePaths.test.ts` — 2 files, 239 passed, 1 skipped; `git merge-base --is-ancestor 1be44d66d8 origin/main` exits 0.

The PR carried `Refs #8113` only and says "The issue stays open until a later matching QA run proves the merged fix". No automated QA reads picker CLI text, the issue has no `live-qa-key` so `scripts/qa-file-bugs.mjs` (D-409) never auto-closes it, and row `PICKER-landing-squash-text` closed as already fixed without closing the issue.

**Not covered elsewhere** (2 Jan 2027, origin/main `33bb5a9541`; rows, decisions and open PRs checked): no row, packet, decision, branch or open pull request tracks verifying the fix or closing #8113. `QA-close-fixed-8056` and `QA-close-fixed-8058` name #8113 only in their out-of-scope lists; open PR #7470 covers other docs (`AGENTS.md`, `docs/BRIEF.md`, `docs/DELEGATION.md`), not `nextTaskText.mjs` or this issue's closure.

## What to do (`owns`)

`docs/qa/qa-close-fixed-8113.md`, `docs/plans/QA-close-fixed-8113.md` and `docs/plans/rows/202701020730-QA-close-fixed-8113.json`.

1. **Verify the fix on main.** Confirm `git merge-base --is-ancestor 1be44d66d8e6c04bf33ea560c0168d799fc99e9e origin/main`; confirm `scripts/nextTaskText.mjs` prints `gh pr merge <number> --squash` with no `--merge`/`--rebase` land instruction and no `merge-commit` wording in its landing texts (`:34`, `:121`, `:210`, `:250`), and that `scripts/nextTask.test.ts` pins the squash wording (`:706`, `:919-950`); run `pnpm vitest run scripts/nextTask.test.ts scripts/squashOnlyMergePaths.test.ts` and record the test count (239 passed, 1 skipped on `33bb5a9541`).
2. **Record the proof.** Write `docs/qa/qa-close-fixed-8113.md` with the issue, main sha, fixing merge `1be44d66d8e6c04bf33ea560c0168d799fc99e9e`, the four landing-text locations and their squash wording, the focused test count and the date. Picker CLI text is not a UI or device surface, so no real-device run applies; say that instead of claiming one.
3. **Close or leave open.** When the text and pins verify on main, close #8113 with one evidence comment naming PR #8125 `1be44d66d8`, the main sha, the four text locations and the test count. If any landing text still says merge commit or a pin fails, leave #8113 open naming the failing check and evidence.
4. **Do not touch** any other issue (#8208, #8179, #8058, #8057, #8056, #7876, #7875, #7847, #5774, #2935, #2914), open PR #7470, any picker claim/land logic or script, any code or test. This row is docs/QA only: no runtime change.
5. **Status and row** — update this packet's Status and the row state only.

**Not in scope:** any code or test change to the fix, `scripts/nextTaskText.mjs`, `scripts/nextTask.test.ts`, `scripts/next-task.mjs`, `AGENTS.md`, `docs/BRIEF.md`, `docs/DELEGATION.md`, prices, money, login, identity, privacy, legal text or ranking.

## 10/10 precheck (D-437)

- **Truth (D-153):** the close rests on the merged fix being an ancestor of main, the squash wording present in all four picker landing texts and the focused tests green; a failing check leaves the issue open with the exact gap.
- **Right proof:** the fix is picker CLI text, not a user surface; focused unit tests pin it and no real-device pass is claimed or applicable.
- **Privacy and security:** no personal data, account id, token or credential in the verification record or issue comment.
- **No runtime change:** docs/QA only; the fix's code and tests are untouched.

## Acceptance

- `docs/qa/qa-close-fixed-8113.md` records the merge, the main sha, the four landing-text locations, the squash wording and the focused test count; #8113 is closed with one evidence comment or left open naming the failing check.
- Required CI green on the exact head; docs-only change (verification record, packet Status, row), no code or runtime change.

## Sources

- Issue #8113 (open, `bug,automated`, opened 2027-01-02T02:32:40Z); PR #8125 (merge `1be44d66d8e6c04bf33ea560c0168d799fc99e9e`, 2027-01-02T04:06:17Z); row `PICKER-landing-squash-text` (closed as already fixed); rows `QA-close-fixed-8056` and `QA-close-fixed-8058` (same closure shape for other issues).
- Code on origin/main `33bb5a9541`: `scripts/nextTaskText.mjs:34,121,210,250`; `scripts/nextTask.test.ts:706,919-950`; `scripts/squashOnlyMergePaths.test.ts`; `docs/DEPLOY.md` "What a merge publishes".
- Decisions: D-409, D-437, D-153, D-434, D-200, D-085, D-515, D-4004.

## Status

- QA-close-fixed-8113: todo — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `33bb5a9541`, 2 Jan 2027; packet and row only, no runtime change.
- QA-close-fixed-8113: todo — verification re-sync (D-986) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 349c — 2027-01-02 — checked PR #8217 (merge `e545a0b5068e045eae69b97b69e7df663db5a5ec`): it registered only this packet, row and decision D-4004; `docs/qa/qa-close-fixed-8113.md` is absent on main `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`, the row is still `todo`, and #8113 was closed by that registration merge at 08:06:28Z with no evidence comment. Fix conditions on main `5b2cb6eabf` pass: `1be44d66d8e6c04bf33ea560c0168d799fc99e9e` is an ancestor; `scripts/nextTaskText.mjs:34,121,210,250` say `gh pr merge <number> --squash` with no `--merge`/`--rebase` land instruction and no `merge-commit` wording (line 100 is the QA round-fix text; line 210 says "never a merge commit"); `scripts/nextTask.test.ts:706,919-950` pin squash and `vitest run scripts/nextTask.test.ts scripts/squashOnlyMergePaths.test.ts` gives 2 files, 239 passed, 1 skipped. Remaining legs: write `docs/qa/qa-close-fixed-8113.md` with the evidence and add the one evidence comment on #8113; row stays `todo` on fresh carrier `agent/queue/qa-close-fixed-8113-20270102`.
- QA-close-fixed-8113: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 28a5 — 2027-01-02 — branch agent/queue/qa-close-fixed-8113-20270102
- QA-close-fixed-8113: done — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 28a5 — 2027-01-02 — `docs/qa/qa-close-fixed-8113.md` records PR #8125 (merge `1be44d66d8e6c04bf33ea560c0168d799fc99e9e`) as an ancestor of origin/main `02fa90fee4`, the four picker landing texts (`scripts/nextTaskText.mjs:34,121,210,250`) saying `gh pr merge <number> --squash` with no `--merge`/`--rebase` land instruction, the pins at `scripts/nextTask.test.ts:706-707,919-949` and focused tests 2 files, 239 passed, 1 skipped; evidence comment added on #8113 (already closed 08:06:28Z by registration merge PR #8217; not reopened); no device run applies (picker CLI text).
