# REFER-inbox-saved-ask: the referrer's Inbox omits saved pending requests

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000000000.md) · `agent/queue/refer-inbox-saved-ask` · no dependencies.

**Human:** A referrer saves a pending referral request (`POST /api/company-referrals/:requestId/save`, or their assistant calls `POST /api/agent/v1/requests/:requestId/save`). The ask moves from `scope=new` to `scope=saved`. `/queue` loads both scopes and shows it, `/referrer-home` counts it as waiting — but `/inbox` reads only `scope=new` and `scope=completed` and drops the `inboxSaved` section the server's inbox bundle already sends, so the saved ask has no row in the Inbox, its "Review the request" next step never points at it, and a referrer whose only waiting ask is saved is told "Nothing needs you right now." while `/queue` still lists it.

## Evidence (31 Dec 2026; origin/main `74e131eecd`; code and tests read)

- **Saved pending asks are still waiting work.** `saveCompanyReferralRequest` (`server/db.ts:4150`, insert `:4170`) writes `referralRequestSaves` for a pending ask (the `POST /api/company-referrals/:requestId/save` route, `server/privateReferralRoutes.ts:1982-1993`; the agent route `POST /api/agent/v1/requests/:requestId/save`, `server/seekerAgentRoutes.ts:4510`; `AGENT-ACT-referrer-save` is done). `listCompanyReferralInboxByState` puts a saved pending ask in `scope=saved` and excludes it from `scope=new` (`server/db.ts:4025-4026`).
- **`/queue` and `/referrer-home` include saved asks.** `MyCompanyInbox` loads `scope=new` and `scope=saved` and merges them (`client/src/pages/MyCompanyInbox.tsx:291-292,301`); `deriveReferrerHome` unions `[...data.fresh, ...(data.saved ?? [])]` (`client/src/components/referrer-home/referrerData.ts:338`).
- **`/inbox` reads only new and completed.** `fetchReferringRows` reads `scope=new` and `scope=completed` (`client/src/components/inbox/inboxThreads.ts:208-215`); the early-prefetch branch does the same (`:236-241`); `referringBundleSchema` has only `access`, `inboxNew` and `inboxCompleted` (`:217-221`) and `fetchReferringRowsWithVerdict` returns only `fresh` and `completed` (`:228-249`). `GoalInbox` builds threads from `[...referring.data.fresh, ...referring.data.completed]` (`client/src/pages/goal/inbox/GoalInbox.tsx:130`).
- **The server already sends `inboxSaved`.** `GET /api/referrer/home-bundle` builds `section("inboxSaved", () => loadInbox(userId, "saved"), !verified)` (`server/privateReferralRoutes.ts:1934`) and returns `inboxNew: fresh, inboxSaved: saved, inboxCompleted: completed` (`:1951`). (`/api/company-referrals/access?inbox=1` returns only `inboxNew`/`inboxCompleted`, `:1557,1565`.)
- **What the referrer sees.** A saved pending ask has no `/inbox` row, the `review` next step (`GoalInbox.tsx:63`) cannot find it, and `planNextStep` (`:60-82`) falls through to "Nothing needs you right now." when it is the only waiting ask. The same scope omission is in `fetchReferrerInboxCount` (`referrerData.ts:270`, `scope=new` only, used by `/verify` and `/referrer-setup`).
- **Tests today.** `inboxThreads` / `inboxGoal` suites cover asking and referring rows with no saved pending row; no test seeds `savedByYouAt` into the inbox.
- **Not covered** (31 Dec 2026, origin/main `74e131eecd`; `docs/plans/rows/`, `docs/decisions/` and all 154 open pull requests' files checked): no row, packet, decision or open PR adds saved asks to `/inbox`. `REFER-home-saved-read-notice` (D-2300) and `REFER-home-expiring-soon-truth` cover `/referrer-home` only; `REFER-inbox-home-stepup` (D-901, todo) is the step-up; open PR #625 is the old landing-slot branch whose `inboxThreads.ts` hunk is the asking-side cost copy; #4852 edits `GoalInbox.tsx` cookie-button sizing only; `REFER-inbox-list-waiter-scope` (open PR #7461) is the server waiter filter, not the missing scope.
- **No signed-in live probe was run.** The evidence is code read on `74e131eecd`; the server scopes, the bundle shape and the client parser were read line by line.

## What to do (`owns`)

`client/src/components/inbox/inboxThreads.ts`, `client/src/pages/goal/inbox/GoalInbox.tsx`, `client/src/components/inbox/inboxThreads.test.ts` (new or existing suite), `client/src/pages/inboxGoal.test.tsx`, this packet and its row file.

1. **Read the saved scope.** In `client/src/components/inbox/inboxThreads.ts`, extend `referringBundleSchema` (`:217-221`) with `inboxSaved: referringListSchema.nullable()`; in `fetchReferringRows` (`:208-215`) also read `GET /api/company-referrals/inbox?scope=saved` with `referringListSchema` and return `saved`; in `fetchReferringRowsWithVerdict` (`:228-249`) return `saved` on the early-prefetch, bundle and fallback branches, with the same failed-read handling the other lists use (a failed saved read falls back to the direct read, never invents an empty list).
2. **Merge it into the threads.** In `GoalInbox.tsx:128-130` include `...(referring.data.saved ?? [])` in the `buildInboxThreads` referring array (the builder already dedupes referring rows by id, `inboxThreads.ts:158-160`). `referringThread` (`:132-152`) already maps a pending row to the "New ask for you to review" pill and the `/conversation/:id?from=inbox` link, so a saved ask appears under "Waiting on you" and drives the review next step (`GoalInbox.tsx:63`).
3. **Red-first tests.**
   - `client/src/components/inbox/inboxThreads.test.ts` (new or extended): `fetchReferringRowsWithVerdict` parses the bundle's `inboxSaved` rows into `saved`; the `scope=saved` fallback read returns them; a failed saved read falls back to the direct read and keeps fresh/completed; existing new/completed rows are unchanged.
   - `client/src/pages/inboxGoal.test.tsx`: `/inbox` with a saved pending referring row and no fresh row shows the "Waiting on you" row and the "Review the request" next step (fails before the change, where the page reads "Nothing needs you right now."); with fresh + saved both show; the asking side and the signed-out / step-up / error states stay unchanged.
   - Keep the `referrerHomeGoal` and `MyCompanyInbox` suites green.
4. **Validate.** `pnpm check`, the new/updated suites and the existing inbox/referrer-home suites, `pnpm build`, and required CI on the exact head.

**Not in scope:** the server list scopes, DB queries, `saveCompanyReferralRequest`, the save and agent save routes, `GET /api/company-referrals/access?inbox=1` or the bundle's server shape (it already carries `inboxSaved`), `/queue`, `/referrer-home`, `fetchReferrerInboxCount`/`/verify`/`/referrer-setup`, the asking/seeker side, copy, schema, migrations, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`inboxThreads.test.ts` and `inboxGoal.test.tsx`: on origin/main `74e131eecd` the saved scope is never read and `inboxSaved` is dropped, so the saved-row assertions fail; after the change they pass and the existing new/completed/asking cases stay green.

## 10/10 precheck (D-437)

- **Any referrer, any device:** a saved pending ask shows in `/inbox` beside new ones, in the same thread shape and link the new rows use; a failed saved read keeps today's fresh/completed rows and shows the existing partial-failure banner.
- **Truth (D-153):** the page no longer says "Nothing needs you right now." while a saved ask waits; no copy change.
- **Privacy:** uses the same gated `scope=saved` inbox read `/queue` and `/referrer-home` already make; no new field or actor.
- **Failure stays honest:** a failed saved read falls back to the direct read and never invents an empty list.

## Acceptance

- Red-first tests fail on origin/main `74e131eecd` and pass after; `inboxGoal.test.tsx`, the new/extended inbox suite, `referrerHomeGoal` and the `MyCompanyInbox` suites stay green.
- `pnpm check`, the affected suites and `pnpm build` pass on the branch merged with `origin/main`; required CI green on the exact head (D-082).
- No change to the server list scopes, bundle/server shape, save routes, `/queue`, `/referrer-home`, copy, schema, migration, switch, environment key, dependency, price, money, privacy, legal text or ranking order.

## Sources

- `server/db.ts:4025-4026,4150,4170`; `server/privateReferralRoutes.ts:1557,1565,1934,1951,1982-1993`; `server/seekerAgentRoutes.ts:4510`.
- `client/src/components/inbox/inboxThreads.ts:132-152,158-160,208-215,217-221,228-249`; `client/src/pages/goal/inbox/GoalInbox.tsx:60-82,128-130`; `client/src/pages/MyCompanyInbox.tsx:291-292,301`; `client/src/components/referrer-home/referrerData.ts:270,338`.
- `docs/plans/REFER-home-saved-read-notice.md` (D-2300), `AGENT-ACT-referrer-save`, `REFER-inbox-list-waiter-scope` (open PR #7461), D-055, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-inbox-saved-ask: in progress — DeepSeek V4.1 Flash · c2cc — 2026-12-31 — branch agent/queue/refer-inbox-saved-ask
- REFER-inbox-saved-ask: done — b8401e0138 — DeepSeek V4.1 Flash · c2cc — 2027-01-01 — branch agent/queue/refer-inbox-saved-ask. Red first on `f2ba73ed9` (tests added before the fix): 5 new tests failed (`inboxThreads.test.ts` returned no `saved` rows and never read scope=saved; `inboxGoal.test.tsx` showed no saved row or "Review the request" next step for a saved pending ask, reading "Nothing needs you right now."). Green after `b8401e0138`: `referringBundleSchema` parses `inboxSaved`; `fetchReferringRows` reads scope=new, completed and saved; `fetchReferringRowsWithVerdict` returns `saved` from the bundle's `inboxSaved`, or a direct `scope=saved` read when the section is absent (the early `access?inbox=1` bundle omits it) or null (failed section), never an empty list; `GoalInbox` merges fresh+completed+saved into `buildInboxThreads` (deduped by id, pending saved rows get the "New referral request" pill and `/conversation/:id?from=inbox`). Focused evidence: 6 inbox suites 89 tests pass (`inboxThreads`, `referringBundle`, `inboxPrefetch`, `inboxGoal`, `unifiedInbox`, `useStartedInboxVerdict`); `referrerHomeGoal` + `installPrompt` 86 tests and `myCompanyInbox` 13 files 118 tests pass; `pnpm check`, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with origin/main `1e94a8dbb5`. Bundle fixture shapes updated in `referringBundle.test.ts`, `inboxPrefetch.test.ts` and `unifiedInbox.test.tsx` to carry the server's `inboxSaved`. Live leg after deploy NOT yet verified: signed-in `/inbox` render and `/api/referrer/home-bundle` `inboxSaved` readback; unverified until recorded.
