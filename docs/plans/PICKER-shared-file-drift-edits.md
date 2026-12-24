# PICKER-shared-file-drift-edits: the shared-file-drift gate flags a legitimate row edit (status todo→done, owns appended) as lines lost from main

| Field | Value |
|---|---|
| Task / tier | `PICKER-shared-file-drift-edits` / Tier 2 |
| Lane / branch | `picker-shared-file-drift-edits` / `agent/queue/picker-shared-file-drift-edits` |
| Packet | `docs/plans/PICKER-shared-file-drift-edits.md` |
| Checked | main `7fde66a85`, D-946 |
| Depends on | none |

## Why

`scripts/sharedFileDrift.mjs` was added after the 20 Dec 2026 incident where three pull requests
copied main's copy of `docs/DECISIONS.md` / `docs/plans/assignments.json` over their own to escape
a conflict loop, leaving a branch holding an older copy that would silently revert every row other
lanes added since. D-920 (`P0-shared-file-drift-base`) fixed the comparison base on a pull-request
job to `HEAD^1` (the main snapshot GitHub merged into), so main advancing after the merge ref was
built no longer fails a valid PR.

The check still compares **every line** of main's copy with the merge ref's copy
(`scripts/sharedFileDrift.mjs:75-95`):

- `base` = `HEAD^1` (main snapshot), `head` = `HEAD` (the merge ref).
- `mergeBase = git merge-base base head` is `base` itself (the base is an ancestor of the merge
  ref), so `atBase` is main's copy and `if (atBase === headText) continue` never fires for a PR
  that touched the file.
- `lostLines(mainText, headText)` (`:48-57`) counts every line of main's copy missing from the
  merge ref's copy. A PR that edits a row's own field — `"status": "todo"` → `"status": "done"`,
  or appending an entry to `owns` so the previous last line gains a comma — has changed a line
  main carries, so the check reports it as "would lose N line(s) main carries" and the `queue gate
  (branch naming, D-166)` job fails with the stale-copy-revert message.

Evidence, 21 Dec 2026 (main `7fde66a85`):

- PR #4115 (`REFER-company-verify-link`, merged `ce0968bf9`): queue gate failed
  `shared-file-drift: docs/plans/assignments.json would lose 1 line(s) main carries, e.g.
  "        \"docs/plans/assignments.json\""` — the branch appended four `owns` entries to its own
  row, changing the last `owns` line from no-comma to comma (run `50677139515`, job
  `156374643724`).
