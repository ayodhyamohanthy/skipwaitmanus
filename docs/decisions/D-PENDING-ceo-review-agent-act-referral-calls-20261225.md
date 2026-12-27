---
id: D-PENDING
date: 2026-12-25
status: active
affects: NO-SHOW-call-ui, AGENT-ACT-referral-calls
---
**The live no-show ladder has no screen and no agent path: its five call routes are live under `NO_SHOW_BAN_ENABLED=true` and the warning is shown to seekers and referrers, but no client component calls them and the grant API has no calls route — register `NO-SHOW-call-ui` for the person screen and `AGENT-ACT-referral-calls` for the agent path (CEO review under D-515/D-085; D-1141, D-443, D-153, D-437, D-200; changeable; rated 8/10).**

## (1) Evidence, 25 Dec 2026 (main `601324e6e`, live web/API `c9e0dcbe5`)

**The ladder is live.**
- `NO_SHOW_BAN_ENABLED` is `"true"` in `wrangler.jsonc:147`; `server/noShowGate.ts:14` is the one
  read of it. Live: `GET https://skipwait.me/api/no-show/state` → `200 {"enabled":true}`.
- The consequence is shown to both sides before they commit: `NoShowConsequence`
  (`client/src/components/trust/NoShowConsequence.tsx:15-18`) renders `NO_SHOW_CONSEQUENCE_SEEKER`
  / `NO_SHOW_CONSEQUENCE_REFERRER` (`shared/noShowPolicy.ts:181-185`) on `/ask`, the Explore ask
  sheet (`client/src/pages/explore/AskDrawer.tsx:218`), the queue accept step and the referral
  conversation accept step, driven by the session's `noShowBan` (`client/src/_core/auth.tsx:163`,
  `client/src/lib/noShowBan.ts`).
- The five person routes are registered while the switch is on (`server/noShowRoutes.ts:37`):
  `:45` `GET /api/referrals/:requestId/calls`, `:60` `POST /api/referrals/:requestId/calls`,
  `:80` `POST /api/referral-calls/:callId/respond`, `:93` `POST /api/referral-calls/:callId/attendance`,
  `:106` `POST /api/safety-reports/no-show`. Live with a well-formed unknown `swa_` grant bearer
  (64 hex), all five answer `401 {"error":"Sign in to continue"}` — they exist and are
  session-only. The service is complete: `server/noShowService.ts:78` `proposeCall`, `:111`
  `respondToCall`, `:128` `recordAttendance`, `:149` `fileNoShow`; policy
  `shared/noShowPolicy.ts:25,27,78,165`; schema `drizzle/schema.ts:451-465` `referralCalls`;
  store `server/noShowStore.ts:54,219`; wired at `server/_core/index.ts:643`.

**No screen calls them.**
- A search of `client/src` for `referral-calls`, `/api/referrals/`, `no-show`, `proposeCall`,
  `attendance` and `startsAt` finds only the consequence paragraph and its context: no component
  lists a request's calls, proposes a time, confirms or declines, records attendance or files a
  no-show report. The only exercise is `e2e/no-show-ladder.e2e.ts:19`, which imports the service
  directly. `client/public/llms.txt` never names the ladder (`grep -c no-show` = 0).
- What a person hits: a seeker and a referrer agree a call in thread text (D-1141 (3)); neither can
  record it in SkipWait, and when a call is missed the person who waited cannot report it or mark
  their attendance in the product. The warning describes a consequence nobody can trigger or
  answer in the product (D-153, D-437).

**No agent path either.**
- `server/seekerAgentRoutes.ts` has 126 `/api/agent/v1/*` routes including
  `GET`/`POST /api/agent/v1/safety-reports` (`:2954`, `:2987`) and no calls or no-show route;
  `server/seekerAgentDeps.ts:271` has no call/no-show dep; `shared/seekerAgents.ts` `AGENT_ERROR`
  (`:943`, `:1086-1090`) has no calls/no-show sentence. Live with the same grant bearer:
  `GET /api/agent/v1/requests` → `401 {"error":"This agent key is not valid"}` (control);
  `GET /api/agent/v1/requests/1/calls`, `POST /api/agent/v1/requests/1/calls`,
  `POST /api/agent/v1/referral-calls/1/respond`, `POST /api/agent/v1/referral-calls/1/attendance`
  and `POST /api/agent/v1/safety-reports/no-show` all answer `404 {"error":"Not found"}`.
- D-443 (2): every action a signed-in person can take has an agent path; these five do not.

**No row or pull request covers either gap.** Board and open PRs checked 25 Dec 2026:
`P0-device-no-show-state` (done) checks the warning only; PR #5597 registers
`NO-SHOW-decision-evidence` for the admin review screen (D-1259); no `AGENT-ACT-*` row covers
calls or the no-show report.

## (2) Ruling

**(a) Register `NO-SHOW-call-ui`** (Tier 2, lane `no-show-call-ui`, branch
`agent/queue/no-show-call-ui`, packet `docs/plans/NO-SHOW-call-ui.md`, `syncedTo: D-1312`,
dependsOn none, owns `client/src/components/referral/ReferralCallPanel.tsx`,
`client/src/components/referral/referralCallPanel.test.tsx`,
`client/src/pages/conversation/SeekerConversation.tsx`,
`client/src/pages/conversation/ReferrerConversation.tsx`, the packet, its task row file and
`docs/plans/assignments.json`): a goal-styled call panel on the accepted conversation for both
sides, rendered only when `useNoShowBan()` is true, using only the five existing person routes —
list calls, propose a call (future time, 10-120 minutes), confirm/decline the other side's
proposal, mark the viewer's own attendance after the start time, and report a missed call
(`reporterWasThere: true`, consequence shown before confirming); every loading, empty, pending,
error and offline state; 1280/390/320, 44px targets, named controls, goal tokens. No server,
schema, migration, policy, route, switch or copy promise changes.

