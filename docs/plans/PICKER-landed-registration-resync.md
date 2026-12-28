# PICKER-landed-registration-resync: a registration report marked landed closes an unbuilt row

| Field | Value |
|---|---|
| Task / tier | `PICKER-landed-registration-resync` / Tier 2 |
| Lane / branch | `picker-landed-registration-resync` / `agent/queue/picker-landed-registration-resync` |
| Packet | `docs/plans/PICKER-landed-registration-resync.md` |
| Checked | main `fcaa46f28`, D-1042 (CEO review, 22 Dec 2026) |
| Depends on | none |

## Why

The D-942/D-972 landed-report guard (`scripts/nextTaskCore.mjs:1313-1318`) treats the newest
`agent/reports/log` entry with `status: "landed"` as the row's landing: `reportedLanded =
!freshBugRound && newestReport?.status === "landed"`, and a latest-landed/todo row is handed a
`resync` (`landedResync`, `:1481`) that sets its row `status: "done"` without building anything.

A CEO review session that registers a new row reports its docs-only registration pull request as
`landed` on that new row (for example report `404f12627`: "PR #4369 merged as f53f70e31:
registered D-1021 and Tier 2 row REFER-pass-reason-stale-pick ... docs-only"). The picker cannot
tell that landing from a build landing, so the row is closed as `done` while its fix is not on
main. Four rows are falsely `done` on main `fcaa46f28`:

| Row | Closed by | Fix on main? |
|---|---|---|
| `REFER-pass-reason-stale-pick` | RESYNC PR #4420 (`f46e60cc8`) after registration PR #4369 (`f53f70e31`) | No: `client/src/components/goal/GoalPassReasons.tsx:27` still holds `picked` with no reset when `open` changes |
| `REFER-queue-pass-sheet-radiogroup` | RESYNC PR #4422 (`94e438a6d`) after registration PR #4373 (`d5f61f383`) | No: `client/src/pages/MyCompanyInbox.tsx:640` still renders `<ul role="radiogroup" aria-label="Pass reason">` over plain buttons (open PR #4450 reopens this row) |
| `REFER-verify-429-wait-copy` | reconciliation PR #4364 (`3bb51e243`) after registration PR #4344 (`b69ed26f7`) | No: `client/src/pages/goal/verify/GoalVerify.tsx:34,253` still hardcodes `LOCKED_MESSAGE` ("wait 15 minutes") on a 429 |
| `AGENT-ACT-ats-proof` | reconciliation PR #4364 (`3bb51e243`) after registration PR #4294 (`394743cf1`) | No: `server/seekerAgentRoutes.ts` has the D-863 ATS consent routes (`:3590`) and no `/api/agent/v1/requests/:requestId/ats-proof` route |

`REFER-queue-phone-decision` is still `todo` with the same registration landed report
(`013f84efc`, PR #4389 `8aa1664f0`, docs-only) and will be falsely resynced next; a blocked report
(`6e0279fde`) was filed for it at 01:45 IST.

The task row JSONs (`docs/plans/tasks/1352-...`, `1345-...`, `1343-...`) and the packets' Status
lines still say `todo`; only `docs/plans/assignments.json` says `done`, and the picker reads that
file, so the builds are never handed out.

## What to build (`owns`)

- **`scripts/nextTaskCore.mjs`**: make a registration landing not count as the row's landing. Add a
  small pure helper (for example `isRegistrationLanding(report)`) that is true when the report's
  `status` is `"landed"` and its `note` matches a registration landing (`/\bregistered D-\d+\b/i`),
  and exclude it from `reportedLanded` (`:1313-1318`). A row whose newest report is a registration
  landing is then a normal open row: no `landed-report-not-done` gap, no `landedResync`, handed as
  a `build`; a `done` row whose newest report is a registration landing shows the honest
  `done-row-without-landed-report` gap. Keep every other landed report (a build landing) exactly
  as today, including the D-942/D-972 cases.
- **`scripts/nextTask.test.ts`** (red first): add cases beside the D-942 block (`:2334-2390`):
  - a `todo` row whose newest report is `landed` with a registration note ("PR #4369 merged as
    f53f70e31: registered D-1021 and Tier 2 row A ... docs-only") is handed as `build`, not
    `resync`, and the board shows `todo` with `reportGap: null`;
  - the same row marked `done` shows `done-row-without-landed-report`;
  - a `landed` report with a build note (no "registered D-") still hands the landed-report
    `resync` (the existing D-942 case stays green);
  - keep the five D-942 cases unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1359-PICKER-landed-registration-resync.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

The three falsely closed rows (`REFER-pass-reason-stale-pick`, `REFER-verify-429-wait-copy`,
`AGENT-ACT-ats-proof`) are reopened to `todo` in the CEO review pull request that registers this
row; `REFER-queue-pass-sheet-radiogroup` is reopened by open PR #4450. This row does not re-edit
their rows.

No product, copy, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any agent reading the board:** a row whose only "landing" is a docs-only registration PR is
  shown `todo` and handed as a build, never closed as `done`.
- **Truth:** a build landing still hands the landed-report resync; a registration landing never
  does.
- **No regression:** the five D-942 cases, the D-972 bug-issue exemption and every other pick
  stay unchanged.
- **Failure stays honest:** a malformed or missing note is not a registration landing; the
  existing behaviour stands.
- **No new cost or risk:** one pure predicate and its tests.

## Acceptance

- Red-first `scripts/nextTask.test.ts` cases fail before the change and pass after; the existing
  picker suites (`scripts/nextTask.test.ts`, `scripts/nextTaskPriority.test.ts`) stay green;
  `pnpm check` passes; required CI green on the exact head (D-082).
- No product, copy, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- Code read 22 Dec 2026 (main `fcaa46f28`): `scripts/nextTaskCore.mjs:1313-1318,1481`;
  `client/src/components/goal/GoalPassReasons.tsx:27`; `client/src/pages/MyCompanyInbox.tsx:640`;
  `client/src/pages/goal/verify/GoalVerify.tsx:34,253`; `server/seekerAgentRoutes.ts:3590`.
- Reports `404f12627`, `927ddc328`, `68936ed8b`, `d7e625cce`, `013f84efc`, `6e0279fde`; PRs
  #4369, #4373, #4344, #4294, #4389, #4420, #4422, #4364, #4450.
- D-942, D-972, D-986, D-202, D-200, D-085.

## Status

- PICKER-landed-registration-resync: todo — registered by CEO review (D-1042) — 2026-12-22.
- PICKER-landed-registration-resync: carrier widened by CEO review (D-1125) — 2026-12-22. A
  `landed` report whose pull request changed only docs (a verification re-sync that kept its row
  open, like PR #4705 on `GROUP-provider`) makes the picker hand that row's resync to session after
  session: six sessions claimed or took it over in 32 minutes on 22 Dec 2026 with nothing built.
  The predicate grows from "a registration note" to "a merge that changed nothing but docs", decided
  by one `git diff --name-only <merge>^ <merge>` on the merge the report names, fail-open when the
  diff cannot be read; a docs-only merge leaves the row an open build or takeover and never a resync.
- PICKER-landed-registration-resync: done — 74f64d4f1 — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — takeover of PR #4605; `isRegistrationLanding` (D-1042) and `isDocsOnlyLanding` (D-1125) exclude registration and docs-only merge landings from `reportedLanded`; `reportMergeSha` reads the named merge and `reportMergeDocsOnly` decides from one `git diff --name-only --no-renames <merge>^ <merge>` (fail-open when unreadable); red-first D-1042/D-1125 tests fail before and pass after; PR #4605.
