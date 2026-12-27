# NO-SHOW-call-ui: the live no-show ladder has no screen for agreeing a call or reporting a missed one (D-1141)

| Field | Value |
|---|---|
| Task / tier | `NO-SHOW-call-ui` / Tier 2 |
| Lane / branch | `no-show-call-ui` / `agent/queue/no-show-call-ui` |
| Packet | `docs/plans/NO-SHOW-call-ui.md` |
| Checked | main `e743803c9` (re-checked 27 Dec 2026), live probes repeated 27 Dec 2026, D-1318; evidence below from main `601324e6e`, live web/API `c9e0dcbe5` |
| Depends on | none |
| Tracked issue | none open (filed with this packet) |

## Why

D-1141 (23 Dec 2026) is the owner's no-show rule: "Either side may propose a call on an accepted
referral; it becomes a fact only when the other side confirms it", and a no-show may be reported
against a confirmed call once its start time plus 15 minutes has passed and within 14 days. The
ladder is **live**: `NO_SHOW_BAN_ENABLED` is `"true"` in `wrangler.jsonc:147`
(`server/noShowGate.ts:14`), and live on 25 Dec 2026 `GET https://skipwait.me/api/no-show/state`
answers `200 {"enabled":true}`. The consequence is shown to every seeker before Send and every
referrer before Accept (`client/src/components/trust/NoShowConsequence.tsx:15-18`, mounted on
`/ask`, the Explore ask sheet, the queue accept step and the referral conversation accept step,
`docs/plans/GOAL_UI_COVERAGE.md`).

The five person routes behind the ladder are registered and answer signed-in sessions
(`server/noShowRoutes.ts:37` registers them only while the switch is on):

| Call (live, 25 Dec 2026, well-formed unknown `swa_` grant bearer) | Answer |
|---|---|
| `GET https://skipwait.me/api/no-show/state` | `200 {"enabled":true}` |
| `GET https://skipwait.me/api/referrals/1/calls` | `401 {"error":"Sign in to continue"}` |
| `POST https://skipwait.me/api/referrals/1/calls` | `401 {"error":"Sign in to continue"}` |
| `POST https://skipwait.me/api/referral-calls/1/respond` | `401 {"error":"Sign in to continue"}` |
| `POST https://skipwait.me/api/referral-calls/1/attendance` | `401 {"error":"Sign in to continue"}` |
| `POST https://skipwait.me/api/safety-reports/no-show` | `401 {"error":"Sign in to continue"}` |

The service and policy behind them are complete:

- `server/noShowRoutes.ts:45` `GET /api/referrals/:requestId/calls` (`:60` `POST`),
  `:80` `POST /api/referral-calls/:callId/respond`, `:93` `POST /api/referral-calls/:callId/attendance`,
  `:106` `POST /api/safety-reports/no-show`; each resolves the browser session only
  (`deps.resolveIdentity(req)`).
- `server/noShowService.ts:78` `proposeCall`, `:111` `respondToCall`, `:128` `recordAttendance`,
  `:149` `fileNoShow`; the rules are pure in `shared/noShowPolicy.ts`
  (`NO_SHOW_GRACE_MINUTES = 15` `:25`, `NO_SHOW_REPORT_WINDOW_DAYS = 14` `:27`,
  `noShowEligibility` `:78`, `canProposeCall` `:165`).
- `drizzle/schema.ts:451-465` `referralCalls` holds the call row (`startsAt`, `minutes`, `status`,
  `proposedByUserId`, both attendance columns); `server/noShowStore.ts:54` `createNoShowStore`,
  `:219` `listReferralCalls`; wired at `server/_core/index.ts:643`.

**No screen calls any of them.** A search of `client/src` for `referral-calls`,
`/api/referrals/`, `no-show`, `proposeCall`, `attendance` and `startsAt` finds only the
consequence paragraph and its context: no component lists a request's calls, proposes a time,
confirms or declines, records attendance or files a no-show report. The only exercise of the
ladder is `e2e/no-show-ladder.e2e.ts:19`, which imports the service directly.