**(b) Register `AGENT-ACT-referral-calls`** (Tier 2, lane `agent-act-referral-calls`, branch
`agent/queue/agent-act-referral-calls`, packet `docs/plans/AGENT-ACT-referral-calls.md`,
`syncedTo: D-1312`, dependsOn none, owns `shared/seekerAgents.ts`,
`server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`,
`server/seekerAgentReferralCalls.test.ts`, `client/public/llms.txt`,
`scripts/llmsTxt.test.ts`, the packet, its task row file and `docs/plans/assignments.json`):
the five grant-surface routes `GET`/`POST /api/agent/v1/requests/:requestId/calls`,
`POST /api/agent/v1/referral-calls/:callId/respond`,
`POST /api/agent/v1/referral-calls/:callId/attendance` and
`POST /api/agent/v1/safety-reports/no-show`; reads on any live grant, writes on the existing
`send` scope; always on the grant owner's own seeker-side request (an agent never acts as a
referrer); the same `noShowService` functions, `noShowPolicy` rules and `createNoShowStore`
store, so no rule or threshold is duplicated; strict shared schemas (never a user id, name or
email), idempotent writes (a replayed propose returns the existing call, a repeated answer stays
its state, a repeated no-show report is a typed 409), audit events without the details text, and
`llms.txt` naming the routes and the live no-show rule.

## (3) Why 8/10, and the counterargument

The owner's rule (D-1141) is live and every person on both sides is warned about it, yet neither
side can agree a call or report a missed one in the product, and an assistant acting for the
seeker cannot reach any of it. The routes, service and policy already exist and need no new
rule: the screen is one component mounted on two conversations, and the agent row is five routes
over the same service. Both were found in the same review, so the gap is one cause: the ladder
shipped as service + routes + warning without its carriers.

**Strongest counterargument:** the ladder was built and switched on as a sandbox-tested backend
unit before any screen existed, so no one has hit this yet; adding a screen now could conflict
with the ladder's own follow-up (the admin decision evidence, `NO-SHOW-decision-evidence`, D-1259)
and the `AGENT-ACT-referral-calls` route would let an agent file a report that suspends another
person. Answer: a live consequence that a person cannot trigger, answer or contest is a bigger
risk than either build; the agent route uses the same confirmed-call anchor, policy, one-report
limit and reporter-strike consequences as the person's own route, so it adds no power beyond the
grant's existing `send` scope. Rated 8 not 9 because the ladder is young, the no-show path is
rare, and the screen and the agent path are unproven builds rather than verified fixes.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy or legal-text change; no rule, threshold or copy promise changes; the person
routes, service, policy, store and admin decision stay as they are.

## (5) Re-sync for landing, 27 Dec 2026 (main `e743803c9`)

This registration opened on 25 Dec 2026 (PR #5632) with decision id D-1272. While it waited, main
took D-1272 for `SCHEMA-enum-stray-quote` and many rows were appended to
`docs/plans/assignments.json`, so the pull request became conflicting. It now carries its decision
as `docs/decisions/D-PENDING-ceo-review-agent-act-referral-calls-20261225.md` (`id: D-PENDING`;
the id is assigned at landing per D-1275/D-1289), both rows are stamped `syncedTo: D-1312`, and the
conflict is resolved keeping main's `D-1272.md` and every row main added.

Re-checked on main `e743803c9` and live on 27 Dec 2026:

- `GET https://skipwait.me/api/no-show/state` -> `200 {"enabled":true}`; with a well-formed
  unknown `swa_` grant bearer (64 hex) all five person routes (`GET`/`POST
  /api/referrals/1/calls`, `POST /api/referral-calls/1/respond`,
  `POST /api/referral-calls/1/attendance`, `POST /api/safety-reports/no-show`) ->
  `401 {"error":"Sign in to continue"}`; control `GET /api/agent/v1/requests` ->
  `401 {"error":"This agent key is not valid"}`; all five `/api/agent/v1/...` call/no-show paths
  -> `404 {"error":"Not found"}`.
- Code on `e743803c9`: `server/noShowRoutes.ts:30,45,60,80,93,106` unchanged;
  `server/seekerAgentRoutes.ts` has 130 `/api/agent/v1/*` route registrations, `agentGuard` at
  `:1204`, `GET`/`POST /api/agent/v1/safety-reports` at `:3090`/`:3123`, and no calls or no-show
  route; `AGENT_ERROR` at `shared/seekerAgents.ts:950` (`safetyReports*` `:1111-1115`) has no
  calls/no-show sentence; `createSeekerAgentSourceDeps` at `server/seekerAgentDeps.ts:302` has no
  call/no-show dep; `client/public/llms.txt:66` lists the REST surface without them; no client
  component calls a call route (`client/src` search) and only `e2e/no-show-ladder.e2e.ts`
  exercises the service directly.
- `NO-SHOW-decision-evidence` (D-1259, PR #5597) has since landed and is done; it is the admin
  review screen and changes neither row. No row or open pull request covers either gap (only this
  pull request). Line numbers in (1) are from the 25 Dec 2026 read on main `601324e6e`.

Affects tasks: NO-SHOW-call-ui, AGENT-ACT-referral-calls
