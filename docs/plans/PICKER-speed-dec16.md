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
     release is red (D-212 lights 4-7), a pull request whose tip changes only documentation
     (`isDocumentPath`) may be handed out to land and is auto-landed (D-520 (5)). Runtime stays held.
   - Tests: `scripts/salvageWorktree.test.ts`, `scripts/nextTaskSpeed.test.ts`.

## Acceptance

- Focused picker suites (`scripts/nextTask*.test.ts`, `scripts/autoLand.test.ts`) and the new tests pass;
  `pnpm check`; required CI green on the exact head.
- A real-git test proves the salvage script leaves the other worktree's files and index byte-identical,
  pushes the dirty state, and skips `.env` and images.

## Status

- Docs pull request: in progress — Claude Code.