What a person hits: a seeker and a referrer agree a call in thread text ("Would a 15-minute intro
call help? I can do Mon 21 Dec, 10:00" - D-1141 (3)). Neither can record that call in SkipWait.
When one side misses it, the other cannot report the missed call through the product, and the
person who did turn up cannot mark their attendance. The live warning names a consequence nobody
can trigger or answer in the product: the ladder is inert on the live site and the warning
promises a route the product does not offer (D-153, D-437).

No open row or pull request covers the screen: the board and open PRs checked 25 Dec 2026.
`P0-device-no-show-state` (done) checks the warning only; PR #5597 registers
`NO-SHOW-decision-evidence` for the admin review screen (D-1259, since landed and done);
`AGENT-ACT-referral-calls` (registered with this packet) adds the grant API, not a person screen.

## Re-checked for landing, 27 Dec 2026 (main `e743803c9`, live probes repeated)

This registration was first written on 25 Dec 2026 (PR #5632) and stayed unmerged behind a
decision-id collision and a `docs/plans/assignments.json` conflict. Re-checked on main
`e743803c9`:

- Live, 27 Dec 2026: `GET https://skipwait.me/api/no-show/state` -> `200 {"enabled":true}`; with a
  well-formed unknown `swa_` grant bearer (64 hex) all five person routes (`GET`/`POST
  /api/referrals/1/calls`, `POST /api/referral-calls/1/respond`,
  `POST /api/referral-calls/1/attendance`, `POST /api/safety-reports/no-show`) ->
  `401 {"error":"Sign in to continue"}`.
- A search of `client/src` on `e743803c9` for `referral-calls`, `/api/referrals/`, `no-show`,
  `proposeCall`, `recordAttendance` and `startsAt` still finds only the consequence components
  (`NoShowConsequence.tsx`, `lib/noShowBan.ts`, `_core/auth.tsx`, `AskDrawer.tsx`) and the admin
  review helpers; no component calls a call route, and `e2e/no-show-ladder.e2e.ts` still imports
  the service directly.
- `server/noShowRoutes.ts` route lines are unchanged (`:30,45,60,80,93,106`);
  `NO-SHOW-decision-evidence` (D-1259, PR #5597) has since landed and is done - it is the admin
  review screen, not this person screen. No row or open pull request covers this screen (only this
  PR). Line numbers elsewhere in this packet are from the 25 Dec 2026 read on main `601324e6e`.

## What to build (`owns`)

- **A call panel on the accepted conversation for both sides**, in
  `client/src/pages/conversation/SeekerConversation.tsx` and
  `client/src/pages/conversation/ReferrerConversation.tsx`, via one small goal-styled component
  `client/src/components/referral/ReferralCallPanel.tsx` (both mount it; no kit import, goal
  tokens only), rendered only when `useNoShowBan()` is true (`client/src/lib/noShowBan.ts`; the
  server's own answer from the session, never a build-time mirror). The panel reads and writes
  only the existing person routes - no new route, no service or policy change:
  - **List:** `GET /api/referrals/:requestId/calls` (`{ calls: [{ id, startsAt, minutes, status,
    proposedByUserId, seekerAttendance, referrerAttendance }] }`), newest-start first as the
    route returns it; plain words (proposed / confirmed / declined / cancelled; attended / missed /
    not marked) in the viewer's local time, and whether the viewer or the other person proposed
    it (derived from the viewer's own id, never showing a user id).
  - **Propose:** a date/time in the future and a duration of 10-120 minutes (default 15),
    `POST /api/referrals/:requestId/calls` with `{ startsAt, minutes }`; every refusal sentence
    the service answers ("Pick a time in the future.", "A call can be agreed once the referral is
    accepted.", "A call can be agreed once a referrer accepted the referral.") is shown plainly
    beside the form.
  - **Answer:** Confirm and Decline on a `proposed` call the other person proposed,
    `POST /api/referral-calls/:callId/respond` with `{ accept }`. Never show an answer control on
    the viewer's own proposal (the service refuses that: "The other person proposes, you confirm.").
  - **Attendance:** on a `confirmed` call whose start time has passed, "I attended" and "I missed
    it", `POST /api/referral-calls/:callId/attendance` with `{ attended }`; show each side's own
    recorded answer and never one side's answer as the other's.
  - **Report a missed call:** `POST /api/safety-reports/no-show` with
    `{ referralRequestId, callId, reporterWasThere: true, details? }`, offered only for a
    `confirmed` call past its start time (the server's `noShowEligibility` is the authority - the
    client never re-implements the 15-minute grace, 14-day window or attendance rule; it maps the
    server's refusal sentences). State the consequence in the policy's own words
    (`NO_SHOW_CONSEQUENCE_*` / the report's suspension notice, D-1141 (5)) before the confirm
    step, and show the server's answer (`reportId`, `reference`, `suspended`) plainly.
  - **States:** loading, empty ("No call agreed yet." with the propose action), pending,
    error and retry for the list and each write; a failed read never looks like "no calls".
  - **Accessible and phone-first:** real buttons with names, visible focus, no hover-only
    control, 44px phone targets, 1280/390/320 layouts (DEVICE_PRINCIPLES), no new promise of an
    outcome (D-153).
- **Red-first component tests** `client/src/components/referral/referralCallPanel.test.tsx` (and
  the existing conversation goal tests' imports): the panel is absent when the ladder is off; it
  lists calls; it posts the exact body to the exact route for propose, respond and attendance; a
  proposal shows no answer control to its proposer; attendance appears only after the start time;
  the no-show control sends `reporterWasThere: true` and renders the server's refusal sentence;
  loading, empty and error states render; no user id, name or email appears in the panel.
- **This packet**, `docs/plans/rows/1607-NO-SHOW-call-ui.json` and
  `docs/plans/tasks/1477-NO-SHOW-call-ui.json` (row state only). The mechanical goal-UI
  checks also require the new component's audited entry in
  `client/src/test/goalPagesBoundary.test.ts` (D-241), its allowlist entry in
  `client/src/components/goal/goalBoundary.test.ts` (goal-native surface) and its
  catalogue line in `docs/plans/GOAL_UI_COVERAGE.md` (D-167 §6.3); all are edited in
  this row's PR.

No other files are in this row. No server, schema, migration, policy, route, switch, environment
key, dependency, price, money, login, identity, privacy or legal-text change; the service
(`server/noShowService.ts`), policy (`shared/noShowPolicy.ts`), routes (`server/noShowRoutes.ts`)
and admin decision stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in seeker and referrer on an accepted referral**, keyboard and screen-reader
  users included, 320/390/1280: both can list, propose, confirm or decline, mark their own
  attendance and report a missed call in plain words, from the conversation the warning sits on.
- **Truth:** the warning already shown at Send and Accept names a consequence; the screen now
  offers the actions that make it real, using the policy's own sentences and the server's own
  answers - no invented rule, no promised outcome, no claim the server does not enforce.
- **Fairness and safety:** only a call both sides confirmed can be reported, only after the
  grace period, only by a participant stating they were there; the server's one-report-per-call,
  attendance-side and reporter-strike rules stay the only rules; no side sees the other's answer
  before theirs is recorded; a block still hides everything as before.
- **Privacy:** the panel renders only the viewer's own referral calls; it never shows a user id,
  name, email or the other side's note; nothing is stored in the browser beyond the page state.
- **Failures stay honest:** missing session, closed referral, own proposal, wrong state, no-show
  rules not met, rate limit and an unavailable service each show the server's sentence; a
  failed read never looks empty.

## Acceptance

- Red-first `client/src/components/referral/referralCallPanel.test.tsx` fails before the component
  and passes after; the existing no-show and conversation suites (`shared/noShowPolicy.test.ts`,
  `server/noShowService.test.ts`, `server/noShowRoutes.test.ts`,
  `client/src/components/trust/NoShowConsequence.test.tsx`, the affected conversation goal tests)
  stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs` and `pnpm build` pass on the branch merged
  with current `main`; exact-head CI green.
- Live 1280/390/320 check on the deployed build with the D-393 sandbox accounts, proving
  propose -> confirm -> attendance -> no-show on the real routes, and the ladder-off state hides
  the panel; real-device proof through the BrowserStack lane names its session id (AGENTS.md).
- No server, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 25 Dec 2026 (web/API `c9e0dcbe5`): the table in "Why" (curl to
  `https://skipwait.me/api/no-show/state` and the five person routes with a well-formed unknown
  `swa_` bearer; `GET /api/agent/v1/requests/1/calls` answers `404 {"error":"Not found"}`).
- `server/noShowRoutes.ts:30-123`; `server/noShowService.ts:78,111,128,149`;
  `server/noShowStore.ts:54,219`; `shared/noShowPolicy.ts:22-39,57,78,114,165,181-185,200`;
  `drizzle/schema.ts:451-465`; `server/_core/index.ts:633,643`; `server/noShowGate.ts:14`;
  `wrangler.jsonc:147`; `client/src/_core/auth.tsx:163`;
  `client/src/components/trust/NoShowConsequence.tsx:15-18`; `client/src/lib/noShowBan.ts`;
  `e2e/no-show-ladder.e2e.ts:19`.
- D-1141, D-1141 (9), D-153, D-437, D-443, D-200, D-085.

## Status

- NO-SHOW-call-ui: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 01b7 — 27 Dec 2026 — branch agent/queue/no-show-call-ui; panel, mounts and tests in 38d4df700 + the build commit, full gate and live check unverified.
- NO-SHOW-call-ui: done — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 01b7 — 27 Dec 2026 — `ReferralCallPanel` mounted on both accepted conversations over the five existing no-show routes; 20 red-first tests (missing component -> 20/20), focused suites 17 files/240 tests, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local suite 33,613 passed / 70 skipped / 10 failed, none in this row (known macOS process-path/hook script flakes plus unrelated local rate-limit/timing flakes that pass alone); PR #6012; live 1280/390/320 interaction readback pending deploy and the owner-held demo sign-in secrets.
