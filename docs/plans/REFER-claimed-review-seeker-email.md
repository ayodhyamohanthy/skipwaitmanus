# REFER-claimed-review-seeker-email: a referrer's decision on the `/referrer?request=<id>` email landing emails the seeker like the other decision paths

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000.md) · `agent/queue/refer-claimed-review-seeker-email` · no dependencies.

**Human:** a verified employee gets "A referral request is waiting for you", taps the link (it lands on `/referrer?request=<id>` after sign-in), reads the request and taps Approve referral or Decline respectfully. The seeker has just been emailed "Your referral request was claimed — <company>" when the page claimed the request, and then hears nothing: the accept or pass on that page writes only an in-app notice, while the same decision from the queue, the thread or the email review link emails them "Your referral was accepted — <company>" or "Update on your referral request — <company>". A seeker waiting on the answer from the request email the referrer was sent has no email telling them it arrived.

## Evidence

The full evidence is in the decision, recorded on origin/main `b029f94a6e` (31 Dec 2026):
- `shared/referrerRequestEmail.ts:51-72` — `referrerRequestEmailLink` sends `/refer?company=<company>&request=<id>&role=...`; the message (`:74-108`) says "Open your referrer page to accept or pass".
- `shared/referDoorArrival.ts:87-90` — the arrival returnTo is `/referrer?request=<n>`; `client/src/pages/goal/referrer/GoalReferrer.tsx:505-521` claims the pending request on arrival.
- `server/privateReferralRoutes.ts:2324-2335` — the claim route emails the seeker "Your referral request was claimed — <company>" (`:2333`).
- `client/src/pages/goal/referrer/GoalReferrer.tsx:536-546` — `decide` posts to `/api/company-referrals/${id}/review` (`:540`).
- `server/privateReferralRoutes.ts:2037-2054` — the `/review` route answers `res.json(result)` and calls neither `notifyInApp` nor `notifyEmail` (helpers at `:408-412`).
- `server/db.ts:5972-6009` — `reviewReferralRequest` writes the in-app notification only (approve `:6009`, decline through `passReferralRequestTx` `:3899-3902` with `passSeekerNotice` `shared/alertCopy.ts:132`); `transitionReferralRequestTx` inserts the `notifications` row only (`server/db.ts:5941-5949`).
- `server/privateReferralRoutes.ts:2056-2075` (`/one-click-review`, `notifyInApp` + `notifyEmail` at `:2073-2074`) and `:2101-2123` (email review link, same at `:2121-2122`) send the seeker email for approve, rules decline, reopened pass and plain pass.
- Tests today: `server/statusNotifications.test.ts:55-66` pins the claim email and `:69-103` the one-click approve and decline emails; `server/privateReferralRoutes.review.test.ts:35-86` has no notification or email case for `/review`.
- Not covered: rows 1377, 1639, 1621, 1576, 1078, 1323, 2100000000; open PRs #7463 (`REFER-handoff-freshness`) and all others checked; open PRs on `server/privateReferralRoutes.ts` are #7462 (line 291 comment) and #6473 (lines 69, 665), neither near `:2037-2075`.

## What to do (`owns`)

`server/privateReferralRoutes.ts`, `server/db.ts`, `server/statusNotifications.test.ts`, `server/privateReferralRoutes.review.test.ts`, this packet and its row file.

1. **Send the sibling emails from `/review`.**
   - Have `reviewReferralRequest` (`server/db.ts:5972-6009`) return the facts the sibling paths return for the notice: `jobSeekerId`, `companyDomain`, the existing `status`/`replayed`/`reopened`, and `declineMessage` for a rules decline (it already comes from `declineRulesRequestTx`).
   - In `server/privateReferralRoutes.ts:2037-2054`, after a non-replayed result call the same `notifyInApp` + `notifyEmail` pair with the same four branches the one-click route sends at `:2073-2074`: approved "Your referral was accepted — <company>"; rules decline "Update on your referral request — <company>" naming the poster's `declineMessage`; reopened pass `PASS_REOPENED_EMAIL_LINE`; plain pass "Your request at <company> remains visible to other verified employees." Keep the existing `record(...)` call.
   - Strip `jobSeekerId`, `companyDomain`, `declineMessage` and `reopened` from the HTTP response before `res.json(result)` so the client contract and D-019(e) stay unchanged; keep `status`, `revision`, `replayed`, `vouchBasis` as they are.
   - Never create, delete or edit a request, wish or referral row; this is the route's existing decision plus the missed notice.
2. **Red-first tests.** `server/statusNotifications.test.ts`: approve, plain pass, rules decline and reopened pass through `POST /api/company-referrals/:requestId/review` each send one email with the sibling subjects/bodies (rules decline names the poster's line, plain pass says the request remains visible) and the in-app notice; a replayed result sends no second email; the response body carries no `jobSeekerId`/`companyDomain`; an email dep failure stays isolated (the route still answers 200). `server/privateReferralRoutes.review.test.ts` keeps its confirmation cases green.
3. **Validate.** `pnpm check`, the affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`. No live dispatch is needed: the route is exercised by the route tests with a fake mail dep, and one-click already proves the mail path in production.

**Not in scope:**
- Any change to the one-click route, the email review link route, the claim route, `GoalReferrer.tsx`/`ClaimedReview.tsx` copy or layout, `passReferralRequestTx` wording, or the in-app notifications.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening `REFER-claimed-review-*` rows; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** after an accept or pass from the request-email landing the seeker gets the same email the queue and email-link paths send; the seeker is told what happened in plain words.
- **Privacy and consent:** the email carries only the company and the sibling wording; no name, email or account id is added to the response or email.
- **No surprise:** replayed decisions send nothing twice; the HTTP response and the referrer's screen are unchanged.

## Acceptance

- Red-first tests in `server/statusNotifications.test.ts` cover approve, plain pass, rules decline, reopened pass, replay and response shape on `/review`, and `server/privateReferralRoutes.review.test.ts` stays green.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- REFER-claimed-review-seeker-email: done — 55b77d3625 — DeepSeek V4.1 Flash 1214 · 7b07 — 2026-12-31 — row marked done on the landed report after the verification re-sync above; PR #7620 merged as 55b77d3625 and the packet names no live dispatch leg (the live API deploy of main follows the CI queue).
- REFER-claimed-review-seeker-email: VERIFY (D-986) — DeepSeek V4.1 Flash 1214 · 7b07 — 2026-12-31 — branch agent/architect/refer-claimed-review-seeker-email (claim 98fc6a0f08, origin/main 71e278adab): PR #7620 (head cd265cbf41, exact-head CI run 52983104715 success) merged as 55b77d3625; server/statusNotifications.test.ts 11/11 and server/privateReferralRoutes.review.test.ts 8/8 pass on main; `/review` sends notifyInApp + notifyEmail for approve, plain pass, rules decline and reopened pass and strips jobSeekerId/companyDomain/declineMessage/reopened (server/privateReferralRoutes.ts:2052-2060, server/db.ts:5998-6016); `pnpm check`, design-token-audit, lint-deploy-migrations and check-deploy-triggers pass; live POST /api/company-referrals/1/review signed out answers 401 "Sign in to review a private request". Remaining leg: the live API commit e21370c0dd predates merge 55b77d3625 (API deploy pending on the main CI queue), so the change is not live yet; row stays todo, branch moved to agent/queue/refer-claimed-review-seeker-email-20261231 (D-1209).
- REFER-claimed-review-seeker-email: in progress — DeepSeek · 5324 — 2026-12-31 — branch agent/queue/refer-claimed-review-seeker-email
