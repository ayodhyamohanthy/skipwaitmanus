# REFER-email-review-decline-notice: the seeker email after a rules decline from `/email-review/:linkToken` says the request is still open (D-517 (4), D-9998)

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000.md) · `agent/queue/refer-email-review-decline-notice` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker asked for a referral through a post with rules. The poster declines from the review email link (`/email-review/:linkToken`), naming the rule the seeker did not follow. The server closes the request and writes the seeker's in-app notice `The poster declined your request. <rule line>` (`server/db.ts:3788`), and the page tells the referrer the request is closed and the seeker was told the rule (`GoalEmailReviewAction.tsx:516-519`). The email the seeker receives instead says **"Your request at acme.com remains visible to other verified employees."** — the request is closed, and the rule line is not in the email. The dashboard one-click route beside it already sends the right sentence (`server/privateReferralRoutes.ts:2050-2052`); the email-review decision route never got that branch (`:2097-2098`).

## Evidence (29 Dec 2026, origin/main `0a090fef7e`; code read and a scratch supertest of the real route)

- **The rule.** D-517 (4): a request through a post with rules is the poster's to decide; "Decline may name the rule not followed, and the seeker sees it." `declineRulesRequestTx` (`server/db.ts:3777-3790`) closes it (`toStatus: "declined"`), stores the line, and notifies the seeker `The poster declined your request. ${line}` (`:3788`). `oneClickReviewReferralRequest` returns `status: "declined"` with `declineMessage: declined.line` for a rules request (`server/db.ts:3822-3828`).
- **The dashboard route has the branch.** `POST /api/company-referrals/:requestId/one-click-review` (`server/privateReferralRoutes.ts:2048-2053`): `const rulesDeclined = decision === "declined" && result.declineMessage !== undefined;` (`:2050`), used in the in-app line (`:2051`) and the email (`:2052`, `The poster declined your request at <strong>…</strong>. ${escapeHtml(result.declineMessage ?? "")}`).
- **The email-review route does not.** `POST /api/referrer-review-links/:linkToken/decision` (`server/privateReferralRoutes.ts:2079-2101`) calls the same `oneClickReviewReferralRequest` (`:2094`) and then:
  - `:2097` in-app: `The employee can't help right now(…). Your request stays active for other employees.` — gated by `result.revision === undefined`, which the real database never returns (`transitionReferralRequestTx` returns `revision`, `server/db.ts:5813`), so it is latent today;
  - `:2098` email: `!result.replayed && result.jobSeekerId` fires on every real decline and falls through to `<p>Your request at <strong>${companyDomain}</strong> remains visible to other verified employees.</p>`;
  - `:2099` response: `{ status, declineReason }`, no `declineMessage` (no client reads it; leave it unchanged).
- **Measured (scratch supertest against `registerPrivateReferralRoutes` on main `0a090fef7e`; `resolveReferrerReviewEmailLink` → `{ requestId: 81 }`; `oneClickReviewReferralRequest` → `{ status: "declined", companyDomain: "acme.com", declineReason: "role_not_a_fit", declineMessage: "Didn't follow: Meet every must-have in the job post", jobSeekerId: 1, revision: 5, replayed: false }`):** POST `/api/referrer-review-links/<token>/decision` `{ decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 0 }` → HTTP `200` `{"status":"declined","declineReason":"role_not_a_fit"}`, one email sent: subject `Update on your referral request — acme.com`, html `<p>Your request at <strong>acme.com</strong> remains visible to other verified employees.</p>`, no in-app notice from the route.
- **The path is live.** The review email is sent when a new request asks for review (`dispatchReferralReviewDeliveries`, `server/_core/index.ts:465,595`), and the email-review page posts both the rule-named and general declines to this route with `declineRuleIndex` (`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:272-287`).
- **Not covered:** `REFER-email-review-rules` (D-893), `REFER-email-review-rules-decline-status` (D-9980), `REFER-rules-decline-closed-copy` (D-9997) own client files and do not touch this route's email or in-app line; open PRs #6521 and #6473 touch `server/privateReferralRoutes.ts` elsewhere.

## What to build (`owns`)

`server/privateReferralRoutes.ts`, `server/referrerOneClickReview.test.ts`, this packet and its row file.

