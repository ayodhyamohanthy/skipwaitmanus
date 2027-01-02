# PICKER-landing-squash-text: the picker's landing instructions say merge commit and never squash, contradicting DEPLOY-squash-only

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zslrz8b65iui4r4n9rgut1u0jeoe92t30ukgahoyslrkheoln7d0rz7ww3ftpsu08szaic2bcs9rit26esfsp5a4remwhinew319o8hjev2syxerrk1roa9vykvyj7h9k24ecs1oxfyzk5cabo568a101ucrzopqiermt71xqc09rknmw9a03iee6434jn85y0shmonffhatevv8zedyl29mxcn229ozt1y28vlewhotnrulp44tgnu1.md) · row `docs/plans/rows/202701020350-PICKER-landing-squash-text.json` · branch `agent/queue/picker-landing-squash-text`.

## Why

**Human:** Every session that takes a BUILD/LAND pick is told to land with GitHub's merge-commit button and never squash, although DEPLOY-squash-only (`b80dc4a377`, 31 Dec 2026; `docs/DEPLOY.md` "What a merge publishes") requires a squash on every path because a merge commit is never the tree a pull-request run tested and the deploy walk steps over it. Issue #8113 (open, 2 Jan 2027) records the wrong text and that main's recent landings are mixed (merge commits `6c2f9a37e0`, `81cbc7829a`, `f95455fa56`, `431dd49166`, `9b6772e018`; squash commits `adfd713c55`, `a5ae8b0b22`).

## Evidence (2 Jan 2027; origin/main `291263d7ac`; issue #8113 read; code and tests read; open PRs' files checked)

- `scripts/nextTaskText.mjs:34` (LAND, own-PR and fix-main text): "Then land it with GitHub's merge-commit button (`gh pr merge <number> --merge`; never `--admin`, `--squash` or `--rebase`, D-134 (6), D-200)…".
- `scripts/nextTaskText.mjs:121` (bug-row landing text): "…then merge with GitHub's merge-commit button."; `:250` (red-main fix landing text): the same `gh pr merge <number> --merge` / "never `--squash`" wording.
- `scripts/nextTask.test.ts:706`, `:926`, `:930` assert `gh pr merge <number> --merge` (`:927`/`:931` assert "never `--admin`, `--squash` or `--rebase`"), so the wrong wording is pinned by tests.
- Current rule: `docs/DEPLOY.md` "What a merge publishes" (squash, always); `scripts/autoLand.mjs` `merge_method: "squash"`; `scripts/next-task.mjs` `mergeMethod:SQUASH` and `merge_method: "squash"`; `scripts/squashOnlyMergePaths.test.ts` pins those three sources.
- Effect: on 2 Jan 2027 main's landings are mixed — merge commits `6c2f9a37e0` (#8092), `81cbc7829a` (#8087), `f95455fa56` (#8101), `431dd49166` (#8107), `9b6772e018` (#8083), and squash commits `adfd713c55`, `a5ae8b0b22` (#8106); #8083 was landed with a merge commit after a LAND pick printed the `--merge` text.
- Not covered: open PR #7470 (PROCESS-squash-only-instructions, registration only, checks cancelled 31 Dec, not merged) aligns `AGENTS.md`, `docs/BRIEF.md` and `docs/DELEGATION.md` only; REL-light3 fixes light 3's parent count only; no row, packet, decision or open PR names the picker's own landing text.
- Other open bugs checked: #8057 covered by open PR #8078; #8056 covered by open PR #8074; #7996, #7876, #7875, #7847, #5774, #2935, #2914 carry rows; #8029 is an auto-closing live-QA perf issue with no queue row, not registered here.

## What to build (`owns`)

`scripts/nextTaskText.mjs`, `scripts/nextTask.test.ts`, this packet and its row file.

- **`scripts/nextTaskText.mjs`** — change every picker landing instruction that tells a session how to land (the LAND/own-PR/fix-main text at :34, the bug-row landing text at :121 and the red-main fix text at :250) to squash: `gh pr merge <number> --squash` (never `--admin`, `--merge` or `--rebase`), naming DEPLOY-squash-only and `docs/DEPLOY.md`; keep the rest of each instruction (gate, merge-main, CI, live check, report) unchanged.
- **`scripts/nextTask.test.ts`** (red first) — the pins at :706, :926 and :930 assert `gh pr merge <number> --squash` and the squash-only wording (`never \`--admin\`, \`--merge\` or \`--rebase\``); any text with `--merge` or "merge-commit button" fails; the other picker text tests stay green.
- No change to pick order, landing slot, autoLand, the merger workflow, release lights, runtime, schema, migration, switch, env key, dependency, price, money, login rule, identity, privacy or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** every picker landing instruction names the method that actually publishes (squash) and the governing rule.
- **Any session, any platform:** the same printed text reaches every session the picker hands a landing.
- **No surprise:** the pick order, landing slot, auto-merge and every gate are unchanged.
- **No new cost or risk:** three text strings and their pins; no runtime path.

## Acceptance

- Red-first pins fail before and pass after; `scripts/nextTask.test.ts` green; `pnpm check` and required CI on the exact head pass (D-082); the picker's LAND, own-PR, fix-main, bug-row and red-main texts all print `gh pr merge <number> --squash` and none prints `--merge` or "merge-commit button"; no other gate or runtime changes.

## Sources

- Issue: #8113 (open, 2 Jan 2027).
- Code: `scripts/nextTaskText.mjs:34,121,250`; `scripts/nextTask.test.ts:706,926-931`; `scripts/autoLand.mjs` (squash REST route); `scripts/next-task.mjs` (`mergeMethod:SQUASH`, `merge_method: "squash"`); `scripts/squashOnlyMergePaths.test.ts`; `docs/DEPLOY.md` "What a merge publishes".
- Decisions: D-2027010290000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000731561, D-134 (6), D-200, D-370, D-082, D-153, D-437, D-434, D-085, D-515.
- Rows: `REL-light3` (light 3 only); open PR #7470 (AGENTS.md/BRIEF.md/DELEGATION.md only).

## Status

- PICKER-landing-squash-text: registered by CEO review (D-085, D-515 stand-in, open GitHub issues labelled bug or incident that no queue row covers yet) on `docs/ceo-review-8113-landing-squash-20270102`. `todo`, no build yet.
- PICKER-landing-squash-text: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 3998 — 2027-01-02 — branch agent/queue/picker-landing-squash-text
- PICKER-landing-squash-text: closed as already fixed — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 3998 — 2027-01-02 — PR #8125 merged `1be44d66d8` ("Picker landing text squashes, matching DEPLOY-squash-only") before this row's registration PR #8132 merged, and already carries every item in "What to build": `scripts/nextTaskText.mjs` prints `gh pr merge <number> --squash` (never `--admin`, `--merge` or `--rebase`, DEPLOY-squash-only) in the LAND, own-PR and fix-main text (:34), the bug-row landing text (:121) and the red-main fix text (:250), with no `merge-commit` wording left; `scripts/nextTask.test.ts` pins it ("every landing text says squash, never the retired merge-commit instruction (BUG-8113, DEPLOY-squash-only)"). Verified on origin/main merged with this branch: `npx vitest run scripts/nextTask.test.ts` 236 passed, 1 skipped; no source change is needed here. Row `status: done`, `syncedTo` unchanged.
