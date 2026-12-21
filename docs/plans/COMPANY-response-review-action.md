# COMPANY-response-review-action: reply signal, answer time and decision latency miss a `review` acceptance

| Field | Value |
|---|---|
| Task / tier | `COMPANY-response-review-action` / Tier 2 |
| Lane / branch | `company-response-review-action` / `agent/queue/company-response-review-action` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `7d9da6651`, D-719 |

## Why

A referrer accepts a request in two live ways, and they write different transition actions
(`referralTransitionEvents.action`):

- `oneClickReviewReferralRequest` (`server/db.ts:3427,3470`, the one-click review from the company
  inbox) writes `action: "approve"`, `toStatus: "approved"`.
- `reviewReferralRequest` (`server/db.ts:5348,5385`, `POST /api/company-referrals/:requestId/review`
  at `server/privateReferralRoutes.ts:1782`, called by the goal referrer page at
  `client/src/pages/goal/referrer/GoalReferrer.tsx:392`) writes `action: "review"`,
  `toStatus: "approved"` with the required vouch answer. The action has been an approval transition
  since `2e5025beb` (2026-09-18).

Other decision definitions already count a `review` approval as an acceptance: `server/db.ts:5256-5260`
("pending -> approved by approve or review"), the referrer reply latency `server/db.ts:1700`
(`["approve", "review", "pass"]`), `server/flowHealthFunnel.ts:15`, `shared/publicProof.ts:28`,
`shared/shareImpactCard.ts:40`, `shared/activationFunnel.ts:158`,
`server/openToReferralsMetrics.ts:110` and `server/referrerContinuityState.ts:124`.

Four live number surfaces read only `approve` and `pass`, so every acceptance recorded as `review`
disappears from them:

- `server/flowBaseline.ts:24` `DECISION_ACTIONS = new Set(["approve", "pass"])` feeds the D-018 panel's
  "Median time to first decision" and "90th percentile decision" (`decisionLatency`, `:107-124,206`).
  The weekly table still shows the ask as accepted by status, so the panel contradicts itself.
  `server/flowBaselineSource.ts:46` repeats the wrong assumption ("claim and review only mark
  activity").
- `server/companyResponseTimeSource.ts:118,184,237` and `server/companyResponseTime.ts:90` filter
  `approve`/`pass` only: the D-438 company answer-time context (released today, D-700) and the v1
  first-answer admin metric drop `review` approvals from answered cohorts,
  `matured.answeredWithin72Hours` and the at-least-3 answered / 3 deciding-referrer floors.
- `server/companyReplySignal.ts:17` `COMPANY_REPLY_SIGNAL_DECISION_ACTIONS = ["approve", "pass"]`
  feeds the live D-556 company page reply signal (`COMPANY_REPLY_SIGNAL_ENABLED = true`,
  `shared/companyReplySignal.ts:8`): `review` decisions do not count toward the 90-day 3-decision
  floor or the median day band, although the public copy says "A reply can be an acceptance or a
  pass" (`shared/companyReplySignal.ts:96`).
- `server/companyResponseSignal.ts:22` filters `["approve", "pass"]` in the legacy response signal.

Tests currently pin the wrong behaviour: `server/companyResponseTime.test.ts:103` ("ignores review as
an answer"), `server/companyResponseTimeSource.test.ts:128-138`, `server/companyReplySignal.test.ts:61-66`
("a claim, review or later event never answers"). `docs/plans/SEEKER-wait-expectation.md:37,52,155`
repeats the assumption ("Claim/review … are not answers").

A fixture run on main `7d9da6651` (temporary vitest, then deleted) showed:

```
baseline approve latency: {"sampleSize":1,"medianHours":24,"p90Hours":24}
baseline review latency: {"sampleSize":0,"medianHours":null,"p90Hours":null}
company approve: {"version":1,"windowDays":90,"state":"shown","medianHoursRoundedUp":24} admin answered: {"sampleSize":3,"medianHours":24}
company review: {"version":1,"windowDays":90,"state":"insufficient"} admin answered: {"sampleSize":0,"medianHours":null}
```

Three identical requests approved through the claimed-review path leave the company page saying
nothing (`insufficient`) and the admin answered sample at 0; the same three through `approve` show
24 h.

No open row or pull request covers this (D-700 released the answer-time context;
`COMPANY-reply-signal` and `COMPANY-reply-signal-sandbox-exclusion` cover other defects;
`ADMIN-activation-signin-plane` and `MONEY-check-housekeeping` touch other surfaces).

## What to build (`owns`)

- **`shared/referral.ts`**: add one exported constant,
  `REFERRAL_DECISION_ACTIONS = ["approve", "review", "pass"] as const`, with a comment naming both
  acceptance writers (`approve` in `oneClickReviewReferralRequest`, `review` in
  `reviewReferralRequest`) and the voluntary decline (`pass`). D-757 later added the rules-post
  `decline` action (D-517 (4)) to the same constant: `["approve", "review", "pass", "decline"]`.
- **`server/flowBaseline.ts`**: build `DECISION_ACTIONS` from that constant so `decisionLatency`
  counts a claimed-review approval as a first decision.
- **`server/flowBaselineSource.ts`**: correct the `:46` comment (accept is `approve` or `review`;
  `claim` only marks activity).
- **`server/companyResponseTime.ts`** (`:90`) and **`server/companyResponseTimeSource.ts`**
  (`:118,184,237`): accept the shared constant so the D-438 cohorts count `review` as a first
  answer.
- **`server/companyReplySignal.ts`** (`:17`): `COMPANY_REPLY_SIGNAL_DECISION_ACTIONS` uses the shared
  constant; update the comment.
- **`server/companyResponseSignal.ts`** (`:22`): use the shared constant.
- **Tests (red first):** `server/flowBaseline.test.ts` (a `review` transition gives the same
  decision latency as `approve`); `server/companyResponseTime.test.ts` (the `:103` table moves
  `review` to answered); `server/companyResponseTimeSource.test.ts` (`:128` keeps `claim` and
  `step_back` out and makes `review` an answer); `server/companyReplySignal.test.ts` (`:61` review
  answers); `server/companyResponseSignal.fixture.test.ts` (a review decision answers);
  `server/flowHealthFunnel.test.ts` and `shared/activationFunnel.test.ts` stay green unchanged.
- **`docs/plans/SEEKER-wait-expectation.md`**: correct `:37,52,155` so the D-438 packet names
  `review` as an acceptance action beside `approve` and keeps `claim` and non-decision events out.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

## 10/10 precheck (D-437)

- **Any seeker, referrer or admin:** the answer-time line, the company reply signal and the D-018
  decision latency count real acceptances whichever live review path produced them; floors and
  bands stay honest; no layout or copy changes.
- **Any device or entry path:** server-side metrics only; UI states unchanged.
- **Truth:** one shared definition — a decision is an `approve`, `review` or `pass` transition;
  `review` is proven an acceptance by `reviewReferralRequest` (`fromStatus: "pending"`,
  `toStatus: "approved"`).
- **Privacy:** aggregate-only reads; same sandbox/operator/suspended exclusions; no new field
  returned.
- **No new cost or risk:** read-only queries and one shared constant; no provider call, schema,
  migration or switch.
- **Failure stays honest:** existing empty, error and 503 states unchanged.

## Acceptance

- Red-first: the updated tests fail before the constant is applied (review ignored) and pass after;
  focused suites `server/flowBaseline.test.ts`, `server/companyResponseTime.test.ts`,
  `server/companyResponseTimeSource.test.ts`, `server/companyResponseTimeRoutes.test.ts`,
  `server/companyReplySignal.test.ts`, `server/companyResponseSignal.fixture.test.ts`,
  `server/companyResponseSignalRoute.test.ts`, `server/flowHealth.test.ts`,
  `server/flowHealthFunnel.test.ts`, `shared/activationFunnel.test.ts` pass; `pnpm check`,
  `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, `pnpm build` pass.
- Live readback after deploy: `/api/admin/company-response-time` counts a claimed-review approval;
  `/api/companies/:slug/reply-signal` reflects it; `/admin/flow-health` median includes it. Prove
  with deterministic fixtures and a live readback; no real personal data.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no
dependency, no provider call, no price, money-rule, login, identity or privacy change (aggregates
only).

## Status

- COMPANY-response-review-action: blocked — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-19 — branch agent/queue/company-response-review-action — PR #3529 open (head 81fc4be81), required CI green except `e2e journeys`: the migration gate fails on `0175_ask_reconfirm_email_outbox.sql` because `askReconfirmEmailOutbox` is missing from `DEPLOY_OWNED_TABLES` in `scripts/e2e-server.mjs` (main-side, outside this row's owns; the base schema push creates the table with drizzle-kit's malformed enum and 0175's guard refuses it). Code and tests are complete: `REFERRAL_DECISION_ACTIONS = ["approve", "review", "pass"]` in `shared/referral.ts` used by `flowBaseline.ts`, `companyResponseTime.ts`, `companyResponseTimeSource.ts`, `companyReplySignal.ts` and `companyResponseSignal.ts`; red-first tests in 5 suites (5 failed before, 10 focused suites / 168 tests pass now); `pnpm check`, token audit, migration lint, deploy triggers, build and scope-check pass; full vitest 24,875 pass with 3 known macOS script flakes and 4 unrelated tests passing in isolation (170/170). Needs the main-side `DEPLOY_OWNED_TABLES` fix to land.
