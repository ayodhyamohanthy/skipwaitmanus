# QUEUE-json-canonical: one format for the task list

**Row:** `P0-queue-json-canonical` (Tier 2). Registered Dec 11, 2026, after whole-file conflicts held the globe homepage.

## 1. Why

`docs/plans/assignments.json` is edited by many sessions with different tools. Some write it with 2-space indentation, some with 1-space. On Dec 10 and 11 `main` switched between the two several times. Each switch rewrites every line of a 42,000-line file, so every open branch that touches the file conflicts on the whole file and cannot land until its holder redoes the merge by hand. That is what held [#2497](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2497) (`LANDING-link-first`, the globe homepage) on Dec 11. It is the likely cause of the conflicts on #2470, #2296, #2408 and #2346.

## 2. Build

1. **Canonical form:** `JSON.stringify(list, null, 2)` plus one trailing newline, non-ASCII characters kept as written (no `\uXXXX` escapes). This is the form `main` holds at registration, so landing the check rewrites nothing.
2. **`scripts/queueJsonCanonical.mjs`:**
   - `--check` exits non-zero when the file is not canonical and prints the one command that fixes it.
   - `--write` rewrites the file canonically.
   - Both parse the file first and stop on invalid JSON with the parse error, never writing.
3. **Wire `--check` into every pull request's required CI** (the queue gate step or the typecheck job), so a non-canonical list fails before it can reach `main`.
4. **Wherever a script in `scripts/` writes the task list, it writes the canonical form** through the same function.
5. **One line in AGENTS.md's agent-work-queue section:** "Edit `docs/plans/assignments.json` only in its canonical form (`node scripts/queueJsonCanonical.mjs --write`)."

## 3. Proof

- **Tests:**
  - a 1-space file fails `--check`;
  - `--write` makes it pass and changes no parsed value;
  - a file with `\u` escapes of non-ASCII characters fails;
  - invalid JSON fails without writing;
  - `main`'s current file passes.
- **The pull request's own CI is green,** and the diff to `docs/plans/assignments.json` is only this row's status.

## 4. Never

- Reformat any file but the task list.
- Re-sort or rewrite its rows.
- Change a row's content to make the check pass.

## 5. Command contract

Run `node scripts/queueJsonCanonical.mjs --check` to validate the task list without
writing. A formatting mismatch exits 1 and prints
`node scripts/queueJsonCanonical.mjs --write`; malformed JSON or an unreadable
file exits 1 with the original error. Invalid arguments exit 2 without writing.
`--write` parses before writing, preserves parsed values and property/row order,
and leaves an already canonical file untouched. No other path is formatted.

The required `typecheck` CI job runs the check unconditionally after diff
classification and before dependency installation, including documentation-only
pull requests and merge groups. Existing production scripts only read the task
list; the CLI is its sole checked-in writer and both modes share
`canonicalQueueJson(source)`. Picker caches, markers and fixture formats are not
task-list writers and remain unchanged.

10/10 target: literal Unicode, two-space indentation and one final newline;
invalid input never overwrites the source; normalization never changes row order
or values; every pull request must pass the check. Focused process proof lives
in `scripts/queueJsonCanonical.test.ts`; exact-head required CI remains separate.

## Continuation receipt (2026-12-12)

Primary session GPT-6.1 Sol · 2e02 read `docs/BRIEF.md`, `docs/PRD.md`, `AGENTS.md`, `docs/BUILD_CONTINUITY.md`, `COLLABORATION.md`, this packet and decisions D-509–D-513, D-370 and D-497 against current main `f8d59f2608`. Previous repo outcome: implementation `2b356c1bb0`, open-until-merged correction `e772c527d6` and [PR #2537](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2537). The canonical guard reduces task-list conflicts that delay referral work; only landing remains, after the release hold clears. Earlier checkpoint `d8230c661` and takeover `25938ecc5` are retained in history (sessions befb, fa24 and 9b63).

The primary verified [CI 48950476320](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48950476320) green on exact head `71b40b896a`: typecheck, all three unit shards and their aggregate, production build and e2e journeys. Locally, canonical CLI tests passed 20/20 and CI-wiring tests passed 39/39; the combined run reached its 240-second bound before classification tests finished. Typecheck and the single build attempt each reached a 360-second bound, so neither is locally verified. No EPERM occurred. Canonical `--check`, official assignment validation (`[]`), design-token audit, migration lint, deploy-trigger coverage and diff checks passed. Scope passed with the supported `GITHUB_HEAD_REF=agent/queue/queue-json-canonical` after confirming that remote task branch equals local HEAD; it reported the existing allowed `DECISION-REVIEW.md` notice. The initial scope invocation without that branch context stopped at the local session-branch queue gate.

At 2026-12-12 08:29:43 UTC, the primary's read-only release check confirmed live web `f8d59f2608ce2e4fc2331007728e6db2a693163a`, lights 1–6 green and light 7 red for open [incident #2509](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2509). Only `P0-2509-readiness` is registered to repair that hold; this task cannot land until its release acceptance closes the incident. Keep PR #2537 draft with auto-merge off and the assignment row `todo` until actual merge. This continuation edits only this packet and supplies no app runtime or deployment proof.

## Status

- `P0-queue-json-canonical`: done — 020a549a2 — DeepSeek V4.1 Flash 1214 · f2bd — 2026-12-22 — verification re-sync (D-986): [PR #2537](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2537) merged as `020a549a2` with [CI 49085421900 green](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49085421900) on the merge; live web `c30ddde9` includes the merge, web and `/api/health` answer 200; `node scripts/queueJsonCanonical.mjs --check` passes on current main; `scripts/queueJsonCanonical.test.ts` 20/20; the required `typecheck` job runs the canonical check unconditionally after classification and before dependency installation for pull requests, main pushes and merge groups. Drift recorded: `scripts/taskRows.mjs` (D-849) and `scripts/rebaseAssignmentRows.mjs` (D-1096) now also write `docs/plans/assignments.json`, both in canonical form, so the CLI is no longer the sole checked-in writer.
