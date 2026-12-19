# COMPANY-response-decline-action: reply signal, answer time and decision latency miss the rules-post `decline` action (D-757)

| Field | Value |
|---|---|
| Task / tier | `COMPANY-response-decline-action` / Tier 2 |
| Lane / branch | `company-response-decline-action` / `agent/queue/company-response-decline-action` |
| Depends on | none |
| Checked | main `3897592ce`, D-757 |

## Why

D-517 (4) gives a request sent through a post with rules to the poster alone, and the poster's decline
writes `action: "decline"`, `toStatus: "declined"` (`declineRulesRequestTx`, `server/db.ts:3421`,
called from `oneClickReviewReferralRequest` `server/db.ts:3459` and `reviewReferralRequest`
`server/db.ts:5402`). The shared decision-action constant `REFERRAL_DECISION_ACTIONS`
(`shared/referral.ts:28`) lists only `["approve", "review", "pass"]` — D-719's comment says "the
voluntary decline is `pass`" — so a rules-post decline disappears from every reader of that constant:

- `server/companyReplySignal.ts:18` `COMPANY_REPLY_SIGNAL_DECISION_ACTIONS` — the live D-556 company
  page reply signal (`COMPANY_REPLY_SIGNAL_ENABLED = true`; live
  `GET https://skipwait.me/api/companies/stripe/reply-signal` answers
  `{"signal":{"state":"insufficient","asOf":"2026-12-19"}}`).
- `server/companyResponseTime.ts:9` and `server/companyResponseTimeSource.ts:20,186,239` — the D-438
  company answer-time context (live `COMPANY_RESPONSE_TIME_ENABLED = true` since D-700) and the v1
  first-answer admin metric.
- `server/flowBaseline.ts:27` — the D-018 panel's decision latency.
- `server/companyResponseSignal.ts:23` — the legacy response signal.

Direct lists miss it too: `server/db.ts:1702` `["approve", "review", "pass"]` (private referrer reply
latency), `server/openToReferralsMetrics.ts:149` (activity), `server/openToReferralsMetricsReader.ts:48-49`
(normalizes `decline` to "other"). The flow-health funnel (`server/flowHealthFunnel.ts:15`) and
two-sided scoring (`server/twoSidedScoringService.ts:98`) already count `decline`.

## What to build (`owns`)

- **`shared/referral.ts`**: add `"decline"` to `REFERRAL_DECISION_ACTIONS` and correct the comment.
- **`server/db.ts`**: replace the direct `["approve", "review", "pass"]` list at `:1702` with the
  shared constant.
- **`shared/openToReferralsMetrics.ts`**, **`server/openToReferralsMetrics.ts`**,
  **`server/openToReferralsMetricsReader.ts`**: add `decline` to the snapshot transition action enum
  (the reader's normalized action must parse), and count `decline` beside approve, review and pass
  in the activity list and the action normalizer.
- **Tests**: red-first regressions in `server/flowBaseline.test.ts`,
  `server/companyResponseTime.test.ts`, `server/companyResponseTimeSource.test.ts`,
  `server/companyReplySignal.test.ts`, `server/companyResponseSignal.fixture.test.ts`,
  `server/openToReferralsMetrics.test.ts`, `server/openToReferralsMetricsReader.test.ts` proving a
  rules-post `decline` counts as a first decision / reply / activity.
- **`docs/plans/COMPANY-response-review-action.md`**: correct the D-719 comment that says the
  voluntary decline is only `pass`.

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or
legal-text change.

## Acceptance

- Focused Vitest files pass; `pnpm check`, `pnpm build` and required CI green on the exact head.
- A rules-post `decline` transition counts in the company reply signal, the D-438 answer-time
  context, the D-018 decision latency, the private referrer reply latency and the open-referrals
  activity.

## Status

- COMPANY-response-decline-action: in progress — new-provider-19/deepseekv4.1-flash-1214 · 11ea — 2026-12-19 — branch agent/queue/company-response-decline-action
- 2026-12-19: registered by CEO review D-757.
