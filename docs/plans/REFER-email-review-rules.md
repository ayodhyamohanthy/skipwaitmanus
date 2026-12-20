# REFER-email-review-rules: a rules request opened from the review email shows no rules or answers and offers no rule-named decline

| Field | Value |
|---|---|
| Task / tier | `REFER-email-review-rules` / Tier 2 |
| Lane / branch | `refer-email-review-rules` / `agent/queue/refer-email-review-rules` |
| Packet | `docs/plans/REFER-email-review-rules.md` |
| Checked | main `2dc4e3301`, D-893 |
| Depends on | none |

## Why

D-517 (4): "Decline may name the rule not followed, and the seeker sees it." A rules request goes
to the poster alone (`posterKeepsRequest`, `server/db.ts:3154,3216,3223`), and the poster's review
email links to `/email-review/:linkToken` (`server/referralReviewDispatch.ts:39`). The queue detail
pane and, since D-886, the conversation page show the poster's rules beside the seeker's answers
and offer the rule-named decline choices (`client/src/pages/MyCompanyInbox.tsx:572,611`;
`client/src/pages/conversation/ReferrerConversation.tsx:243,312,358`). The email-review page — the
poster's own review link — shows only the role, company, note and locked file count, and offers
only the three fixed decline reasons.

- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:33-39` — `ReviewReadySchema` reads
  `review: { ready, decisions, ask }` with `ask: referrerReviewAskSummarySchema.optional()`; no
  rules or answers.
- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:357-378` — the ask summary renders
  Role, Company, Note and Files only.
- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:227-245` — `decide` posts
  `{ decision, ethicsConfirmed?, vouchBasis?, declineReason? }`; no `declineRuleIndex`.
- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:407-415` — the three decline
  buttons call `decide("declined", "role_not_a_fit" | "cannot_support" | "timing")`.
- `shared/referrerAskView.ts:61-66` — `referrerReviewAskSummarySchema` is a strict object of
  `roleTitle`, `companyDomain`, `note`, `lockedFileCount`; it cannot carry rules.
- `server/referrerAskView.ts:117-125` — `buildReferrerReviewAskSummary` builds only that summary.
- `server/db.ts:3396-3418` — `resolveReferrerReviewEmailLink` returns `{ requestId, ask }` from
  that summary; no rules.
- `server/privateReferralRoutes.ts:1820-1837` — `GET /api/referrer-review-links/:linkToken`
  answers `{ review: { ready: true, decisions: [...], ask } }`; no rules.
- `server/privateReferralRoutes.ts:1839-1856` — `POST /api/referrer-review-links/:linkToken/decision`
  already accepts `declineRuleIndex` (line 1851) and passes it to `oneClickReviewReferralRequest`.
- `server/db.ts:3450-3485` — `oneClickReviewReferralRequest` for a rules request calls
  `declineRulesRequestTx` with `declineRuleIndex` (line 3480) and writes the rule-named decline
  line; with no index it falls back to the generic "not a fit" line.
- `server/db.ts:2456-2465` — `readPostRulesFacts` already reads the poster's rules and the
  seeker's answers for a request.
- `server/db.ts:3223-3228` — a rules request notifies the poster with "A Job Seeker answered your
  post's rules…" and writes the poster's review grant (`writeReviewGrantTx`, `:3246`), so the
  poster's review email carries `/email-review/:linkToken`.

What a referrer hits: the poster opens the review email for a rules request; `/email-review/:linkToken`
shows the role, company, note and locked file count but not the poster's rules or the seeker's
answers, and the three decline buttons cannot name the rule the seeker did not follow. The queue
and conversation pages show both.

