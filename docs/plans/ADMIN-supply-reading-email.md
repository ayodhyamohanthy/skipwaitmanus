# ADMIN-supply-reading-email: the D-064 weekly supply reading never reaches the founder's Monday ops email

**Registration only · 24 Dec 2026 · `todo` · Tier 2.** [D-1219](../decisions/D-1219.md) · `agent/queue/admin-supply-reading-email` · no dependencies. Implementation needs a separate assignment.

**Human:** Every Monday the founder reads the D-064 supply numbers from `/admin/flow-health` and copies them into a private tracker. The Monday ops email already lands in the founder's and admin's inbox with Jobs coverage, but not one supply number — so the corridor's waiting demand, available referrers and 1+ / 2+ / 3+ pipeline counts still require a sign-in and a manual copy. Putting the same aggregate reading in that email makes the founder's weekly reading arrive on its own.

## Evidence (24 Dec 2026, main `cccb00becb7cff34d8cfc56e0e4b13f4691c6ae5`)

- **D-064 and the kit:** `docs/SUPPLY_SPRINT.md:166` — "Every Monday, record messages sent, outside referrers verified and available referrers at the focus company (D-064)". The checkpoint-reading table at `:187-189` asks for `Verified`, `Available now`, `Available at the focus company`, `Companies with 1+ / 2+ / 3+ available`, `Active outside referrers, 7 days` and `Median time to first decision`. The admin panel is the live availability source; the public directory never shows availability counts (D-174, D-176, D-729, D-805).
- **The Monday email carries Jobs coverage only:** `server/dailyOpsCheck.ts:157-166` sends one email on a UTC Monday (`windowStart.getUTCDay() === 1`) and appends only `formatJobsCoverageEmail(coverage)`; `DailyOpsCheckDeps` (`:31-38`) has `jobsCoverage` and no flow-baseline dep. `server/scheduledJobRegistry.ts:154-159` describes the job with "Monday's email includes job coverage totals with the findings or all-clear." `server/jobsCoverageEmail.ts:4-38` is the existing pattern: validate the input with a zod schema and return an honest unavailable sentence when invalid.
- **The corridor numbers already exist, behind admin sign-in only:** `getReferralFlowBaseline` (`server/flowBaseline.ts:282`) is wired only to `GET /api/admin/flow-health` (`server/privateReferralRoutes.ts:2417,2426`). `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:25-28,61-69` renders the verified-coverage table and the 1+ / 2+ / 3+ counts; `:96-101` renders "Waiting demand by company" with company, waiting asks, oldest waiting, verified referrers, available now and paused or full, and the top-12 note from `demandSummary`. Live signed-out `GET https://skipwait.me/api/admin/flow-health` answers `403 {"error":"Administrator access is required"}`.
- **Fixture proof** (fixed Monday `2026-12-21T12:00:00.000Z`, temporary tsx script then deleted): `buildFlowBaseline` with `acme.com` (2 pending unassigned asks, oldest 6 d, 1 available and 1 paused referrer) and `beta.com` (1 pending ask, oldest 4 d, 1 full referrer) returns `demand` with both rows (`acme.com`: waiting 2, verified 2, available 1, paused 1; `beta.com`: waiting 1, verified 1, available 0, paused 1), `demandSummary { totalCompanies: 2, shownCompanies: 2 }`, `coverageSummary { totalCompanies: 2, shownCompanies: 2, atOrAboveOneAvailable: 1, atOrAboveTwoAvailable: 0, atOrAboveThreeAvailable: 0 }` and `externalReferrers { activeLast7Days: 1, activeInWindow: 1, excludedOperatorDomains: ["skipwait.me"] }`. On the same Monday `createDailyOpsCheck` sends subject `skipwait.me daily ops check · all clear` whose text is only the all-clear sentence plus the Jobs coverage section: `/Waiting demand|Available now|available referrers|at or above/i` matches false.

No open row or pull request covers it (board and 89 open PRs checked 24 Dec 2026): `JOBS-coverage-report` (todo, `needsAccess: admin-session`, no open PR) owns `server/dailyOpsCheck.ts` for the job coverage verification and `OUTCOME-capture-wire` (todo, `needsAccess: demo-accounts`) shares `server/scheduledJobRegistry.ts`; neither adds a supply reading and no row owns `server/flowBaselineEmail.ts`.

## What to build (`owns`)

- **`server/flowBaselineEmail.ts`** (new): `formatSupplyReadingEmail(input?: object): string`. Validate with `flowBaselineSchema.safeParse` from `shared/flowBaseline.ts`; on failure return `"Supply reading (D-064): unavailable. The flow-health baseline could not be read or validated; no supply counts are reported."` (no counts). On success render aggregate lines only:
  - header `Supply reading (D-064)` and `Generated: <generatedAt>. Companies outside operator and sandbox domains only.`;
  - `Verified companies: <coverageSummary.totalCompanies>` (fall back to `coverage.length` only if absent, never invent a count);
  - `Companies with 1+ / 2+ / 3+ available referrers: <x> / <y> / <z>` (an optional count the baseline did not send prints `not reported`, never zero);
  - `Companies with waiting demand: <demandSummary.totalCompanies> (showing top <demandSummary.shownCompanies>)`, the top-N note when the list is sliced, and one line per demand row: `- <companyDomain>: <waitingAsks> waiting, oldest <oldestWaitingDays> d, <verifiedReferrers> verified, <availableReferrers> available now, <pausedOrFull> paused or full`; `Waiting demand: none.` when empty;
  - `External referrers active: <activeLast7Days> in the last 7 days, <activeInWindow> in the window`;
  - `Median time to first decision: <medianHours> h (p90 <p90Hours> h, <sampleSize> asks with an accept or pass)` or `Median time to first decision: no referrer decision in the window yet.`;
  - `Live panel: https://skipwait.me/admin/flow-health`.
