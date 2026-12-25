# FREE-credits-card-gate: restore the D-219 (3) verified-card lock under the on switch (D-1259)

| Field | Value |
|---|---|
| Task / tier | `FREE-credits-card-gate` / Tier 2 |
| Lane / branch | `free-credits-card-gate` / `agent/queue/free-credits-card-gate` |
| Packet | `docs/plans/FREE-credits-card-gate.md` |
| Checked | main `e351ea781`, D-1259 |
| Depends on | none (`FREE-credits-card-build` is done and its entry point is on main) |

## Why

D-219 (3) froze the free allowance as "3 referrals a month for everyone at any level, Executive included, with a verified card (anti-spam), no carry-forward". The owner's 23 Dec 2026 order (`RELEASE-nine-switches`, `2dee7b0a9`) turned the rule on in production: `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"` in `wrangler.jsonc:121` and `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true` in `shared/planFamily.ts:102`. Live `https://skipwait.me/pricing` now says "with a verified card" and the live `/plans` chunk says "verified card required" (`16db0a40e`).

The lock behind that copy is still the one D-127 deleted (`20c9d3769`):
- `openCycleTx` (`server/creditCycles.ts:64-80`) grants the three free referrals regardless of card ("The D-079 flag is retired and intentionally not read here", `:73`).
- `creditSummaryFromWallet` (`server/db.ts:6341-6361`) hardcodes `freeCreditsLocked: false`, and `server/adminSupport.ts:139` repeats it.
- The client entry point restored by `FREE-credits-card-build` (PR #4822, `af678ec59`) shows `CardValidationAction` only when `isFreeCardLocked` is true (`SeekerCreditsCard.tsx:82`, `PlansV2.tsx:95,105`); because the server never reports locked, `/plans` always shows "Start with 3 free" and "Validate your card" never appears.
- `server/creditCycles.cardValidation.test.ts:29-37` and `server/db.cardValidation.test.ts:49-61` pin D-127's retirement.

Full evidence: D-1259 (1).

**The person's moment (D-454).** A seeker reads that the three free referrals need a verified card, or sees no request for one and wonders whether their free month is actually active. One truthful state is shown in both places (Hirsh, Mar & Peterson 2012: uncertainty about a cost is reduced by a plain statement of what is required and what is free).

**The principle.** Make the rule the owner already turned on true in the product, with honest copy that was already shipped: a locked month says exactly that and offers the one free card check; a validated month says nothing about a card.

## What to build (`owns`)

**`server/creditCycles.ts` — open a Free cycle locked under the switch.**
- In `openCycleTx`, for a `job_seeker` Free cycle (`!input.subscriptionId && input.plan === "free"`), when `freeCreditsRequireCardValidation()` is on and `input.cardValidatedAt` is absent, open the month with no allowance and no `plan_grant` row (the shape D-079 had: zeroed allowance, same cycle key, once per month).
- A monthly roll for an unvalidated Free wallet rolls into the same locked month.
- Keep the existing validation heal (`grantFreeCycleOnValidationTx`) and `seekerCycleDue` behaviour: once the provider confirms a card, the current month is granted once under the same cycle key.

**`server/db.ts` and `server/adminSupport.ts` — report the lock truthfully.**
- `creditSummaryFromWallet` reports `freeCreditsLocked: true` for a Free job seeker with no validated card while the switch is on (and false with a validated card or the switch off).
- The admin support wallet read (`adminSupport.ts:139`) reports the same fact.

**`server/billingSettings.ts` — the comment.**
- `freeCreditsRequireCardValidation` is no longer a retired flag: update its comment to name the D-219 (3) rule and `wrangler.jsonc:121` / `src/worker.ts`.

**`server/creditCycles.cardValidation.test.ts` and `server/db.cardValidation.test.ts` — re-point the D-127 pins red-first.**
- With `FREE_CREDITS_REQUIRE_CARD_VALIDATION=true`: a new Free seeker's first cycle opens locked (monthlyAllowance 0, no plan grant) and the summary reports `freeCreditsLocked: true`, `cardValidated: false`; a monthly roll opens locked; after a provider-confirmed card the month grants once and the summary reports `freeCreditsLocked: false`.
- With the switch `false`: every existing D-127 behaviour holds byte-for-byte (first cycle grants 3, monthly roll grants 3).
- The validation heal's idempotence and "refuses a cycle that is behind" tests stay.

**This packet**, **`docs/plans/tasks/1468-FREE-credits-card-gate.json`** and **`docs/plans/assignments.json`:** status and evidence only.

**Not in scope:**
- no change to `wrangler.jsonc`, `shared/planFamily.ts`, `shared/moneyCopy.ts`, `shared/earlyBirdOffer.ts` or any copy;
- no client component change: the entry point (`SeekerCreditsCard.tsx`, `PlansV2.tsx`) and its tests are already on main and need no edit unless a test pin is found, which the PR names;
- no new switch, environment key, schema, migration or dependency;
- no price, plan content, money amount, legal text, login, identity, privacy or ranking-order change.

## Acceptance

**Lock behaviour**
- With the switch on, a Free seeker without a validated card has `monthlyAllowance` 0 and `freeCreditsLocked: true`; `/plans` shows "Validate your card" for that state (the client already does when the summary says locked) and the free month stays locked until validation.
- A monthly roll for an unvalidated Free wallet stays locked; a validated wallet opens with its full allowance.
- The Chargebee card webhook and the provider-truth re-read grant the current month once, under the same cycle key, and a repeat signal grants nothing.
- With the switch off, the same tests show today's behaviour (first cycle grants 3 with no card).

**Checks**
- Focused suites (`server/creditCycles.cardValidation.test.ts`, `server/db.cardValidation.test.ts`, `server/chargebeeRoutes.cardValidation.test.ts`, `server/billingSettings.test.ts`, `server/configContract.test.ts`, `shared/planFamily.test.ts`, the two `client/src` card-validation tests), `pnpm check`, the design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main; required CI green on the exact head.
- No auth, money, price, legal, login, identity or privacy change; the rollback is the existing Worker variable.

## Status

- FREE-credits-card-gate: done — 685d5f0e3 — Kimi k3.1 pro · 6381 — 2026-12-25 — branch agent/queue/free-credits-card-gate. Built: `openCycleTx` locks a Free job_seeker cycle with no `cardValidatedAt` under `FREE_CREDITS_REQUIRE_CARD_VALIDATION` on (allowance 0, no plan_grant row), switch-off D-127 and paid plans unchanged; `freeCreditsLockedFor` backs `creditSummaryFromWallet` and the support wallet; the validation heal stays idempotent; D-127 pins re-pointed to D-219 (3). Tests: `creditCycles.cardValidation` 10/10, `db.cardValidation` 4/4, `chargebeeRoutes.cardValidation`, `billingSettings`, `configContract`, `planFamily` and client card tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local Vitest 33,050 passed / 70 skipped with 9 known unrelated flakes; required CI pending exact head. The release leg stays on `FREE-credits-card-release`.
- The owner's release leg (Chargebee TEST-site QA, live readback and the recorded yes) stays on `FREE-credits-card-release` (`docs/plans/FREE-credits-card-release.md`).
