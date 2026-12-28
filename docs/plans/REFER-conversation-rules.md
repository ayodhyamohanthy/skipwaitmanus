# REFER-conversation-rules: a rules request opened from the inbox or a review link shows no rules or answers on the conversation page and offers no rule-named decline

| Field | Value |
|---|---|
| Task / tier | `REFER-conversation-rules` / Tier 2 |
| Lane / branch | `refer-conversation-rules` / `agent/queue/refer-conversation-rules` |
| Packet | `docs/plans/REFER-conversation-rules.md` |
| Checked | main `1d6299e32`, D-886 |
| Depends on | none |

## Why

D-517 (4): "Decline may name the rule not followed, and the seeker sees it." The queue detail pane
shows the poster's rules beside the seeker's answers and offers the rule-named decline choices
(`client/src/pages/MyCompanyInbox.tsx:572,611` `PostRulesReview` + `PostRulesDeclineChoices`). The
conversation page — where the inbox's "Review the request" next step and the review links send the
poster — shows neither the rules nor the answers, and its pass sheet offers only the general pass
reasons.

- `client/src/pages/goal/inbox/GoalInbox.tsx:62` — the inbox's "Review the request" next step links
  to `review.href`, which `referringThread` sets to `/conversation/${row.id}?from=inbox`
  (`client/src/components/inbox/inboxThreads.ts:140`).
- `client/src/pages/conversation/ReferrerConversation.tsx:239-246` — the deciding block renders
  Accept & connect / Pass privately and `PreAcceptQuestionPanel`, no `PostRulesReview`.
- `client/src/pages/conversation/ReferrerConversation.tsx:305-350` — the phone `GoalSheet` and
  desktop `GoalPassReasons` pass flows list only `PASS_REASON_OPTIONS`; no
  `PostRulesDeclineChoices`, and `onPass` (`:115`) carries no `declineRuleIndex`.
- `client/src/pages/ReferralConversation.tsx:162` — `onPass` calls
  `decideReview(request.id, "declined", reason, fetchToken, passReason)` with no
  `declineRuleIndex`.
- `client/src/lib/threadApi.ts:54-66` — `previewSchema` has no `rules`, `ruleAnswers` or
  `rulesStillMatch`; `ThreadRequest` (`:97-136`) has no such fields, so the server's preview fields
  are stripped. `decideReview` (`:226-235`) sends no `declineRuleIndex`.
- `server/db.ts:3697-3701` — `getUnclaimedCompanyReferralPreview` already returns `rules`,
  `ruleAnswers`, `rulesVersion`, `rulesStillMatch` for the poster's rules request (the preview query
  at `:3689-3694` admits the poster's first-look rules request).
- `server/db.ts:3438-3440` / `:5416` — `oneClickReviewReferralRequest` and `reviewReferralRequest`
  already accept `declineRuleIndex` and write the rule-named decline line;
  `server/privateReferralRoutes.ts:1810` reads `req.body?.declineRuleIndex` on a declined
  one-click review.
- `docs/plans/RULES-referrer-posts.md:13,44` — RULES-decide says `PostRulesReview` +
  `PostRulesDeclineChoices` render each rule beside the seeker's answer in the queue; D-517 (4)
  says decline may name the rule.

What a referrer hits: the poster gets a rules request; the inbox says "A new referral request at X
is waiting for your decision" with "Review the request" → `/conversation/:id?from=inbox`; the
conversation page shows the pitch and Accept & connect / Pass privately, with no rules or answers;
passing opens the general reasons only, so the poster cannot decline naming the rule the seeker did
not follow. The queue detail pane shows the rules and the rule-named decline chips, but the inbox's
primary next step bypasses it.

