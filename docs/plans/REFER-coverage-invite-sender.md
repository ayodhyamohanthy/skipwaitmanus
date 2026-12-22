# REFER-coverage-invite-sender

The live seeker flow has no company-coverage invitation to send. The Share Hub promises 3 extra referral requests for bringing a verified employee, and links to `/requests`, but `/requests` offers only the private ask invite. The only client that has ever read a company-coverage invite code is the unrouted `ReferralRequest` page.

## Fields

| Field | Value |
|---|---|
| Task | `REFER-coverage-invite-sender` |
| Tier | 2 |
| Lane | `refer-coverage-invite-sender` |
| Branch | `agent/queue/refer-coverage-invite-sender` |
| Packet | `docs/plans/REFER-coverage-invite-sender.md` |
| Task file | `docs/plans/tasks/1341-REFER-coverage-invite-sender.json` |
| Decision | D-1004 |
| Depends on | none |
| Priority | normal |
| Synced to | D-1004 |

## Why

The live Share Hub section promises a reward that no live button can start. Read on main `cb046f186` on 21 Dec 2026:

- `client/src/pages/goal/seeker-small/GoalShareHub.tsx:122-126` (with `SUPPLY_REWARD_V2_ENABLED = true` in `shared/supplyReward.ts:6`) says "Bring a verified employee at a company: earn 3 extra referral requests once they make their first decision (once per company, up to 3 companies a month; valid 90 days, non-refundable)" and "These rewards apply to company invitations, not the personal friend link below." Its only action is a link to `/requests` labelled "Invite an employee from a waiting request".
- A waiting request already has a company-coverage invitation. `server/db.ts:3349` inserts a `companyCoverageInvitations` row when a non-fast-track request waits for coverage and `:3352` returns its `coverageInviteCode`. `server/db.ts:2219` even exports `createCompanyCoverageInvitation`, but nothing calls it.
- No live surface can send that invitation. The only client that reads `coverageInviteCode` or appends `&invite=<code>` is `client/src/pages/ReferralRequest.tsx:16,279,291-292`. That page is dead: `/request` redirects to `/ask` (`client/src/App.tsx:198-200`) and no module imports `ReferralRequest`. Its copy is also stale ("1 credit used"; "you and I each receive one referral credit") and would contradict D-473 and D-055 if revived.
- `/api/company-referrals/mine` (`server/privateReferralRoutes.ts:1561-1606`) does not project the code, and `listJobSeekerCompanyReferrals` (`server/db.ts:4214-4216`) does not select it. The client request schema (`client/src/components/requests/requestsApi.ts:43-59`) has no field for it.
- The `/ask` send response also drops the code: `sendAskResponseSchema` and `parseSentAsk` (`client/src/components/ask/askApi.ts:9-17,32-36`) do not keep `coverageInviteCode`, `AskSentView` (`client/src/components/ask/AskDrawer.tsx:46-54`) has no field for it, and `SentInviteOffer` (`client/src/pages/explore/SentInviteOffer.tsx:13-30`) offers only `AskInviteSheet`. `AskInviteSheet` creates `askInviteLinks` rows served at `/r/:token`; it never creates or completes a `companyCoverageInvitations` row. `/requests` waiting rows use the same `AskInviteSheet` (`client/src/pages/MyRequests.tsx:12,120,139-140`).
- The D-473 pending grant is created only inside `completeWorkEmailOtpEnrollment` (`server/db.ts:2259`) and `fulfillCompanyCoverageInvitation` (`server/db.ts:6094`), both of which require the coverage invitation code. Since no live client can carry the code, the promised grant is unreachable through the advertised path. A seeker who follows the Share Hub to `/requests` can bring a verified colleague with the ask link, but that path never creates the pending grant.
- Other waiting surfaces do not close the gap. Skippy's create result has no code (`server/skippieSeeker.ts:41,451-456`) and its waiting completion links to `/requests` (`client/src/pages/goal/skippy/GoalSkippy.tsx:568-576`). The warm-paths share message omits the invite code (`client/src/pages/goal/warm-paths/warmPathsData.ts:56-58`). `/requests` is still the place the Share Hub and Skippy both send the seeker.
- The nearby rows fix the landing page for an incoming invite, not the sender: D-990 (`REFER-coverage-invite-goal-otp`), D-1002 (`REFER-coverage-invite-signed-in`), D-956 (`REFER-coverage-invite-domain-family`) and D-855 (`REFER-coverage-invite-claim`). `FLYWHEEL-supply-reward` and `FLYWHEEL-supply-ui` built and switched on the grant, the terms and the Share Hub summary. No other row or pull request adds a live sender (checked 21 Dec 2026: #4230, #4302, #4303 (now merged as the D-1002 registration), #4274, #4301, #4235 and #4306).

This breaks a concrete advertised reward on D-064's main supply loop: the seeker is told a company invitation earns 3 referral requests, but the only live invite is the non-rewarding ask link. The fix uses the invitation row the request already has; it does not reopen D-473 or D-055.

## What to build

Owns: `server/db.ts`, `server/privateReferralRoutes.ts`, `server/_core/index.ts` if a dependency is wired, `server/coverageInviteMine.test.ts`, `client/src/components/requests/requestsApi.ts`, `client/src/components/requests/CoverageInviteSheet.tsx`, `client/src/components/requests/coverageInviteSheet.test.tsx`, `client/src/pages/MyRequests.tsx`, `client/src/pages/myRequests.invite.test.tsx`, this packet, its task file and `docs/plans/assignments.json`.

1. **Server: return the seeker's own live code on the existing list.** In the `GET /api/company-referrals/mine` handler (`server/privateReferralRoutes.ts:1561`), attach `coverageInviteCode` to a listed row only when all of these hold: the row belongs to the caller, `status === "pending"`, `waitingForCoverage` is true, `referrerId` is null, and an active `companyCoverageInvitations` row exists for that `referralRequestId` and `inviterUserId`. Use an owner-scoped lookup keyed by the caller and the request ids, with the same dependency seam as the existing `listAskInvitesForRequests` projection. Do not create an invitation; the waiting-request insert already did. Do not return a code for a covered, non-waiting, withdrawn, expired or other user's request. Do not include the code in logs, analytics, audit metadata, notifications or any other response.
2. **Client type.** Add an optional `coverageInviteCode` string to the request schema and type in `client/src/components/requests/requestsApi.ts:43-59`. Older responses without the field stay valid.
3. **Client action.** On `/requests`, give each eligible waiting row a clearly labelled company-invitation action in a new `CoverageInviteSheet` (same dialog, copy and native-share patterns as `AskInviteSheet`): a control such as **Invite a colleague at {company}** that builds `${window.location.origin}/referrer?company=<encodeURIComponent(companyDomain)>&source=coverage&invite=<encodeURIComponent(coverageInviteCode)>`. It offers Copy link (and native share where available) and shows the target company in the dialog. Hide it when there is no code. This must be a separate action from the existing `AskInviteSheet` and `RequestShareSheet`; keep both of those controls working unchanged.
4. **Truthful copy.** Mirror the reward terms already on `GoalShareHub.tsx:122-126`: bringing a verified employee earns 3 extra referral requests once they make their first decision, once per company, up to 3 companies a month; valid 90 days, non-refundable; no cash value; employees choose whether to help and are never paid to refer. The share message must not claim the colleague is paid, that the reward is cash, or that both people get 3 requests. Use "referral"/"referral request" as the public nouns, not "credit" or "ask" (D-180). Do not reuse `ReferralRequest.tsx:292`'s "you and I each receive one referral credit" or the old credit wording (D-086). Keep the hat tip to following the employer's referral policy if the copy already uses it.
5. **Tests, red first.**
   - Server: a route-level or dependency-level test that the caller's waiting request gets its active code, while a covered request, a non-waiting request and another user's request never get a code; no code is minted and no invitation status changes. Add it as `server/coverageInviteMine.test.ts` (or the nearest existing mine-payload test), using the route's dependency seam.
   - Client: extend `client/src/pages/myRequests.invite.test.tsx` and add `client/src/components/requests/coverageInviteSheet.test.tsx` for a waiting row with a code (the action appears, the built link carries the encoded code, copy works, the stated terms are present), a row without a code (the action is absent), and the existing ask-invite and request-share actions still appear. Assert the visible copy never says "credit", "you and I each receive", "cash", or that the colleague is paid to refer.
   - Keep existing tests green. Do not weaken the existing `AskInviteSheet` tests or add a fixture that hides the missing-code case.
6. **Docs.** Keep this packet's Status current and the task file's note/syncedTo. If the actual route shape changes from the text above, update this packet in the same pull request. No other markdown claims a live sender, so do not rewrite D-064, D-473, D-055 or the frozen supply strategy.

## Never

- Do not revive or route `client/src/pages/ReferralRequest.tsx`, and do not copy its credit wording.
- Do not create a new coverage invitation on every page read or share; use the active row the waiting request already has. Do not mint duplicates through the unused `createCompanyCoverageInvitation` helper.
- Do not show the code to anyone except the request owner, or put it in logs, analytics, audit metadata, notifications, referrer payloads or another API response.
- Do not change the D-473 reward amount, monthly cap, expiry, spend order, pending/unlock rule or D-055 (referrers still receive zero). Do not broaden the reward contract to `askInviteLinks` in this row; D-473 and D-055 are frozen.
- Do not change the Share Hub copy, the supply switch, the ask invite flow or any price, legal, privacy, sign-in or ranking rule.
- Do not send email or automated messages from this row; this is a seeker-side copy/share action.

## Unchanged

No schema, migration, route, switch, environment key, dependency, provider, price, money/cash, payment, login, identity, privacy, legal-text or ranking-order change. The only API change is one optional owner-scoped field on the existing `GET /api/company-referrals/mine` response; no new endpoint. The existing ask invite, personal friend link, coverage-invite landing pages and D-473 grant machinery keep their behaviour.

## Status

- 21 Dec 2026: registered Tier 2 at D-1004 from CEO review on main `cb046f186`. Not started. Landed and PR checks above; no other sender row or PR exists.
- REFER-coverage-invite-sender: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/refer-coverage-invite-sender.
