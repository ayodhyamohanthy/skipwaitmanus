# PROCESS-landing-squash-text: picker landing text and test pins say merge commit and never squash, contradicting DEPLOY-squash-only (issue #8113)

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zslrz8b65iui4r4n9rgut1u0jeoe92t30ukgahoyslrkheoln7d0rz7ww3ftpsu08szaic2bcs9rit26esfsp5a4remwhinew319o8hjev2syxerrk1roa9vykvyj7h9k24ecs1oxfyzk5cabo568a101ucrzopqiermt71xqc09rknmw9a03iee6434jn85y0shmonffhatevv8zedyl29mxcn229ozt1y28vlewhotnrulp44tgnu1.md) · row `docs/plans/rows/202701020345-PROCESS-landing-squash-text.json` · branch `agent/queue/process-landing-squash-text`.

Refs issue: #8113

| Field | Value |
|---|---|
| Task / tier | `PROCESS-landing-squash-text` / Tier 2 |
| Lane / branch | `process-landing-squash-text` / `agent/queue/process-landing-squash-text` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8113 (`bug,automated`, opened 2027-01-02T02:32:40Z: Picker landing text says merge commit and never squash, contradicting DEPLOY-squash-only) |
| Out of scope | PR #7470's docs wording (`PROCESS-squash-only-instructions`: `AGENTS.md`, `docs/BRIEF.md`, `docs/DELEGATION.md`), `REL-light3`, the pick order, the landing slot, every other gate, runtime/product code, prices, money, login, identity, privacy, legal text or ranking |
| Checked | origin/main `61c62b9cc1be957ba190a6282581c6c421e9e6f0` (2 Jan 2027 03:43 UTC); issue #8113; `scripts/nextTaskText.mjs`; `scripts/nextTask.test.ts`; `docs/DEPLOY.md`; open PR #7470 files; recent main landings |

## Why

Issue #8113 records that the picker's landing instructions tell every session to land with a merge commit and never squash, while `docs/DEPLOY.md` "What a merge publishes" (`DEPLOY-squash-only`, `b80dc4a377`, 31 Dec 2026) requires a squash of a branch rebased onto the current tip, always. The deploy resolver accepts a commit only when a pull-request run tested that exact tree; a merge commit's tree is never the tree any pull-request run tested, so the change sits in main green and merged but does not reach production until a later commit happens to qualify.

- `scripts/nextTaskText.mjs:34` (land, own-PR and fix-main text): "Then land it with GitHub's merge-commit button (`gh pr merge <number> --merge`; never `--admin`, `--squash` or `--rebase`, D-134 (6), D-200)".
- `scripts/nextTaskText.mjs:121` (bug-row landing text): "…then merge with GitHub's merge-commit button."
- `scripts/nextTaskText.mjs:210` (landing slot text): "merge with GitHub's \"Create a merge commit\" button pinned to that head (never squash or rebase-merge, D-134 (6))".
- `scripts/nextTaskText.mjs:250` (fix-main text): "land it with GitHub's merge-commit button (`gh pr merge <number> --merge`; never `--admin`, `--squash` or `--rebase`, D-134 (6), D-200)".
- `scripts/nextTask.test.ts:706`, `:926-927` and `:930-931` pin `gh pr merge <number> --merge` and `never --admin, --squash or --rebase`, so the tests enforce the wrong text.

The effect is measured on main on 2 Jan 2027: merge-commit landings `6c2f9a37e0` (#8092), `81cbc7829a` (#8087), `f95455fa56` (#8101), `431dd49166` (#8107), `9b6772e018` (#8083), and squash landings `adfd713c55` and `a5ae8b0b22` (#8106). `docs/DEPLOY.md` already states the squash rule and `scripts/autoLand.mjs` uses `merge_method: "squash"`; only the picker text and its pins still say merge commit.

**Not covered elsewhere** (2 Jan 2027, origin/main `61c62b9cc1`; rows, decisions and every open PR's files checked): open PR #7470 (`PROCESS-squash-only-instructions`, registration only) aligns `AGENTS.md`, `docs/BRIEF.md` and `docs/DELEGATION.md` and does not change `scripts/nextTaskText.mjs` or `scripts/nextTask.test.ts`; `REL-light3` fixes release light 3's parent count only; no row, packet, decision or other open PR names the picker landing text or its pins.

## What to fix (`owns`)

`scripts/nextTaskText.mjs`, `scripts/nextTask.test.ts`, this packet and `docs/plans/rows/202701020345-PROCESS-landing-squash-text.json`.

1. **Every picker landing instruction says squash.** Update `scripts/nextTaskText.mjs` at `:34` (land/own-PR/fix-main), `:121` (bug-row landing), `:210` (landing slot) and `:250` (fix-main) to instruct `gh pr merge <number> --squash` and "never `--admin`, `--merge` or `--rebase`", naming `DEPLOY-squash-only` and `docs/DEPLOY.md`. Do not change the pick order, the landing slot, the branch-cleanup command, the report text or any other gate. A merge-commit literal must not remain in any landing instruction.
2. **Red-first test pins.** Update `scripts/nextTask.test.ts:706`, `:926-927` and `:930-931` (and add a pin for `:210` if no existing test covers the landing-slot text) to assert the squash wording and the absence of the old merge-commit wording; the updated pins must fail on the pre-fix `scripts/nextTaskText.mjs` and pass after. Keep the D-074 review, branch-cleanup and reporting assertions unchanged.
3. **Validate.** Run `pnpm vitest run scripts/nextTask.test.ts` (red first, then green), `pnpm check` and required CI on the exact head. No other files.
4. **Record.** Update this packet's Status with the red-first result, the focused test count and the exact head CI result.

**Not in scope:** PR #7470's docs wording, `REL-light3`, the pick order, the landing slot, the repository's merge settings, `scripts/autoLand.mjs`, `docs/DEPLOY.md`, any runtime/product code, prices, money, login, identity, privacy, legal text, dependencies, switches or ranking.

## 10/10 precheck (D-437)

- **Truth (D-153):** every picker landing instruction says exactly what `docs/DEPLOY.md` requires: squash, with the forbidden flags named; no instruction tells a session to do what the resolver refuses to publish.
- **Any pick kind:** land, bug-row landing, landing slot and fix-main all read squash; the red-first pins hold each one.
- **No behaviour change beyond the instruction text and its pins:** pick order, ownership, gates, review and reporting stay identical.
- **Failure stays honest:** if a pin fails on the new text, the change is not complete; no test is weakened or skipped.

## Acceptance

- Red-first `scripts/nextTask.test.ts` pins fail on origin/main's merge-commit wording and pass after; `scripts/nextTaskText.mjs` carries no landing instruction with `--merge`, "merge-commit button" or "never `--squash`".
- `pnpm check` and required CI green on the exact head; no code outside the owned files changes.

## Sources

- Issue #8113 (open, `bug,automated`, opened 2027-01-02T02:32:40Z); open PR #7470 (`PROCESS-squash-only-instructions`); `REL-light3` row.
- Code on origin/main `61c62b9cc1`: `scripts/nextTaskText.mjs:34,121,210,250`; `scripts/nextTask.test.ts:706,926-927,930-931`; `docs/DEPLOY.md:23-25`; `scripts/autoLand.mjs` (`merge_method: "squash"`); `scripts/squashOnlyMergePaths.test.ts`.
- Decisions: D-134 (6) (superseded in this respect by `DEPLOY-squash-only`), D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- PROCESS-landing-squash-text: todo — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `61c62b9cc1`, 2 Jan 2027; packet and row only, no runtime change.
