# PICKER-landed-note-pr-merge: a landed report that names its PR without a merge sha leaves the docs-only landing guard fail-open

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1328.md) · `agent/queue/picker-landed-note-pr-merge` · no dependencies. Implementation needs a separate assignment.

**Who it is for:** the sessions the picker hands work to. On 27 Dec 2026 a landed report on `AGENT-ACT-resume-remove` named its pull request and called it docs-only but carried no merge commit, so the docs-only guard stayed fail-open and the picker handed a **resync to set an unbuilt row `done`** (D-942, D-1040, D-1125).

## Evidence (27 Dec 2026; main `49e55677b`, reports log)

- **The report (`5c330c439`, 11:27:54Z):** `PR #5972 merged (docs-only re-sync to D-1321: packet Status line + assignments.json syncedTo D-1321; all queue checks passed; D-1310..D-1321 read, only own registration D-1321 applies)` — no merge commit named.
- **The parser misses it:** `reportMergeSha` (`scripts/nextTaskCore.mjs:1351-1357`) matches only `<merged> [into main] [as] <7-40 hex>` or `merge commit <sha>`; on this note it returns `null` (verified with `node -e` on main). `reportMergeDocsOnly` (`scripts/next-task.mjs:1404-1414`) returns `undefined`, `mergeDocsOnly` stays unset, `isDocsOnlyLanding` is false (`scripts/nextTaskCore.mjs:1363-1364`), `reportedLanded` is true (`:1413`) and `reportGap = "landed-report-not-done"` (`:1414-1415`).
- **The wrong hand-out (11:30Z claim):** `NEXT: RESYNC AGENT-ACT-resume-remove — ... Its latest report is landed and its assignment row is still marked "todo" ... 2. ... set AGENT-ACT-resume-remove's status to done`. Lock `agent/architect/agent-act-resume-remove`.
- **The landing was docs-only:** PR #5972 merged 2026-12-27T11:25:20Z as `5254392ceac499c2c8b84dbcae22799411d4670d` (head `agent/architect/agent-act-resume-remove`); `git diff --name-only <merge>^ <merge>` lists only `docs/plans/AGENT-ACT-resume-remove.md`.
- **The row was unbuilt:** main `49e55677b` has no `/api/agent/v1/requests/:requestId/resumes` route in `server/seekerAgentRoutes.ts` (only `/api/agent/v1/resumes` at `:4024,:4039,:4081`), no `server/seekerAgentRequestResumes.test.ts`, packet Status `todo — registered ... no implementation yet`, row `status: "todo"`.
- **The correction worked:** a landed report naming the merge (`7f1218377`, "PR #5972 merged as 5254392cea (docs-only re-sync ...)") makes `reportMergeSha` return `5254392cea`, `reportMergeDocsOnly` true and `isNonBuildLanding` true; the row stayed `todo`, the resync cleared and the picker handed `AGENT-ACT-resume-remove` as a build (`in progress · building` on the 11:39Z board).
- **Not covered:** checked the board and open pull requests on 27 Dec 2026 11:40Z — `PICKER-report-merge-into-main` (D-1212, done) widened the sha forms; `PICKER-landed-registration-resync` (D-1042/D-1125, done) added the docs-only guard; no row or PR resolves a PR number when the merge sha is absent.

## What to build (`owns`)

- **`scripts/nextTaskCore.mjs`** — add a PR-number reader for a landed note (for example `\bPR\s*#(\d+)\b` or `\bpull request\s*#(\d+)\b`, case-insensitive) and teach the docs-only check to use it when `reportMergeSha` returns `null`: resolve that number to its merge commit from the merged pull requests the picker already loads, then run the same `git diff --name-only --no-renames <merge>^ <merge>` and set `mergeDocsOnly = true` when only documentation changed. An unknown PR number or an unreadable diff keeps today's fail-open (D-1125). Keep every `reportMergeSha` form, `isRegistrationLanding` and the report stream unchanged.
- **`scripts/next-task.mjs`** — pass the merged pull requests' number → merge commit (`merge_commit_sha`) into `loadReports` so the newest landed report's `reportMergeDocsOnly` can resolve a PR number without a new GitHub read.
- **`scripts/nextTask.test.ts`** — red-first tests:
  - the PR #5972 note with a merged PR whose merge changed only docs is a non-build landing (row stays `todo`, no resync hand-out, offered as a build);
  - the same note with a merged PR whose merge changed code is a build landing as today;
  - a note naming an unknown PR or a PR with no readable merge commit stays fail-open;
  - the existing D-1125 fixtures and D-1212 `reportMergeSha` fixtures keep their results.
- **`docs/plans/PICKER-landed-note-pr-merge.md`**, **`docs/plans/tasks/1494-PICKER-landed-note-pr-merge.json`**, **`docs/plans/assignments.json`** — row state only.

## Never

- Change `ciStateFromRuns`, the report stream, the registry or any task row's status.
- Treat a note with no PR and no sha as a non-build landing (keep the D-1125 fail-open).
- Weaken, skip or loosen an existing D-1125 or D-1212 assertion.

## Acceptance

- Red-first tests in `scripts/nextTask.test.ts` fail on main for the stated reason and pass on the branch; `scripts/nextTask.test.ts` passes on the branch merged with latest `origin/main`; `pnpm check` and the focused picker suites pass; required CI green on the exact head (D-082).
- No product, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Status

- PICKER-landed-note-pr-merge: todo — registered by a CEO review (D-085, D-515 stand-in, board truth: red, blocked and re-sync rows) on `docs/ceo-review-picker-landed-note-pr-merge-20261227`; no implementation yet.
