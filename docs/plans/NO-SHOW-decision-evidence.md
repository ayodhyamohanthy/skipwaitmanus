# NO-SHOW-decision-evidence: the admin review screen decides a no-show ban without the call time or both attendance statements

**Registration only · 25 Dec 2026 · `todo` · Tier 2.** [D-1264](../decisions/D-1264.md) · `agent/queue/no-show-decision-evidence` · no dependencies. Implementation needs a separate assignment.

**Human:** A reviewer decides a permanent ban on one party's account from a paragraph of prose. The call's start time, duration, who proposed it and what both sides said about attending already exist in `referralCalls` and are named in the notice the person received — they are just not on the screen where the decision is made. D-1141 (9) recorded this as the next UI piece of the no-show ladder.

## Evidence (25 Dec 2026, main `d6d191018`)

- Issue [#4943](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4943) (23 Dec 2026): "the admin decision does not show the call time and both attendance statements side by side". Recorded in `docs/decisions/D-1141.md` §9 when the no-show ladder was built: "The decision is sound without it (the service holds those facts and the notice names them), but a reviewer should see them at the moment of deciding, so this is the next UI piece rather than a finished screen."
- `referralCalls` (`drizzle/schema.ts:451-465`) carries `startsAt`, `minutes` (default 15), `proposedByUserId`, `seekerAttendance` and `referrerAttendance` (`pending | attended | missed`); `safetyReports.callId` (`drizzle/schema.ts:419`) links the report to the call.
- `listSafetyReportsAdmin` (`server/db.ts:1396-1414`) selects `id, severity, dueAt, reporterUserId, reason, details, referralRequestId, reportedUserId, urgent, status, createdAt, updatedAt` — no `callId`, no call facts, no attendance. `getSafetyReportForDecision` (`server/db.ts:1417-1422`) reads `callId` for the decision path but not the call's facts.
- `reportCase` (`client/src/components/admin/reviewCases.ts:69-83`) builds the evidence lines from `details`, the linked request, the reported account and the thread copy at filing — no call time or attendance. `safetyReportSchema` (`client/src/components/admin/adminApi.ts:65-83`) has no call or attendance fields.
- `server/noShowService.ts:31-38` already types the call row with `proposedByUserId`, `startsAt`, `minutes`, `seekerAttendance` and `referrerAttendance`; the ladder's notice names them (D-1141 (5)).
- No row, packet or open pull request covers it (board and open PRs checked 25 Dec 2026); the related rows are `P0-device-no-show-state` (done) and the NO-SHOW-ban build (D-1141).

## What to build (`owns`)

- **`server/db.ts`**: `listSafetyReportsAdmin` also returns the report's call facts — `callId`, `startsAt`, `minutes`, `proposedByUserId`, which side proposed it (seeker or referrer, from `proposedByUserId` against the request's two participants), `seekerAttendance` and `referrerAttendance` — joined from `referralCalls` for reports with a `callId`, null when there is none. Keep the existing fields, order, sandbox marker, events and evidence unchanged.
- **`server/safetyRoutes.ts`** (only if the route's response shape needs it): the existing admin-only `GET /api/admin/safety-reports` stays the one read; no new route.
- **`client/src/components/admin/adminApi.ts`**: `safetyReportSchema` gains the optional call fields (optional at the edge so an older API answer still parses).
- **`client/src/components/admin/reviewCases.ts`**: `reportCase` carries the call's start time, duration, proposer and both attendance statements as evidence lines, before the thread copy; a report with no call keeps today's lines unchanged.
- **`client/src/pages/goal/admin/GoalAdminReview.tsx`**: the report case shows the call facts and the seeker's and the referrer's attendance statements next to each other, before the decision controls; the decision buttons stay on the same screen.
- **Red-first tests:** `server/safetyRoutes.test.ts` (the admin read returns the call facts and both attendance values for a no-show report, and null for a report without a call; non-admin stays 401/403), `client/src/components/admin/reviewCases.test.ts` (the case carries the call time, duration, proposer and both attendance statements), `client/src/pages/goal/admin/admin.goal.test.tsx` (both attendance statements and the call time render before either decision button can be pressed).
- This packet, `docs/plans/tasks/1471-NO-SHOW-decision-evidence.json` and `docs/plans/assignments.json` (the row, `node scripts/taskRows.mjs --write` canonical form).

Not in scope: any rule change to the no-show ladder (D-1141), the ban keys, the suspension or appeal machinery, the notice text, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any reviewer deciding a no-show report:** the call's start time, duration and proposer and both attendance statements are on the screen before either decision button can be pressed.
- **Truth (D-153):** the facts shown are the stored `referralCalls` row, not a summary; a report with no call shows no invented call facts.
- **No new risk:** read-only display; no rule, ban, notice or money path changes.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- The admin review screen shows the call's start time, duration and proposer and the seeker's and the referrer's attendance statements side by side, before the decision controls; a test asserts both are rendered before either button can be pressed.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue #4943; D-1141 (especially §5 and §9); `drizzle/schema.ts:419,451-465`; `server/db.ts:1396-1422`; `server/noShowService.ts:31-38`; `client/src/components/admin/reviewCases.ts:69-83`; `client/src/components/admin/adminApi.ts:65-83`; `client/src/pages/goal/admin/GoalAdminReview.tsx`; D-153, D-437, D-200, D-085.

## Status

- NO-SHOW-decision-evidence: in progress — takeover new-provider-20/deepseekv4.1-flash-1214 · 6f41 — 2026-12-26 — branch agent/queue/no-show-decision-evidence. Salvaged f2a1's red-first tests (`42c059daa`) and built: `listSafetyReportsAdmin` returns the call facts (`callId`, `startsAt`, `minutes`, `proposedByUserId`, `proposedBy`, `seekerAttendance`, `referrerAttendance`; nulls when no call); `safetyReportSchema` gains the optional call fields; `reportCase` adds the call time, duration, proposer and both attendance lines before the thread copy and carries `call`; `GoalAdminReview` renders the two attendance statements side by side in a grid before the decision controls. Focused tests: `safetyRoutes` 5/5, `reviewCases` 3/3, `admin.goal` 20/20, `moderationCase` 8/8, `db.sandboxExclusion` 5/5, `chatMoneyGuardRoutes` 8/8; `pnpm check` pass.
- NO-SHOW-decision-evidence: takeover — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-26 — branch `agent/queue/no-show-decision-evidence`; the red CI on `74dc5a091` was the old-main e2e `Unknown column 'lastFullReadAt'` failure fixed on main by #5698 (`c01b03832`); merged current main and re-running the gate.
