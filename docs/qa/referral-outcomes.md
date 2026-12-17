# Referral outcomes QA record (OUTCOME-qa, D-426)

Status: done/live — `ZCode · 58db` — 2026-12-17 — `OUTCOME-tracking` flipped
`REFERRAL_OUTCOMES_ENABLED = true` in `shared/referralOutcomes.ts` (PR #2987 merged as
`1e4dc8ee4`; setting it `false` is the one-line rollback: every route answers 404 and the client
renders nothing). Live flip verified Dec 17 2026 on API/web `a35d33a3` (contains the merge):
public counts 200 `no-store` empty below floor, signed-out private 401, manual Live QA
[run 50134516216](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50134516216)
success; evidence in
[`design/goal-ui/captures/referral-outcomes/live-verify-20261217/`](../../design/goal-ui/captures/referral-outcomes/live-verify-20261217/README.md).
Child QA and release proof are recorded below. Packet:
[OUTCOME-tracking](../plans/OUTCOME-tracking.md) §5/§7/§8.

## Human and 10/10 precheck

Human: a seeker or verified referrer after a real referral wants to record what they know
(interview, offer, hired, no news) without overwriting the other person or broadcasting a
private search. They fear the other party or an employer seeing a result they did not choose,
and expect correction/removal to be easy. Principle: autonomy and explicit sharing
(self-determination, Ryan & Deci 2000, [PSYCHOLOGY](../PSYCHOLOGY.md)); truthful private progress
supports the next request without pressure. They would thank us for private-by-default reports
and for never promising an employer-verified outcome.

10/10 precheck: only the request's seeker or accepted referrer in the current acceptance epoch
with a real `intro_made` / `seeker_confirmed_referred` proof can report; defaults are unchecked
sharing and company consent; the seeker alone controls public aggregates; counts appear only at
3 distinct canonical seekers AND 3 distinct accepted referrers, never with zero/one/two or
private values; reports never change lifecycle, money, grants, timers or notifications.
Keyboard/screen-reader/phone and honest offline/error/conflict states are covered by the UI row's
component suites; enabled-state pixels remain an open release check while the switch is off.

## Delivered proof

- `e2e/referral-outcomes.e2e.ts` — composed HTTP proof on a throwaway real MySQL 8 database
  with migration `0145_referral_outcomes.sql` applied as shipped. Express, the off-switch gate,
  trusted JSON/origin checks, the actor-specific referrer work-email gate, routes, store,
  projections and schema are real; only identity headers are fixtures. Three tests pass:
  1. Private actors: canonical seeker alias shares one revision stream; independent referrer
     revision; opt-in sharing; strict shared projection; exact replay after response loss;
     changed-body operation conflict; stale revision conflict with only the caller's revision;
     referrer cannot publish company consent; backward correction, tombstone removal and old
     replay never restoring consent; either-way block neutral 404; lifecycle status/revision,
     ledger, grants, notifications and transition events unchanged.
  2. Company counts across 29 deterministic synthetic reports: 3-seeker AND 3-referrer floors
     (each tested independently), consent revocation, suspension, either-way block, old epoch
     exclusion, D-393 sandbox pair (private report allowed, public count excluded), alias cannot
     inflate, hidden/missing company 404, query filters 400, sanitized store outage 503, no
     company label/canary/ID/count-zero/total leakage in the public payload, and unchanged
     money/grant/notification/lifecycle fixtures.
  3. Switch-off early gate answers 404 for private and public paths before identity or store
     reads (zero reads/writes), cache directives (`private, no-store` / `no-store`), trusted
     same-origin JSON POST (cross-site or non-JSON 403), strict body rejection (unknown field,
     null-with-sharing), missing canonical identity neutral 404, store outage sanitized 503, and
     a bounded 429 with `Retry-After` and no partial write.