- **`server/privateReferralRoutes.ts`** — in `POST /api/referrer-review-links/:linkToken/decision` (around `:2094-2099`), add `const rulesDeclined = decision === "declined" && result.declineMessage !== undefined;` and:
  - on `:2097`, when `rulesDeclined`, the in-app body is `The poster declined your request. ${result.declineMessage}` (keep the `result.revision === undefined` gate and the approved / plain-pass branches unchanged);
  - on `:2098`, when `rulesDeclined`, the email html is `<p>The poster declined your request at <strong>${escapeHtml(result.companyDomain)}</strong>. ${escapeHtml(result.declineMessage ?? "")}</p>` (keep the approved, `result.reopened` and plain-pass branches unchanged);
  - leave the response body at `:2099` and every other route in the file untouched.
- **`server/referrerOneClickReview.test.ts`** — red-first cases in the existing email harness (`:101-135`): a rules decline through `/api/referrer-review-links/:token/decision` with the real declared shape asserts one email to the seeker that contains `The poster declined your request`, the company and the rule line, and does NOT contain `remains visible to other verified employees`; a plain decline through the same route (`status: "passed"`) keeps `remains visible to other verified employees`; the existing dashboard one-click assertions stay green.
- **Not in scope:** no change to `declineRulesRequestTx`, the transaction's own in-app notification, the rules, request routing, the review page, the dashboard one-click route, `/queue`, `/conversation`, `/emails`, any API contract, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** after the fix the seeker email states exactly what `declineRulesRequestTx` did — the poster declined, the request is closed, the rule the poster named — in the same words the dashboard one-click email already uses.
- **Both roles told the same thing:** the referrer's page (`GoalEmailReviewAction.tsx:516-519`), the seeker's in-app notice (`server/db.ts:3788`) and the seeker's email now agree.
- **No overstatement:** no promise of another colleague taking the request, no invented timer, no name of the referrer.
- **Red first:** the new assertion fails on `0a090fef7e` (the recorded body has no rule line and does carry "remains visible") and passes after.

## Acceptance

- The new assertions fail on origin/main `0a090fef7e` and pass after the edit; `server/referrerOneClickReview.test.ts` and its neighbouring `server/referrerReview*.test.ts`, `server/statusNotifications.test.ts`, `pnpm check` pass; required CI green on the exact head (D-082).
- A decline of a rules request from the email review link sends the seeker one email naming the rule and not the open-request sentence; a plain decline still sends the open-request sentence.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- D-517 (4), D-9998, D-9997, D-153, D-437, D-434, D-200, D-085, D-515.
- `server/privateReferralRoutes.ts:2050-2053,2079-2101`; `server/db.ts:3777-3790,3822-3828,5813`; `server/_core/index.ts:465,595`; `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:272-287,513-517`; `server/referrerOneClickReview.test.ts:101-135`; origin/main `0a090fef7e`, 29 Dec 2026.

## Status

- REFER-email-review-decline-notice: registered — GPT-6 Astra · f4ce — 2026-12-29 — branch docs/ceo-review-refer-email-review-decline-notice-20261229
- REFER-email-review-decline-notice: done — a96f2193c — verified 2026-12-29 (verification re-sync, D-986) by DeepSeek v4.1 Flash · ba6b — PR #6851 on agent/queue/refer-email-review-decline-notice merged as `a96f2193c342273681726184f7e04bdc1080b6a0` (2026-12-29T15:22:23Z), an ancestor of `origin/main` and of live API commitSha `8db69ddd45defef0150514f588a55a57a69c57ed` (Deploy API run 52558385278 success; deploy job success). Merged tree: `server/privateReferralRoutes.ts:2097-2100` adds `const rulesDeclined = decision === "declined" && result.declineMessage !== undefined` and uses it for the in-app line (`:2099`) and email (`:2100`), leaving the response body, the revision gate and every other route unchanged; `server/referrerOneClickReview.test.ts:127` asserts one email containing `The poster declined your request`, `acme.com` and the rule line and not `remains visible to other verified employees`, and keeps that sentence for a plain decline. Verified on merged main: focused vitest 5 files / 31 tests pass (`referrerOneClickReview`, `statusNotifications`, `referrerReviewEmail`, `referrerReviewLinkEvidence`, `referrerReviewRules`); PR #6851 statusCheckRollup has 20 checks and no failure. Live email send was not executed in this session (no sandbox session); the route behaviour is proven by the merged route test and live API serves the merge.
