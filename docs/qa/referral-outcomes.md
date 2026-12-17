# Referral outcomes QA record (OUTCOME-qa, D-426)

Status: `ZCode DeepSeek V4.1 Flash · 849c` — 2026-12-17. `REFERRAL_OUTCOMES_ENABLED=false`;
this row proves the built feature without activating it. Packet:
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

## Remaining (release-owned)

- Required CI on the exact head and protected merge; main is red on an unrelated pre-existing
  mobile-install e2e failure, so this row lands only after main recovers (D-324/D-212).
- Manual `referral-outcomes` live QA dispatch and artifacts.
- Enabled-state 1280/390/320 browser captures and the D-430 audience journeys after the parent
  release flips `REFERRAL_OUTCOMES_ENABLED`; the flag stays false now. Rollback is switch off,
  preserving report receipts and every existing flow.
