# COMPANY-reply-signal-sandbox-exclusion: exclude sandbox, operator, admin and suspended accounts from the public company reply signal

| Field | Value |
|---|---|
| Task / tier | `COMPANY-reply-signal-sandbox-exclusion` / Tier 2 (P0 truthfulness fix) |
| Lane / branch | `company-reply-signal-sandbox-exclusion` / `agent/queue/company-reply-signal-sandbox-exclusion` |
| Depends on | none |
| Checked | main `475e33ced`, D-581 |

## Why

The live public company reply signal (`GET /api/companies/:slug/reply-signal`, `COMPANY_REPLY_SIGNAL_ENABLED = true`,
rendered by `client/src/pages/explore/CompanyReplySignal.tsx` on `/explore/:company`) is counting the demo
accounts' sandbox decisions as if real insiders made them.

Measured on 2026-12-18 against `https://skipwait.me`:

- `GET /api/companies/wipro/reply-signal` → `{"signal":{"state":"shown","band":1,"decisions":65,"asOf":"2026-12-18"}}`
- `GET /api/companies/stripe/reply-signal` → `{"signal":{"state":"shown","band":1,"decisions":5,"asOf":"2026-12-18"}}`
- `google`, `openai`, `amazon`, `microsoft`, `airbnb`, `notion`, `figma`, `databricks`, `tcs`, `infosys` and
  `skipwait` all answer `{"signal":{"state":"insufficient","asOf":"2026-12-18"}}`.
- `GET /api/public-proof` answers `insufficient` for all four blocks (fewer than 3 real answered requests,
  deciding referrers or completed referrals in the last 90 days).

Wipro is the live-QA sandbox company (`scripts/liveQaJourneyContracts.mjs` slug `wipro`;
`scripts/live-qa-seeker-journey.mjs` opens `/explore/wipro`; `scripts/live-qa-referrer-journey.mjs` makes two
sandbox requests, accepts one and passes the other). The demo seeker is `seeker@reviewer.skipwait.me` and the
demo referrer is `referrer@reviewer.skipwait.me` (`shared/sandboxRequests.ts`); the demo referrer acts as a
verified employee of whatever company the request names. The 65 Wipro decisions and 5 Stripe decisions are
those sandbox runs.

`server/companyReplySignal.ts` `loadCompanyReplySignal` joins `referralRequests`, `jobs` and
`referralTransitionEvents`, filters only `jobs.company in owned` and `action in ('approve','pass')`, and has no
account exclusion. By contrast `server/companyOutcomeCounts.ts` (`isOutcomeCountsExcludedAccount`,
`outcomeOperatorDomains`) and `server/publicProofRoutes.ts` already exclude sandbox, operator/admin-domain,
admin-role and suspended accounts from public company counts.

So a real visitor on `/explore/wipro` reads "Insiders here usually reply within 1 day." and "Based on 65
decisions in the last 90 days. A reply can be an acceptance or a pass." — fake social proof from the demo
accounts. That breaks D-086/D-087 (zero fake data), D-153 (every sentence is true today) and D-454 (never fake
social proof), and the go-live gate's "every sentence is true today" bar.

## What to build (`owns`)

- **`server/companyReplySignal.ts`**: exclude a request's decision when the request's seeker or the deciding
  actor is an excluded account: sandbox (`isSandboxAccount`), admin role, suspended, or an operator domain
  (`skipwait.me`, `reviewer.skipwait.me`, the admin email domain) — the same predicate
  `server/companyOutcomeCounts.ts` (`isOutcomeCountsExcludedAccount`, `outcomeOperatorDomains`) and
  `server/publicProofRoutes.ts` already use for public company counts. Join `users` for the seeker
  (`referralRequests.jobSeekerId`) and the deciding actor (`referralTransitionEvents.actorUserId`). Keep the
  existing response contract, the 90-day window, the earliest approve/pass per request and the 3-decision floor
  unchanged. No new table, column, migration, switch, dependency or route.
- **`server/companyReplySignal.test.ts`**: red-first cases. A sandbox seeker's decisions do not count; a
  sandbox referrer's decisions do not count; an admin, suspended or operator-domain account's decisions do not
  count; real decisions still count and still meet the 3-decision floor; the existing cases stay unchanged.
- **`client/public/llms.txt`**: add the exclusion to the reply-signal line ("excluding sandbox, operator, admin
  and suspended accounts", matching the public-proof wording).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. The two switched-off siblings (`server/companyResponseSignal.ts` behind the
env flag `COMPANY_RESPONSE_SIGNAL_ENABLED`, and `server/companyResponseTime.ts` behind
`COMPANY_RESPONSE_TIME_ENABLED = false`) carry the same query shape; their release rows (`SEEKER-wait-expectation`
for the answer-time context) must apply the same exclusion before flipping, and this row changes neither.

## 10/10 precheck (D-437)

- **Any visitor** on any company page sees a reply signal only from real decisions; a company with only
  sandbox/demo decisions shows nothing (the component renders nothing for `insufficient`).
- **Truth:** the sentence and the "Based on N decisions" line count only real, non-operator, non-suspended
  accounts; the dated source line stays.
- **No new cost or block risk:** one query change, no new table, route, switch or dependency; the existing
  loading, insufficient, malformed, failure and offline states render nothing.
- **Privacy:** company-level aggregate only, no person, name, rank or exact duration; the exclusion removes
  demo accounts, it adds no field.

## Acceptance

- Red-first `server/companyReplySignal.test.ts` and the affected company directory/route suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy, live readback: `GET https://skipwait.me/api/companies/wipro/reply-signal` and
  `GET https://skipwait.me/api/companies/stripe/reply-signal` answer `insufficient` (or only real decisions),
  and no company with real decisions loses its signal.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Live reads on 2026-12-18: `/api/companies/{wipro,stripe,google,openai,amazon,microsoft,airbnb,notion,figma,databricks,tcs,infosys,skipwait}/reply-signal`,
  `/api/public-proof`.
- `server/companyReplySignal.ts`, `server/companyReplySignal.test.ts`, `shared/companyReplySignal.ts`,
  `client/src/pages/explore/CompanyReplySignal.tsx`, `client/src/pages/ExploreCompany.tsx`.
- `server/companyOutcomeCounts.ts` (`isOutcomeCountsExcludedAccount`, `outcomeOperatorDomains`),
  `server/publicProofRoutes.ts`, `shared/sandboxRequests.ts`.
- `scripts/liveQaJourneyContracts.mjs`, `scripts/live-qa-seeker-journey.mjs`,
  `scripts/live-qa-referrer-journey.mjs`.
- D-086, D-087, D-153, D-454, D-556, D-088.

## Status

- COMPANY-reply-signal-sandbox-exclusion: in progress — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-18 — branch agent/queue/company-reply-signal-sandbox-exclusion — red-first tests written (2 failing on the old loader), loader exclusion and llms.txt line in progress; live readback pending.