- PR #4112 (`ANALYTICS-funnel-visit`): failed `would lose 2 line(s) main carries, e.g.
  "        \"docs/plans/assignments.json\""` — status `todo`→`done` and an `owns` edit (run
  `50675031097`).
- PR #4117 (`DRIVE-referrer-gate`): failed `would lose 1 line(s) main carries, e.g.
  "      \"status\": \"todo\","` — status `todo`→`done` (run `50677271529`).
- PR #4101 (`BOARD-landed-rows-resync`) and PR #4109 (`FREE-credits-card-release-resync`) also
  failed the queue gate; PRs that did not edit `assignments.json` (#4096, #4097, #4099, #4106)
  passed.

What an agent hits: every PR that marks its row `done` or edits its own `owns` gets a red `queue
gate` check with a message accusing it of a stale-copy revert that would delete other lanes' rows.
The PR still merges (the queue gate is not a required check), but the red check costs a CI cycle,
misleads the next agent and hides a real stale-copy revert among false positives.

No open row or pull request covers it: `P0-shared-file-drift-base` (D-920) is done and changed only
the base (`HEAD^1`); `PICKER-owns-scope` was removed (D-370); the open CEO review PRs are other
findings (board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`scripts/sharedFileDrift.mjs`**:
  - add `resolveHead(env = process.env, run = git)`: on a pull-request merge ref
    (`/^refs\/pull\/\d+\/merge$/` on `GITHUB_REF`) return `HEAD^2` (the PR head) when readable,
    otherwise `HEAD`; on any other run return `HEAD`.
  - add `forkPoint(base, prHead)` = `git merge-base base prHead` (the commit the PR branched from).
  - change `lostLines(mainText, headText, forkText = "")` to ignore lines that already existed at
    the fork point: for each line, `added = count(main) - count(fork)`; report
    `missing = min(count(main) - count(head), added)` when `added > 0`. Lines the PR itself edited
    (present at the fork) are not lost; lines main added after the fork that the PR head lacks are.
  - change `checkSharedFiles({ base, head, prHead = head, ... })` to compare main's copy (`base`)
    with the PR head's copy (`prHead`) and pass the fork copy (`read(forkPoint(base, prHead), file)`)
    to `lostLines`; keep the `mainText === headText` and `atBase === headText` short-circuits
    (using the fork copy for `atBase`).
  - keep `resolveBase` unchanged (`HEAD^1` on a pull-request merge ref, `origin/main` otherwise).
  - keep the output wording and exit codes (`0` pass, `1` drift, `1` unreadable base).
- **`scripts/sharedFileDrift.test.ts`** (red first):
  - keep the incident test (main added `row-theirs` after the fork; the branch's stale copy lacks
    it → fails naming `row-theirs`).
  - keep the merge-ref race test (main advances after the merge ref was built → passes).
  - change the "still fails a merge ref whose merged result drops a line main carries" test so the
    dropped line is one main added after the fork (or add a new test for that case) and add a test
    that a branch editing a line that existed at the fork (for example `"status": "todo"` →
    `"status": "done"`, or appending an `owns` entry so the previous last line gains a comma)
    passes.
  - add `resolveHead` tests: `HEAD^2` on a pull-request merge ref, `HEAD` otherwise and when
    `HEAD^2` is unreadable.
  - add a `lostLines` test for the fork-aware rule (a line present at the fork and changed by the
    PR is not reported; a line main added after the fork and missing from the head is reported).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1295-PICKER-shared-file-drift-edits.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The CI workflow step
(`.github/workflows/ci.yml:94`) and the queue gate stay as they are.

## 10/10 precheck (D-437)

- **Any agent opening a PR:** a PR that appends rows, marks its row `done` or edits its own `owns`
  passes the queue gate; a PR that holds an older copy of a shared file and drops a row main added
  after its fork still fails with the exact file and line.
- **Truth:** the failure message names only lines main added after the PR's fork point, so it no
  longer accuses a legitimate edit of a stale-copy revert.
- **Failure stays honest:** an unreadable base or fork still fails closed with the existing
  message; the incident case still fails.
- **No new cost or risk:** one script and its tests; no workflow change.

## Acceptance

- Red-first `scripts/sharedFileDrift.test.ts`; `pnpm vitest run scripts/sharedFileDrift.test.ts`
  passes; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build`
  pass; required CI green on the exact head (D-082).
- After deploy, a PR that marks its row `done` or edits its `owns` passes the `queue gate` job; a
  PR that reverts a row main added after its fork still fails with the file and line.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `7fde66a85`): `scripts/sharedFileDrift.mjs:1-20,48-57,75-95`;
  `scripts/sharedFileDrift.test.ts:1-200`; `.github/workflows/ci.yml:55-94`.
- Runs: PR #4115 run `50677139515`; PR #4112 run `50675031097`; PR #4117 run `50677271529`.
- D-920, D-868, D-166, D-370, D-153, D-437, D-434, D-200, D-085.

## Status

- PICKER-shared-file-drift-edits: registered — CEO review D-946 — 2026-12-21 — branch agent/queue/picker-shared-file-drift-edits.
- PICKER-shared-file-drift-edits: in progress — Kimi k3.1 pro · 4000 — 2026-12-21 — branch agent/queue/picker-shared-file-drift-edits — takeover: resolveHead HEAD^2 on a pull-request merge ref, fork-aware lostLines and checkSharedFiles; red-first tests first.
- PICKER-shared-file-drift-edits: in progress — Kimi k3.1 pro · 4000 — 2026-12-21 — branch agent/queue/picker-shared-file-drift-edits — PR #4165: scripts/sharedFileDrift.test.ts 20/20 (red first: the old script flagged the status-edit merge ref as losing 1 line, resolveHead and fork-aware lostLines missing); pnpm check, design-token audit, migration lint, deploy triggers and pnpm build pass on the branch merged with origin/main; full vitest 4 failed files: 3 known environment-only script tests (syncTidy /var vs /private/var, syncClone hooks/update, branchHygiene origin-batch) and server/seekerAgentPreferences (passes in isolation).
- PICKER-shared-file-drift-edits: done — Kimi k3.1 pro · 4000 — 2026-12-21 — branch agent/queue/picker-shared-file-drift-edits — PR #4165 merged 084ef7c36 at 2026-12-21T00:32:00Z; every required check on head be9642211 passed (queue gate with the new shared-file-drift step on the PR merge ref, typecheck, production build, unit shards, e2e shards, CodeQL); row and task file set done in the docs-only follow-up; scripts-only change, no API/web/runtime surface, so no live readback applies.
