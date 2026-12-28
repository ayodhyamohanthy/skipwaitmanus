# REFER-email-review-rules-decline-status: a successful rules decline on /email-review is reported as a failure

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9998.md) · `agent/queue/refer-email-review-rules-decline-status` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer who opens the private review link from the email and declines a rules request — either by naming the rule the seeker did not follow or by choosing a general decline — has actually closed the request and sent the seeker the rule line. The page then tells them it could not record the decision, and the one button it offers reloads a link the server has just consumed. That is the opposite of what happened (D-153), on a live surface (REFER-email-review-rules, D-893, released).

## Evidence (28 Dec 2026, origin/main `7239ec30e5`; code read and a local Vite dev server fixture probe at 390x844 and 1280x900, mocked API)

- **The rule.** D-517 (4): a request sent through a post with rules is the poster's to decide, and a decline ends it for the seeker with the named rule line (or "Not a fit for this role"). Plain requests keep D-021, where a decline is a private pass that reopens the request.
- **The server answers `declined` for a rules request.** `server/db.ts:3819-3826` (`oneClickReviewReferralRequest`): `if (hasAskRulesVersion(current.request.askRulesVersion)) { const declined = await declineRulesRequestTx(...); if (input.reviewLinkToken) { ...consumedAt... } return { ...declined, status: "declined" as const, companyDomain, declineReason, declineMessage: declined.line, jobSeekerId }; }`; the plain branch returns `status: "passed"` (`:3831`). `declineRulesRequestTx` (`:3777-3788`) writes `toStatus: "declined"`, `referrerMessage: line` and the seeker notification `The poster declined your request. ${line}`. The review-link decision route answers `{ status: result.status, declineReason: result.declineReason }` (`server/privateReferralRoutes.ts:2094`).
- **The client schema rejects it.** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:49-55` `ReviewDecisionSchema = z.object({ status: z.enum(["approved", "passed"]), declineReason, vouchBasis, replayed })`. `decide` (`:262-308`) parses at `:291`; `if (!response.ok || !parsed.success)` throws "This private review action could not be completed" (`:292-295`); the catch (`:303-307`) sets `decisionFailed`, the error and `state = "error"`. The error state (`:372-394`) shows `h1` "We could not record your decision" (`:376`), the alert, "If your decision went through, it's in My Company Inbox." (`:383`) and `Try again` calling `loadReview()` (`:386-388`) — a link the server consumed inside the rules-decline transaction. The success state (`:484-516`) says "Passed privately." and "This referral request remains open to other verified colleagues." (`:492`, `:499-501`), also false for a closed rules request.
- **The controls that reach it.** `:468` the rule-named declines (`PostRulesDeclineChoices onDecline={index => { void decide("declined", "role_not_a_fit", undefined, index); }}`) and `:470-478` the three general declines (`declineReason` `role_not_a_fit`, `cannot_support`, `timing`), which the server also routes through `declineRulesRequestTx` for a rules request.
- **Measured on the probe** (a rules request with one rule, "Meet every must-have in the job post", answered "check met"; `POST /api/referrer-review-links/tok123/decision` → 200 `{ status: "declined", declineReason: "role_not_a_fit" }`, the server's own shape):
  - at 390x844 and 1280x900, pressing `Didn't follow: Meet every must-have in the job post` (body `{ decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 0 }`): `h1` **"We could not record your decision"**, alert **"This private review action could not be completed"**, the note "If your decision went through, it's in My Company Inbox.", buttons `Try again` and `Open My Company Inbox`;
  - at 390x844, pressing `Decline - role not a fit` on the same rules request (body `{ decision: "declined", declineReason: "role_not_a_fit" }`): the same false-failure screen;
  - at 390x844, pressing `Try again` with the link now consumed (`GET` → 409 "This private review link is unavailable"): the heading stays "We could not record your decision" over the alert "This private review link is unavailable";
  - control, a plain request with the same `Decline - role not a fit` (POST → 200 `{ status: "passed" }`): "Passed privately." and "This referral request remains open to other verified colleagues.", no error;
  - `document.documentElement.scrollWidth` 390 at 390 and 1280 at 1280.