No open row or pull request covers it: `REFER-conversation-back-link` (D-853) is the back link,
`REFER-home-public-ref` (D-879) is the home ref, `REFER-home-share-profile-link` (D-871) is the
empty-state share link, `REFER-impact-verify-link` (D-882) is the impact page verify link, and the
RULES rows are done (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`client/src/lib/threadApi.ts`**: parse `rules`, `ruleAnswers` and `rulesStillMatch` on
  `previewSchema` (using `opportunityAskRulesSchema` and `opportunityAskRuleAnswersSchema`) and
  carry them on `ThreadRequest` (`rules?: OpportunityAskRules | null; ruleAnswers?:
  OpportunityAskRuleAnswers | null; rulesStillMatch?: boolean`), mapping them in the preview path of
  `loadThread` (`rulesStillMatch: request.rulesStillMatch !== false`); leave the detail path null (a
  claimed request is already accepted). Extend `decideReview` with an optional `declineRuleIndex`
  parameter and send `{ decision, declineReason, declineRuleIndex }` when it is provided.
- **`client/src/pages/conversation/ReferrerConversation.tsx`**: when `deciding`, render
  `PostRulesReview` with `request.rules`, `request.ruleAnswers`, `request.rulesStillMatch` (same
  component and copy as the queue); in the phone `GoalSheet` and desktop `GoalPassReasons` pass
  flows render `PostRulesDeclineChoices` with `request.rules` and call a new `onDeclineRule(index)`
  prop; keep the general pass reasons below it.
- **`client/src/components/goal/GoalPassReasons.tsx`** (added by inspection: the desktop pass
  popover had no slot for the rule-named choices): an optional `children` prop rendered above the
  general reasons, backward compatible for every existing caller.
- **`client/src/test/goalPagesBoundary.test.ts`** (added by inspection: the moved-page import
  boundary requires every non-goal module reached by a moved page to be on the audited list):
  one `goal-styled` entry for `components/opportunities/PostRulesReview.tsx` with its reason.
- **`client/src/pages/ReferralConversation.tsx`**: pass `onDeclineRule` that calls
  `decideReview(request.id, "declined", "role_not_a_fit", fetchToken, undefined, undefined, index)`
  — the same `declineReason` the queue sends — and sets `passed` on success.
- **`client/src/pages/conversation/ReferrerConversation.*.test.tsx`** and
  **`client/src/pages/referralConversation.test.tsx`** (red first): a rules request preview shows
  the rules and the seeker's answers on the conversation page; the pass flow shows the "Didn't
  follow: <rule>" choices and sends `declineRuleIndex`; a plain request renders no rules block and
  keeps the general pass reasons.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every other conversation behavior, copy, privacy rule and the queue's rules UI unchanged. No
server, API shape, schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer:** a rules request shows the poster's rules beside the seeker's answers on the
  conversation page, and the pass flow offers the rule-named decline choices, matching the queue.
- **Truth:** the rules and answers are the server's preview payload; the decline line is the
  server's own rule-named message.
- **Privacy:** no seeker identity before acceptance; the rules block shows only the poster's own
  rules and the seeker's answers.
- **Failure stays honest:** a preview without rules renders no rules block; a failed decline shows
  the server's plain error.
- **No new cost or risk:** client-only parse, render and one existing request field.

## Acceptance

- Red-first conversation tests; affected conversation, inbox and rules suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, a signed-in referrer opens a rules request from the inbox at 1280 and 390: the
  rules and answers show and the pass flow offers the rule-named decline; the seeker sees the
  chosen line.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 20 Dec 2026 (main `1d6299e32`): `client/src/pages/goal/inbox/GoalInbox.tsx:62`;
  `client/src/components/inbox/inboxThreads.ts:140`;
  `client/src/pages/conversation/ReferrerConversation.tsx:115,239-246,305-350`;
  `client/src/pages/ReferralConversation.tsx:162`; `client/src/lib/threadApi.ts:54-66,97-136,226-235`;
  `client/src/pages/MyCompanyInbox.tsx:572,611`; `server/db.ts:3438-3440,3697-3701,5416`;
  `server/privateReferralRoutes.ts:1810`; `docs/plans/RULES-referrer-posts.md:13,44`.
- D-517, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-conversation-rules: in progress — new-provider-19/deepseekv4.1-flash-1214 · a289 — 2026-12-20 — branch agent/queue/refer-conversation-rules.
- 20 Dec 2026: registered by CEO review (D-886), 2026-12-20.