- **`server/dailyOpsCheck.ts`**: add `flowBaseline: (now: Date) => Promise<FlowBaseline>` to `DailyOpsCheckDeps` with default `getReferralFlowBaseline(now.getTime())`; inside the existing UTC-Monday block read it in `try`/`catch` (the email reports unavailable, never the underlying records or error, and never fails) and append `\n\n${formatSupplyReadingEmail(baseline)}` after the Jobs coverage section on the same single send (all-clear or findings). Non-Monday behaviour, the four checks and the email recipients stay unchanged.
- **`server/scheduledJobRegistry.ts`**: the `daily-ops-check` description names the Monday D-064 supply reading beside job coverage.
- **`server/flowBaselineEmail.test.ts`** (new, red first): valid fixture renders generated time, verified companies, `1 / 0 / 0` availability counts, both demand rows with all five counts, external active counts and median hours with sample size; missing optional 1+/2+ prints `not reported`; invalid, null or missing input prints only the unavailable sentence and no counts; empty baseline prints zeros and `Waiting demand: none.`; no name, email, user id or request text appears.
- **`server/dailyOpsCheck.test.ts`** (red first): a Monday all-clear and Monday findings email includes the supply section (with a `flowBaseline` override) after Jobs coverage and still sends exactly once; a Tuesday window and a Sunday window do not call `flowBaseline` and carry no supply section; a rejected `flowBaseline` read leaves Jobs coverage, adds the unavailable sentence, exposes no raw error and still sends once; existing Monday/coverage tests stay green.
- **This packet**, **`docs/plans/tasks/1450-ADMIN-supply-reading-email.json`** and **`docs/plans/assignments.json`**: row state only.

`server/dailyOpsCheck.ts` is shared with `JOBS-coverage-report` (todo, `needsAccess: admin-session`, no open PR) and `server/scheduledJobRegistry.ts` with `OUTCOME-capture-wire` (todo, `needsAccess: demo-accounts`); whoever lands second merges current main and keeps both changes.

Not in scope: the baseline maths (`server/flowBaseline.ts`, `shared/flowBaseline.ts`), the admin panel or its copy, `/api/admin/flow-health`, the Jobs coverage section, the founder's private outreach columns (messages sent, replies, yes, links shared), any new send, recipient, switch, environment key, dependency, schema, migration, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any founder opening the Monday email:** sees the corridor numbers (waiting demand by company with available now and paused or full, 1+ / 2+ / 3+ availability counts, active external referrers, median time to first decision) without signing in; the same numbers the panel shows.
- **Truth (D-153):** every count comes from the validated baseline contract; a missing or failed read says unavailable instead of printing zeros or invented numbers; optional counts that were not sent say `not reported`.
- **Privacy and safety:** aggregate counts and company domains only — no person, email, user id or request text; sent only to the existing owner and admin ops recipients.
- **Failures stay honest:** a baseline read failure never fails or duplicates the ops email; the error text is never in the message.

## Acceptance

- Red-first `server/flowBaselineEmail.test.ts` and extended `server/dailyOpsCheck.test.ts` fail before the change and pass after; `server/dailyOpsCheck.test.ts`, `server/flowBaseline.test.ts`, `server/jobsCoverageEmail.test.ts` and affected ops suites stay green.
- A fixed-clock Monday fixture produces one email containing the Jobs coverage section and the supply reading with the same numbers a fixed-clock `buildFlowBaseline` fixture returns; a rejected baseline read produces the unavailable line with no counts and one send.
- `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, route, API shape, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- `docs/SUPPLY_SPRINT.md:166,187-189`; `server/dailyOpsCheck.ts:31-38,157-166`; `server/jobsCoverageEmail.ts:4-38`; `server/scheduledJobRegistry.ts:154-159`; `server/flowBaseline.ts:282`; `server/privateReferralRoutes.ts:2417,2426`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:25-28,61-69,96-101`; `server/dailyOpsCheck.test.ts:312-359`.
- Live 24 Dec 2026: `GET https://skipwait.me/api/admin/flow-health` → `403 {"error":"Administrator access is required"}`; `GET https://skipwait.me/api/health` → `commitSha 7cd82f1f6a652f914b559f375ce37d14f34943fa`.
- D-1219, D-064, D-018, D-060, D-174, D-176, D-400, D-437, D-153, D-434, D-515, D-200, D-085.

## Status

- ADMIN-supply-reading-email: todo — registered by the D-1219 CEO review (docs only); no build yet.
- ADMIN-supply-reading-email: done — 1b6f3b515 — Claude Code · db76, 2026-12-24 — took over from deepseek · 4f24 (no push since 16:22). Built red-first: `server/flowBaselineEmail.ts` (`formatSupplyReadingEmail`, aggregate lines only, unavailable sentence on an invalid or missing baseline), `server/dailyOpsCheck.ts` reads `getReferralFlowBaseline` inside the existing UTC-Monday block and appends the reading after Jobs coverage in the same single email (a failed read prints the unavailable sentence, never the error), `server/scheduledJobRegistry.ts` description names the supply reading. Tests: `server/flowBaselineEmail.test.ts` (9, including the packet fixture lines, top-N note, not-reported counts, invalid inputs and a no-personal-data canary) and `server/dailyOpsCheck.test.ts` (Monday all-clear carries it after Jobs coverage; Tuesday and Sunday read nothing; a failed read prints only the unavailable sentence).
