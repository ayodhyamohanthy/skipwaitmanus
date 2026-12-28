# ADMIN-waiting-coverage-flag: flow-health "Waiting for coverage" counts every pending unclaimed ask, not the requests waiting for coverage

| Field | Value |
|---|---|
| Task / tier | `ADMIN-waiting-coverage-flag` / Tier 2 (admin metrics truthfulness) |
| Lane / branch | `admin-waiting-coverage-flag` / `agent/queue/admin-waiting-coverage-flag` |
| Depends on | none |
| Checked | main `7de585abc`, D-732 |

## Why

The D-054 "Referral funnel" on `/admin/flow-health` shows four numbers: Requests created, Requests
claimed, Decisions recorded and **Waiting for coverage** (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:78,82-83`).
The fourth is built as `status === "pending" && !referrerId` (`server/flowHealthFunnel.ts:76`) and
the panel renders both `Waiting for coverage` and the status pill `N waiting for coverage` — but
the request row has its own `waitingForCoverage` column (`drizzle/schema.ts:1311`, non-null
default false), set true at creation only when the company has no available verified employee
(`server/db.ts:3086,3142`), cleared false when coverage arrives (`:4333`) and on expiry (`:3944`).
The funnel query does not read it (`server/db.ts:4551` selects id, companyDomain, status and
referrerId only).

So two requests with **no coverage gap** count as "waiting for coverage":

- a pending ask at a covered company that no employee has claimed yet (`status: "pending"`,
  `referrerId: null`, `waitingForCoverage: false`), and
- an ask an employee passed, which reopened to the queue (`referrerId` reset to null,
  `waitingForCoverage: false`).

Conversely an assigned personal-link ask whose referrer has not acted is not waiting for company
coverage at all, and is correctly excluded. On a fixture with two pending asks whose
`waitingForCoverage` flag is false, the builder returns `waitingForCoverage: 2` on main where the
true count is 0; with one pending ask flagged true it returns 1. The detail line "Pending requests
with no employee claim." describes the current expression, while the metric label and pill say
waiting for coverage (`GoalAdminFlowHealth.tsx:78,82`), so an admin reads a coverage problem where
there is none and can act on it.

The existing `server/flowHealthFunnel.test.ts:2,10,74` pins the old formula (it has no
`waitingForCoverage` field); `flowHealth.goal.test.tsx:48,254,264` pins the panel text with fixed
numbers. No open row or open pull request changes this count (board and open PRs checked 19 Dec
2026; D-637 kept the field unchanged while fixing claimed/decisions, D-593/D-610/D-704/D-710 cover
coverage gaps and demand, D-729 covers the supply-bar count).

## What to build (`owns`)

- **`server/flowHealthFunnel.ts`**: add `waitingForCoverage: boolean` to
  `FlowHealthFunnelRequest` (required) and count `status === "pending" &&
  request.waitingForCoverage === true` instead of `status === "pending" && !request.referrerId`.
  Keep the other three numbers, the action sets, legacy statuses, sandbox-id ignoring and the
  four field names unchanged.
- **`server/db.ts`** (`getReferralFlowHealth`, around line 4551): add
  `waitingForCoverage: referralRequests.waitingForCoverage` to the request select so the builder
  receives the flag. No other query or block changes.
- **`server/flowHealthFunnel.test.ts`**: red-first cases — a pending ask with
  `referrerId: null, waitingForCoverage: false` is not counted; a claimed-then-passed pending ask
  with flag false is not counted; a pending ask with flag true is counted once; an approved or
  closed request with flag true is not counted; personal-link pending (flag false) not counted;
  existing claim/decision cases keep their counts with the helper carrying the flag; update the
  final fixture to prove the true count. Before the change the new cases fail (old expression
  returns 2/1 where expected 0/1).
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`**: keep the label "Waiting for
  coverage" and the status pill unchanged; change the detail text at line 78 to "Pending requests
  at companies with no available verified employee yet." so the line matches the flag-based count.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`**: pin the updated detail text and
  keep the existing 17 / 0 pill assertions.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No API shape, schema, migration, switch, environment key,
dependency, price, money, login, identity, privacy, legal, matching or ranking change. The admin
panel copy changes, so the build PR carries the D-528 `Gauge:`/`Agent:` evidence lines and
1280/390 captures.

## 10/10 precheck (D-437)

- **Truth:** the "Waiting for coverage" number is the count of pending requests whose row says
  they are waiting for coverage; covered, unclaimed or passed-back asks no longer trigger a
  coverage pill, and a waiting ask always counts.
- **Any admin, desktop or phone:** same four metrics, label and pill; one detail line becomes
  accurate.
- **Edge states:** legacy rows with null flag (schema non-null default false) count 0; a waiting
  ask still pending with the flag true counts 1; a closed/approved request never counts; sandbox
  requests remain excluded by the existing query.
- **No new cost or risk:** one boolean column in an existing select and one comparison; no new
  query, table, route, switch or dependency.
- **Privacy:** aggregate count only; the flag is a boolean on a row already read.

## Acceptance

- Red-first `server/flowHealthFunnel.test.ts` fails on main (flagged-false pending asks counted as
  waiting) and passes after; `flowHealth.goal.test.tsx` sees the updated detail and unchanged pill
  copy; focused flow-health suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, `pnpm build`, focused tests and scope-check pass on
  the branch merged with current `main`; required CI green on the exact head.
- After deploy an administrator readback of `GET /api/admin/flow-health` shows
  `funnel.waitingForCoverage` equal to pending requests with `waitingForCoverage = true`, and the
  1280/390 panel shows the updated detail; no schema, migration, switch, environment key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Sources

- Main `7de585abc`: `server/flowHealthFunnel.ts:26-30,76`;
  `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:78,82-83`;
  `server/db.ts:3086,3142,3944,4333,4551`; `drizzle/schema.ts:1311`;
  `server/flowHealthFunnel.test.ts:2,10,74`;
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:48,254,264`.
- D-054, D-637 (kept waitingForCoverage unchanged), D-593, D-610, D-704, D-710, D-729, D-018,
  D-153, D-437, D-528, D-085.

## Status

- ADMIN-waiting-coverage-flag: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — branch agent/queue/admin-waiting-coverage-flag
- ADMIN-waiting-coverage-flag: takeover — DeepSeek V4.1 Flash 1214 · 39eb — 2026-12-19 — continuing the flag-based count, detail line, red-first tests and 1280/390 captures on branch agent/queue/admin-waiting-coverage-flag (previous holder quiet since 08:17 UTC; D-520 (3)).
