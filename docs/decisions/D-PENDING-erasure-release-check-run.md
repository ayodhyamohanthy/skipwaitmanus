---
id: D-PENDING-erasure-release-check-run
date: 2027-01-01
status: active
affects: PRIVACY-erasure-release
---
**Record that the erasure release check D-436 required was run, ten days after the switch it guards went on (D-436, D-1259, D-1505, D-538, D-434, D-085)**

Register only. No switch, config, product, money, schema, identity or privacy behaviour changes.

## (1) What happened

- **The switch went on with eight others.** `2dee7b0a9` (22 Dec 2026 22:50Z, "RELEASE-nine-switches: turn the nine on, each reversible on its own", opening "Owner, 23 Dec 2026: all nine built-but-off features go live") set `ERASURE_COMPLETION_ENABLED` to `"true"` in `wrangler.jsonc` along with `GROUP_PLAN_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`, `REFERRER_CONTINUITY_ENABLED`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED`, `DEMO_TEST_BILLING_ENABLED` and `FREE_CREDITS_REQUIRE_CARD_VALIDATION`.
- **D-436 required a check first.** "The switch `ERASURE_COMPLETION_ENABLED` stays off until its release check." D-538 (17 Dec) had held it off for the same reason: "it deletes data and its recovery rows are unbuilt."
- **The release commit named six tests, none of them erasure.** `planFamily`, `earlyBirdOffer`, `pricingConsistency`, `runtimeFlag`, `groupPlanFlags` and `deployApiCatch`. Two of the nine switches get a feature-specific check from that list (`GROUP_PLAN_ENABLED`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION`); `runtimeFlag` proves a switch reads, not that a feature works.
- **The check existed and had not been run against main.** It is `e2e/privacy-erasure.e2e.ts`, and D-1505's correction to `docs/plans/rows/0151-PRIVACY-erasure-release.json` had already restated the remaining work as "run the live check".
- **It was run on 1 Jan 2027.** CI run `53102344224`, dispatch of `ci.yml` on `main` with `e2e_files=e2e/privacy-erasure.e2e.ts`: **3 passed (17.1s)**.
  - *Completion.* A reviewed request completes in one audited action; the eight steps record `done, not_needed, done, done, done, not_needed, done, done` in order; both linked accounts end with no name, email or login method, suspended, holding an opaque `erased_<requestId>_<accountId>`; the person's verified email is null; aliases, profiles, preferences, attachments, exports and blobs are empty; written messages read "Deleted message"; exactly one completion email is sent; the money ledger, payments and the counterpart record compare equal before and after; eight `privacy.erasure_step` rows and one `admin.privacy_request_completed` are recorded.
  - *Replay.* Running it again returns an identical body, adds no step row, sends no second email, and leaves money and counterparts unchanged.
  - *Partial failure.* A WorkOS alias with no provider stays `in_review` on retry and is never reported completed.
  - *Refusal.* The locked founder address is refused before any erasure resource is written.
- **The gap was ten days** between the switch going on (22 Dec) and its check first running against main (1 Jan). It was closed by running the check, not by changing the switch.

## (2) What this does not establish

The spec's own annotation names what remains unverified and this record repeats it rather than absorbing it: header identity only, with no SDK/session or future-login proof; database blobs only, with R2/Forge, WorkOS, real email, Clarity/Sentry/Chargebee, continuity-intent retention, open-work transitions, multi-worker recovery, UI and the live release all unverified. The check ran against the in-process fixture on the e2e database, which is what D-436 asked for; it is not a live-account proof.

## (3) Ruling

No switch changes. `PRIVACY-erasure-release` keeps whatever acceptance work its own row states; what changes is that the check D-436 conditioned the switch on has now been performed and its result recorded, so no later reader has to infer from a silent release commit whether it ever happened.

**Strongest counterargument:** the check exists in the repository and a reader could run it at any time, so recording that it passed adds bookkeeping. Answer: the release commit is the record a person reads when asking why nine switches went on together, and until now it showed six tests with no erasure check beside a switch that deletes people's data - which is indistinguishable from a check that was never run.
