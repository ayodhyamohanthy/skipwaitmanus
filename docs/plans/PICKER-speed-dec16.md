# PICKER-speed-dec16 — recover build speed (D-520)

Owner, Dec 16 2026: "Start what you can do . Fix all issues", after a measured speed audit (D-520 (1)).

## What changes

1. **Docs-only change (this row's first pull request, lands under D-200's docs-only rule):**
   - D-520 in `docs/DECISIONS.md`; this row in `docs/plans/assignments.json`.
   - `P0-email-code-server` parked at `owner` (D-520 (2)): it waits only on the owner's protected
     `TESTMAIL_API_KEY`/`TESTMAIL_NAMESPACE` secrets and an authorized Workers Logs read.
   - `AGENTS.md` slimmed by relocation (D-520 (6)): the living system map moves verbatim to
     `docs/SYSTEM_MAP.md`, the dated program registrations to `docs/PROGRAMS.md`.
   - `docs/DELEGATION.md`: no pull request only to mark a row done (D-520 (4)).
2. **Picker change (second pull request, on this row's branch once the row is on main):**
   - `scripts/salvage-worktree.mjs`: saves another worktree's uncommitted changes to
     `agent/salvage/<slug>-<stamp>` on origin through a temporary index, never touching that folder;
     secrets, keys, images and files over 1 MB stay on disk and are listed (D-520 (3)).
   - `scripts/nextTaskText.mjs`: the worktree instructions tell a session handed a build or takeover to
     salvage and continue in a detached worktree instead of reporting blocked; the landing steps say a
     merged pull request is already done and no follow-up "mark done" pull request is opened.
   - `scripts/nextTaskCore.mjs`, `scripts/autoLand.mjs`, `scripts/next-task.mjs`: while the live
     release is red (D-212 lights 4-7), a pull request whose exact tip changes only documentation
     may be handed out to land and is auto-landed (D-520 (5)). Runtime stays held. The documentation
     rule (`isDocumentPath`) moves from `scripts/queue-gate.mjs` into `scripts/nextTaskCore.mjs` so CI
     and the picker share one definition.
   - Tests: `scripts/salvageWorktree.test.ts`, `scripts/nextTaskSpeed.test.ts`.

## Acceptance

- Focused picker suites (`scripts/nextTask*.test.ts`, `scripts/autoLand.test.ts`) and the new tests pass;
  `pnpm check`; required CI green on the exact head.
- A real-git test proves the salvage script leaves the other worktree's files and index byte-identical,
  pushes the dirty state, and skips `.env` and images.

## Status

- Docs pull request #2647 (D-520, row, P0 parked, `AGENTS.md` slimmed): auto-merge on, waiting on required CI.
- Picker pull request: built and tested locally (salvage 6/6, speed 10/10, all picker suites green; 9 failures
  identical on unmodified main are this cloud container's environment, not this change).
- Open pull request sweep (Dec 16): closed the 8 whose rows are already `done` on main (#558, #1207, #1429, #1658,
  #1659, #1721, #1751, #2419; branches kept). #2254 (PAYFORWARD-contracts-backend) and #2265
  (PREP-contracts-backend) are green but conflict with main: auto-merge is on, and they land once a make-green
  session merges main. #2408 (RSEARCH-migration) carries migration 0153 behind main's 0154/0155 and is left to the
  picker's landing step. The other ~60 PRs with no queue row are ignored by the picker and left for their authors.
- Found while landing: the ruleset "main: green CI only (D-082)" requires branches to be up to date
  (`strict`), so every PR re-runs CI each time main moves. CI already handles `merge_group`; turning on GitHub's
  merge queue is the owner's settings change.
- PICKER-speed-dec16: done — 9eaf83073 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `f3f4c041d` — [PR #2650](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2650) (head `082b93a47`, merged 2026-12-16T05:46:43Z) is merged as `9eaf83073`, an ancestor of main. On main `scripts/salvage-worktree.mjs`, `scripts/salvageWorktree.test.ts`, `scripts/nextTaskSpeed.test.ts`, `docs/SYSTEM_MAP.md` and `docs/PROGRAMS.md` are present; `isDocumentPath` and `documentationOnly` live in `scripts/nextTaskCore.mjs` (lines 2299, 2310) and `scripts/queue-gate.mjs` imports them; `scripts/autoLand.mjs` lands a documentation-only pull request through a red live release (lines 90–91, 115–118) while runtime stays held. Focused picker suites `scripts/nextTask*.test.ts`, `scripts/autoLand.test.ts` and `scripts/salvageWorktree.test.ts` pass 60 files / 989 passed, 1 skipped on main, including the real-git salvage test (other worktree files and index byte-identical, dirty state pushed, `.env` and images skipped) and the D-520 (5) documentation-landing tests; `pnpm check` is clean. Live: the picker on main hands out work and prints the D-520 (5) hold line ("only its explicitly registered repair and documentation-only pull requests may land"), and documentation-only verification pull requests have been landing through the red live release in this session. Picker and agent-docs only; no runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