- `scripts/live-qa-referral-outcomes.mjs` — manual-dispatch `referral-outcomes` mode in
  `.github/workflows/live-qa.yml`: signs in as the fixed D-393 demo seeker and referrer, verifies
  the canonical release identity, detects the live switch from the public company route, proves
  the off-gate (404 `not_available`, `private, no-store`/`no-store`) signed-out and signed-in, and
  loads `/explore`, `/requests` and `/queue` at 1280/390 with no outcome request or panel. On an
  enabled release it checks the signed-out 401 and strict public count shape. It never activates
  the flag, never submits a report, masks both passwords and uploads only a redacted summary and
  captures.
- Existing controls remain unchanged: `server/referralConversation.test.ts`,
  `shared/referral.test.ts`, `server/referrerDocumentAccess.test.ts`,
  `server/referralBlockAvailability.test.ts`, `server/referrerSessionGate.test.ts`, both
  conversation goal suites, login-rule suites and the D-038/banded ledger suites.

## Honest scores for the affected surfaces (release)

Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8. Intent: accepted conversations show
`Outcome updates` only for the request's own participants and company pages show returned counts
only at or above both floors. Win: one sheet records, corrects or removes a private update, and
the composed MySQL proof shows the counts changing only after eligible seeker consent. Trust:
private by default, partner sharing opt-in, seeker-only company consent, self-reported
qualification, no per-person or sub-threshold data, and a one-line off rollback that leaves every
other flow working. Return: the truthful record after a real referral supports the next ask (L3,
D-426). Evidence: [captures and proof](../../design/goal-ui/captures/referral-outcomes/PROOF.md),
[composed MySQL e2e](../../e2e/referral-outcomes.e2e.ts), and the tests named below.

Agent: read 2 · act 2 = 4/4. Read: `GET /api/companies/<slug>/outcomes` is a public, read-only,
`no-store` JSON read with a strict shared schema, a 60/minute limit, typed 404/429/503 answers and
thresholded self-reported buckets; it is documented in `client/public/llms.txt` and allowed by
`client/public/robots.txt` ([llmsTxt.test.ts](../../scripts/llmsTxt.test.ts),
[shared/referralOutcomes.ts](../../shared/referralOutcomes.ts)). Per the packet's privacy rule the
raw counts are deliberately not cached into SSR/SEO/JSON-LD, so the documented JSON read is the
plain-HTTP path. Act: the enabled capture run finds and opens the outcome controls by role and
accessible name at 1280/390/320, and the signed-in write envelope is strict Zod with a
caller-supplied `operationId` for idempotent retry and typed error codes; every mutation is also
available to an automated browser through the same rendered controls.

## Release proof on the release commit (OUTCOME-tracking)

- **Switch and rollback seams.** `REFERRAL_OUTCOMES_ENABLED = true` in `shared/referralOutcomes.ts`;
  `.env.example` documents the source-controlled value (not read from the environment and never
  forwarded to the Worker/container). `shared/referralOutcomes.test.ts` pins the released value and
  `server/referralOutcomeRoutes.test.ts` proves the shipped production gate admits with no override
  while the explicit-false rollback gate still answers 404 before parsing, identity or storage work.
- **Focused tests.** 9 outcome suites (169 tests) pass on the release branch; the conversation and
  company-page regression cluster (48 files, 632 tests) passes. `pnpm check` and `pnpm build` pass.
  Full local `LANG=en_US.UTF-8 pnpm vitest run`: 1376 files / 22,220 tests passed; the 4 failures
  were the 3 known macOS `/private/var` script flakes and a Skippy route timeout that passed
  12/12 alone.
- **Composed MySQL release proof.** `e2e/referral-outcomes.e2e.ts` passes 3/3 (5.3 s) on local
  MySQL 8.0.46 with migration `0145_referral_outcomes.sql` applied as shipped: private actors,
  aliases, independent revisions, opt-in sharing, exact replay, corrections/removal, 3-seeker AND
  3-referrer floors across 29 deterministic reports, consent revocation, suspension, block, old
  epoch, sandbox exclusion, hidden/missing 404, filters 400, sanitized 503 and unchanged lifecycle,
  ledger, grants and notification rows.
