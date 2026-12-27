# ASK-sent-coverage-invite: the waiting sent screen offers the personal link, not the company-coverage invitation it already holds

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1450.md) · `agent/queue/ask-sent-coverage-invite` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker sends a referral request to a company with no verified employee yet. The request is saved and waits for coverage, and the server also mints the company-coverage invitation that earns the D-473 reward the Share Hub promises ("Bring a verified employee at a company: earn 3 extra referral requests"). The sent screen — on `/ask` and in the explore ask drawer — says "Know someone at this company? Send them your private link." and offers only the one-time personal invite link. The company invitation that reaches any employee at that company, and that carries the advertised reward, is not offered there; it appears only later on `/requests`.

## Evidence (28 Dec 2026, main `d9a5f7e76`; code read; existing pins)

- **The send response already carries the code.** `server/db.ts:3513-3516` inserts a `companyCoverageInvitations` row for a non-fast-track waiting request (`!fastTrackLink && isWaiting`) and returns `coverageInviteCode: inviteCode`; the idempotent replay path reads the existing row and returns it too (`:3320`). `server/privateReferralRoutes.ts:1250` sends `{ ...withParsedJobFunction(result), ... }`; `withParsedJobFunction` adds only `jobFunction`, so the code reaches the client intact.
- **The client parser drops it.** `client/src/components/ask/askApi.ts:9-23` `sendAskResponseSchema` has no `coverageInviteCode`; `SentAsk` (`:30`) and `parseSentAsk` (`:32-36`) do not carry it. The route's own type declares it (`server/privateReferralRoutes.ts:147`), and the unrouted legacy page `client/src/pages/ReferralRequest.tsx:16,279,291-292` read it; the live goal path never has.
- **The sent view and offer carry only the personal link.** `client/src/pages/explore/AskDrawer.tsx:44-53` `AskSentView` ends at `waitingForCoverage`; `client/src/pages/explore/useAskComposer.tsx:1066-1076` builds `setSent({...})` from `created` without a code; `client/src/pages/explore/SentInviteOffer.tsx:13-32` renders `AskInviteSheet` only — "Invite someone you know", a link that "works once and expires in seven days" (`client/src/components/requests/AskInviteSheet.tsx:117,127,149,171`) and creates an `askInviteLinks` row, never a `companyCoverageInvitations` row. Both sent screens mount it: `client/src/pages/Ask.tsx:139` and `client/src/pages/explore/AskDrawer.tsx:257` (the drawer's `RequestShareSheet` at `:258` is the request-share link, not a company invitation).
- **The reward-bearing company invitation exists and shows on `/requests`.** `client/src/pages/MyRequests.tsx:145` renders `CoverageInviteSheet` when `waitingForInvite && request.coverageInviteCode` (projected by `GET /api/company-referrals/mine`, `server/privateReferralRoutes.ts:1760`, from `server/db.ts:2348-2353`). `CoverageInviteSheet` (`client/src/components/requests/CoverageInviteSheet.tsx:16-18,63,79-82`) builds `/referrer?company=<domain>&source=coverage&invite=<code>` and states the terms in `shared/supplyReward.ts:6-15`. `GoalShareHub.tsx:123-126` promises the same reward for company invitations, says "These rewards apply to company invitations, not the personal friend link below", and links only to `/requests`. Only a redeemed coverage invitation code creates the pending grant (`server/db.ts:2358-2402` and `:6309-6320`).
- **The D-1004 packet recorded the same drop.** `docs/plans/REFER-coverage-invite-sender.md:28` names the dropped `/ask` send-response code, the missing `AskSentView` field and `SentInviteOffer`'s `AskInviteSheet`-only offer; that row closed the sender on `/requests` only.
- **Existing pins.** `client/src/pages/explore/askPageSentInvite.test.tsx:71-90` and `client/src/pages/explore/askDrawer.invite.test.tsx:73-88` pin the private-link offer on a waiting request and no offer once the request reached employees; `client/src/components/requests/coverageInviteSheet.test.tsx` pins the coverage sheet's URL and terms. `client/src/components/ask/askApi.test.ts` covers `parseSentAsk`.
- **Nothing covers it.** Board rows under `docs/plans/rows/` on main `d9a5f7e76` and 119 open pull requests checked 28 Dec 2026 name none of the sent-screen coverage invitation.

## What to build (`owns`)

- **`client/src/components/ask/askApi.ts`** — add optional `coverageInviteCode` (string, trimmed; absent, null or blank becomes undefined) to `sendAskResponseSchema`, `SentAsk` and `parseSentAsk`. Older responses, covered requests and fast-track requests stay valid and carry no code.
- **`client/src/pages/explore/AskDrawer.tsx`** — add optional `coverageInviteCode?: string` to `AskSentView`; leave the existing sent copy, footer and `RequestShareSheet` unchanged.
- **`client/src/pages/explore/useAskComposer.tsx`** — pass `coverageInviteCode: created.coverageInviteCode` in `setSent()` (`:1066-1076`).
- **`client/src/pages/explore/SentInviteOffer.tsx`** — when `sent.coverageInviteCode` is present, render `CoverageInviteSheet` (lazy-loaded the way `MyRequests.tsx:20` does) beside the existing private one-time link and `AskInviteSheet`, with copy that names the two actions distinctly: the one-time personal link for someone you know, and the company invitation that reaches any verified employee at {company} and carries the reward terms (3 extra referral requests once they make a first decision; once per company, up to 3 companies a month; 90 days; non-refundable; no cash value; employees choose whether to help). Reuse the response's own code; mint nothing, call no new endpoint. A waiting request without a code (or a covered or fast-track request) renders no coverage action.
- **`client/src/components/ask/askApi.test.ts`** — red-first parser pins: a waiting response with a code keeps the trimmed code; missing, null or blank code yields undefined; a covered response carries none.
- **`client/src/pages/explore/askDrawer.invite.test.tsx`** and **`client/src/pages/explore/askPageSentInvite.test.tsx`** — red-first pins on both surfaces: a waiting send whose response includes `coverageInviteCode` renders the company-coverage action ("Invite a colleague at …") beside "Invite someone you know", its link is `/referrer?company=<encoded domain>&source=coverage&invite=<encoded code>`, and the existing private-link pins stay green; a waiting send without a code renders no coverage action; a covered send renders neither.
- **`docs/plans/ASK-sent-coverage-invite.md`** and its row file **`docs/plans/rows/1671-ASK-sent-coverage-invite.json`** — row state only.

**Not in scope:** no server, response-shape, route, schema, migration, switch, environment key, dependency, price, money/credit, supply-reward, ask-invite, `RequestShareSheet`, `/requests` page, login-rule, identity, privacy, legal-text or ranking-order change; `AskInviteSheet` copy stays unchanged.

## 10/10 precheck (D-437)

- **Any seeker, any device, both sent surfaces:** right after a waiting send, a seeker on `/ask` or in the ask drawer sees both ways to bring an employee — the one-time personal link and the company invitation — and each sheet states what it does and what it earns.
- **Truth (D-153):** the reward terms are the live `SUPPLY_REWARD_RULES` terms and the company invite is the server's own link; no code is shown when the server sent none.
- **Privacy and safety:** the code is the request owner's own; it is rendered only in `data-clarity-mask="true"` fields as the existing sheet does; no new API call, storage, log or analytics field.
- **Empty, error, offline:** a missing/malformed code hides the coverage action and leaves the existing sent screen and private-link flow unchanged; a covered or fast-track send shows neither invite action.

## Acceptance

- Red-first tests in `client/src/components/ask/askApi.test.ts`, `client/src/pages/explore/askDrawer.invite.test.tsx` and `client/src/pages/explore/askPageSentInvite.test.tsx` fail before the change and pass after; the existing pins in those files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused `pnpm vitest run` set, `pnpm build` and required CI on the exact head pass (D-082).
- No server, response-shape, route, schema, migration, switch, environment key, dependency, price, money/credit, supply-reward, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `d9a5f7e76`: `server/db.ts:2348-2353,2358-2402,3320,3513-3516`; `server/privateReferralRoutes.ts:147,1250,1760`; `client/src/components/ask/askApi.ts:9-36`; `client/src/pages/explore/AskDrawer.tsx:44-53,257-258`; `client/src/pages/explore/useAskComposer.tsx:226-232,1066-1076`; `client/src/pages/explore/SentInviteOffer.tsx:13-32`; `client/src/pages/Ask.tsx:139`; `client/src/pages/MyRequests.tsx:20,145`; `client/src/components/requests/AskInviteSheet.tsx:117,127,149,171`; `client/src/components/requests/CoverageInviteSheet.tsx:16-18,63,79-82`; `client/src/pages/goal/seeker-small/GoalShareHub.tsx:123-126`; `shared/supplyReward.ts:6-15`.
- Tests: `client/src/components/ask/askApi.test.ts`; `client/src/pages/explore/askDrawer.invite.test.tsx:73-88`; `client/src/pages/explore/askPageSentInvite.test.tsx:71-90`; `client/src/components/requests/coverageInviteSheet.test.tsx`.
- D-064, D-473, D-1004, D-429, D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- ASK-sent-coverage-invite: todo — registered by CEO review (D-085, D-515 stand-in, referrer supply focus: companies seekers ask for most — D-064), 28 Dec 2026, main `d9a5f7e76`.
