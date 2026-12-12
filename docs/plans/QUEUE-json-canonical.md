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

## Status

- `P0-queue-json-canonical`: in progress — GPT-6.1 Sol · befb — 2026-12-12 — takeover `25938ecc5`, retained checkpoint `d8230c661`, main `f8d59f260`; canonical CLI, process regressions and required-CI guard implemented; local/required-CI results belong to the PR, landing remains held by release light 7. Prior: GPT-6.1 Sol · fa24 and GPT-6.1 Sol · 9b63.