- **Enabled-state captures.** `design/goal-ui/captures/referral-outcomes/` holds 21 local preview
  captures at 1280/390/320 from the built bundle with the released switch: company counts,
  below-threshold company page without the line, seeker panel, seeker update sheet, seeker 503
  error, referrer panel and referrer sheet (no public consent control). `proof.json` records 0 px
  horizontal overflow, 0 scoped axe WCAG 2 A/AA/2.2 AA findings, 0 unexpected API calls and 0
  console/page errors; `PROOF.md` lists the scenarios and the pre-existing page-wide job-link
  finding outside the outcome region.
- **Live verification.** Canonical readback and manual `referral-outcomes` Live QA passed on
  API/web `a35d33a3` (contains merge `1e4dc8ee4`): public `GET /api/companies/stripe/outcomes` 200
  `no-store` `{"counts":[],"asOf":"2026-12-17"}`, signed-out private 401 `private, no-store`,
  `llms.txt` documented; Live QA run `50134516216` success (`featureState: "on"`, stable release,
  demo sign-ins verified, `failures: []`). Evidence:
  [`live-verify-20261217`](../../design/goal-ui/captures/referral-outcomes/live-verify-20261217/README.md).
  A production report journey and the 24-hour Sentry watch follow as monitoring (D-497), not a date
  hold; credentials exist only in Actions, so production report submission is not claimed here.

## How to run

Local composed proof (needs local MySQL; `E2E_DATABASE_URL` defaults to
`mysql://root:e2e@127.0.0.1:3306/skipwait`):

```bash
pnpm exec playwright test -c e2e/playwright.config.ts e2e/referral-outcomes.e2e.ts
```

Focused controls and typecheck:

```bash
pnpm check
pnpm vitest run shared/referralOutcomes.test.ts server/referralOutcome*.test.ts server/companyOutcomeCounts.test.ts \
  server/referralConversation.test.ts shared/referral.test.ts server/referrerDocumentAccess.test.ts \
  server/referralBlockAvailability.test.ts server/referrerSessionGate.test.ts scripts/liveQaWorkflows.test.ts
```

Manual live QA (GitHub Actions, manual dispatch only; requires the existing demo secrets):
`Live QA (signed in)` → mode `referral-outcomes`.

## Measurement plan (private, D-426)

Cohort: accepted requests with a real accepted epoch and referred proof (D-393 sandbox/operator
excluded). Observation window: from the day the release switch flips, reported as distinct
requests with at least one saved outcome report over eligible requests; missing/unreferred cases
are reported separately, never as zero or as a public completion rate. Counts stay private until
the release row's base threshold and no public completion rate is published. Client events
(`referral_outcome.opened/saved/removed`) carry no IDs, values, company, note or personal data
and never fire when the switch is off. No baseline or conversion claim is invented here.

## Post-deploy checks (D-497; monitoring follows the flip)

- Done: exact required CI on `59ca205bc` green and protected merge-commit landing `1e4dc8ee4`
  (PR #2987).
- Done on API/web `a35d33a3`: `GET /api/companies/stripe/outcomes` 200 `no-store` shape-valid with
  no sub-floor buckets; signed-out `GET /api/company-referrals/1/outcomes` 401 `private, no-store`;
  manual Live QA mode `referral-outcomes` run `50134516216` success with artifact
  `live-qa-referral-outcomes-a35d33a3b6b3ba457d515e4ef4f88c66bb10c715`.
- Follow-up monitoring: keep the 24-hour Sentry watch as monitoring. Rollback is
  `REFERRAL_OUTCOMES_ENABLED = false` (routes 404, client renders nothing, reports and existing
  flows retained).