No open row or pull request covers it: `REFER-conversation-rules` (D-886, merged #4018) is the
conversation page; the email-review page is a separate surface. The RULES rows are done; no open
PR names `/email-review` or `GoalEmailReviewAction` (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`shared/referrerAskView.ts`**: add a strict `referrerReviewRulesSchema` (`rules`,
  `ruleAnswers`, `rulesStillMatch`) beside the existing strict ask summary; keep the existing
  allow-list fields and never add seeker identity or file names.
- **`server/referrerAskView.ts`**: a sibling builder (or an optional field on
  `buildReferrerReviewAskSummary`) that returns the rules facts from `readPostRulesFacts` for a
  rules request and nothing for a plain one.
- **`server/db.ts`**: `resolveReferrerReviewEmailLink` returns the rules facts beside `ask` (same
  `readPostRulesFacts` helper as the preview); no change to `oneClickReviewReferralRequest` (it
  already accepts `declineRuleIndex`).
- **`server/privateReferralRoutes.ts`**: `GET /api/referrer-review-links/:linkToken` includes the
  rules facts in the review payload (strict parse); the POST route already accepts
  `declineRuleIndex`.
- **`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`**: parse the rules facts on
  `ReviewReadySchema`; render `PostRulesReview` with the rules, answers and `rulesStillMatch`;
  render `PostRulesDeclineChoices` above the general decline buttons and send `declineRuleIndex`
  in the decision body; keep the general decline buttons for plain requests.
- **`client/src/test/goalPagesBoundary.test.ts`**: confirm the
  `components/opportunities/PostRulesReview.tsx` goal-styled entry added by
  `REFER-conversation-rules` covers this page too.
- **Tests** (red first): `client/src/pages/goal/email-review/GoalEmailReviewAction.rules.test.tsx`
  (a rules request shows the rules and answers and the rule-named decline sends
  `declineRuleIndex`; a plain request renders no rules block and keeps the three fixed declines)
  and a server test proving the review-link payload carries the rules facts for a rules request
  and not for a plain one.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every other email-review behavior, copy, privacy rule and the queue/conversation rules UI
unchanged. No schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer:** a rules request opened from the review email shows the poster's rules beside
  the seeker's answers, and the decline flow offers the rule-named choices, matching the queue
  and conversation pages.
- **Truth:** the rules and answers are the server's own facts (`readPostRulesFacts`); the decline
  line is the server's own rule-named message.
- **Privacy:** no seeker identity before acceptance; the rules block shows only the poster's own
  rules and the seeker's answers; the strict summary still carries no name or file names.
- **Failure stays honest:** a preview without rules renders no rules block; a failed decline shows
  the server's plain error.
- **No new cost or risk:** one existing request field and the same components the queue and
  conversation use.

## Acceptance

- Red-first tests; affected email-review, rules and boundary suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, a signed-in poster opens a rules request from the review email at 1280 and 390:
  the rules and answers show and the decline flow offers the rule-named decline; the seeker sees
  the chosen line.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `d3212d019`, web `0d2c9b40e`):
  `GET https://skipwait.me/email-review/not-a-real-token` answers 200 (signed-out page "Use your
  company email." with "Sign in with work email" and "Use a passkey");
  `GET https://skipwait.me/api/referrer-review-links/not-a-real-token` answers
  `401 {"error":"Sign in with your verified company email to use this private review link"}`;
  `POST https://skipwait.me/api/referrer-review-links/not-a-real-token/decision` with
  `{"decision":"declined","declineReason":"role_not_a_fit"}` answers the same 401.
- Code read 20 Dec 2026 (main `2dc4e3301`):
  `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:33-39,227-245,357-378,407-415`;
  `shared/referrerAskView.ts:61-66`; `server/referrerAskView.ts:117-125`;
  `server/db.ts:2456-2465,3154,3216,3223-3228,3246,3396-3418,3450-3485`;
  `server/privateReferralRoutes.ts:1820-1837,1839-1856`; `server/referralReviewDispatch.ts:39`;
  `client/src/pages/MyCompanyInbox.tsx:572,611`;
  `client/src/pages/conversation/ReferrerConversation.tsx:243,312,358`.
- D-517, D-886, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-email-review-rules: in progress — new-provider-18/deepseekv4.1-flash-1214 · ddac — 2026-12-20 — branch agent/queue/refer-email-review-rules.
- 20 Dec 2026: registered by CEO review (D-893), 2026-12-20.