- **The rules test pins a mock the server never sends.** `GoalEmailReviewAction.rules.test.tsx:50,67` mocks `/decision` → `{ status: "passed", declineReason: "role_not_a_fit" }`; `goalEmailReview.test.tsx:187,193` is a plain request. No test feeds the real `{ status: "declined" }`.
- **Not covered** (28 Dec 2026, origin/main `7239ec30e5`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): no row, packet, decision or open PR names the `declined` status rejected by `ReviewDecisionSchema`. `REFER-email-review-rules` (D-893, row 1318) added the rules and the rule-named decline; `REFER-email-review-decision-error-title` (D-3101, row 3500) gave a failed decision its own heading; `REFER-email-review-deciding-state` (D-5600, PR #6632) is the in-flight state; the sibling wrong copy on `/conversation/:id`, `/referrer?request=<id>` and `/queue` is registered separately as `REFER-rules-decline-closed-copy`.

## What to build (`owns`)

`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`, `client/src/pages/goal/email-review/GoalEmailReviewAction.rules.test.tsx`, `client/src/pages/goal/email-review/goalEmailReview.test.tsx`, this packet and its row file.

- In `GoalEmailReviewAction.tsx`, add `"declined"` to `ReviewDecisionSchema`'s `status` enum (`:49-50`) and treat it as a successful decline outcome (a distinct `declined` state, or `passed` carrying whether the request was closed).
- The success screen (`:484-516`) for a `declined` response says the truthful closed outcome: the request is closed and the job seeker was told the rule the referrer named (or "Not a fit for this role"). It must not keep "This referral request remains open to other verified colleagues.". A `passed` response keeps today's "Passed privately." and open sentence.
- Keep the accept state, the `Try again` reload and the D-3101 `decisionFailed` heading for real failures unchanged.
- Red-first tests: `GoalEmailReviewAction.rules.test.tsx` mocks `/decision` with the real `{ status: "declined", declineReason: "role_not_a_fit" }` and asserts the success screen (no "We could not record your decision", no alert, the closed-request sentence, no "remains open") for both the rule-named choice and a general decline, keeping the request-body assertions (`declineRuleIndex: 1` and `null`); `goalEmailReview.test.tsx` keeps the plain `{ status: "passed" }` cases green.
- **Not in scope:** no server, API contract, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change; no edit to the conversation, claimed-review or queue surfaces (that is `REFER-rules-decline-closed-copy`).

## 10/10 precheck (D-437)

- **Truth (D-153):** a rules decline answers "Passed privately." with the closed-request sentence and no failure headline; a plain decline keeps the open-request sentence; a real failure keeps the D-3101 heading.
- **Any referrer, any device:** 390, 320 and 1280 on `/email-review/:linkToken` with a rules request and a plain request, and with a failed POST.
- **Accessibility and phone rules:** the existing success and error frames keep their layout and controls; no new control is added.
- **Empty, error, offline:** load failures, code-required step-up, the `Try again` reload and the consumed-link 409 keep today's states; only a successful `declined` response changes.

## Acceptance

- Red-first pins in `GoalEmailReviewAction.rules.test.tsx`: fail before (real `{ status: "declined" }` → error screen) and pass after (closed success screen; body unchanged); `goalEmailReview.test.tsx` stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/email-review/GoalEmailReviewAction.rules.test.tsx client/src/pages/goal/email-review/goalEmailReview.test.tsx` and required CI on the exact head pass.
- Readback at 390x844 and 1280x900 on `/email-review/:linkToken` with mocked answers in the server's shape: `{ status: "declined" }` shows the closed success screen; `{ status: "passed" }` shows today's open sentence; `{ status: "approved" }` is unchanged; 0 horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Status

- REFER-email-review-rules-decline-status: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 79ae — 2026-12-29 — branch agent/queue/refer-email-review-rules-decline-status
