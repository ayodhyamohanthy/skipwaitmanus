# Free allowance: public wording and wallet prerequisites

Both rows are independent, with no dependencies. Epic: [FREE-credits-card-release](FREE-credits-card-release.md) (`owner`). [D-1147](../decisions/D-1147.md) records the evidence and scope. Update only your row's status and evidence.

## Status

- P0-free-allowance-copy: todo — 1407, Tier 2, lane `p0-free-allowance-copy`, branch `agent/queue/p0-free-allowance-copy`.
- FREE-credits-card-wallet: todo — 1408, Tier 1, lane `free-credits-card-wallet`, branch `agent/queue/free-credits-card-wallet`.

## 10/10 precheck (D-437, L6)

A seeker comparing plans should know what resets each month and trust that trying Free cannot silently spend a paid referral. Reduce [uncertainty](../PSYCHOLOGY.md) across countries, supported languages, keyboard, screen reader and phone, including empty, slow, error and offline states. Referrers see no change. Neither row may change live money rules, prices, legal text, sign-in, routing or existing switches. No card entry, provider calls, real payments, new environment keys, dependencies or migrations.

## 1407 · P0-free-allowance-copy

1. **Recheck first.** On 23 Dec signed-out `/plans` rendered “verified card required” while the wallet code still granted three. Check current main, open fixes and the exact live release. If already corrected, record the fixing merge and readback under D-1129; report no remaining P0 and avoid a duplicate edit.
2. **Red first.** Reproduce the unsupported condition in shared copy, `PlansV2` and pricing consistency tests with both switches true. Pin neutral wording for both switch states, including offer text, prerendered HTML and search metadata. Check `/plans`, `/pricing`, `/premium`, `/about` and their shared consumers for conflicting claims.
3. **Copy only.** Use `shared/moneyCopy.ts`, `shared/earlyBirdOffer.ts` and `client/src/pages/PlansV2.tsx` to state three free referrals per month at any level, no carry-forward. Avoid both “verified card required” and “no card needed” while enforcement is absent. Preserve INR/USD prices, plan terms, outcome caveats, eligibility and UI flows. Keep **Validate your card** and its retry behaviour unchanged for a signed-in Free seeker explicitly locked and unvalidated. Prove no new prompts for other states.
4. **Proof and rollback.** Capture before/after at 1280, 390 and 320, including signed-out and isolated signed-in states. Label locked fixtures. Read back canonical HTML, metadata and rendered copy against exact web and ready API SHAs. Record actual `/plans` real-device evidence per AGENTS.md after deployment; BrowserStack quick alone skips this page. Leave missing proof open. Roll back only the wording change if necessary and keep any renewed discrepancy open.

## 1408 · FREE-credits-card-wallet

1. **Red first.** Keep the existing `server/{creditCycles,db,dailyMoneyCheck}.cardValidation.test.ts` cases. Add failing enabled-path tests for the unconditional first and rollover grants and always-false summary. Pin identical production behaviour with today's switches true and with them off.
2. **Dormant build (D-223).** Guard every new path in `server/creditCycles.ts`, `server/db.ts` and `server/adminSupport.ts` with a default-false server-only source constant. Only an isolated test harness may enable it. No runtime override. Use fixtures and real local MySQL integration through the wallet, summary, ledger and audit, with provider events simulated.
3. **Grant once.** On the enabled path, lock only an unvalidated Free seeker's ungranted monthly bucket. Persist the UTC rollover, expire leftovers and withhold the grant until the matching verified webhook or provider re-read confirms validation (D-079). Grandfather existing grants until reset and retain validation after card removal. The seeker summary and admin support must agree on `freeCreditsLocked`. Prove a grant-less month differs from an exhausted one even when both show zero remaining. Check one grant of three per person per month under races, retries, return before webhook and reconciliation. Pending, declined, unmatched or client-only signals grant nothing. Check failure alerts and recovery.
4. **Protect and reverse.** Test paid-term lapse back to Free and the banded rollover that passes a synthetic Free wallet to `rollCycleTx`. Preserve paid sends, quotes, included and purchased balances, referrer and D-393 paths, first-visibility spend, shortfall hold and decline/refund rules (D-034/D-047/D-147). Never substitute paid use. Leave paid accounts unchanged. Document any unproven verification of the banded plan's extra Free bucket for owner resolution before release. Revert the dormant change on any production-path difference.

For each row record red/green results, focused suites, full runtime gate, exact required CI and merge SHA. Keep activation and Chargebee TEST proof with the existing release row.
