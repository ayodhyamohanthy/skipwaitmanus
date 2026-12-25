# FREE-credits-card-release: the D-219 (3) verified-card rule for the free allowance is built server-side behind an off switch with no finishing row (D-939)

| Field | Value |
|---|---|
| Task / tier | `FREE-credits-card-release` / Tier 1 |
| Lane / branch | `free-credits-card-release` / `agent/queue/free-credits-card-release` |
| Depends on | none |
| Tracked issue | none (D-219 (3), D-079; CEO review D-939) |
| Checked | main `5989e243c`, D-939 |

## Why

D-219 (3) (owner freeze, Oct 25 2026) sets the free allowance: "3 referrals a month for everyone at
any level, Executive included, with a verified card (anti-spam), no carry-forward, on top of paid
bundles." D-079 (Oct 19 2026) built the card validation: the provider owns the check (Chargebee's
hosted manage-payment-sources page, auto-voided verification, nothing settles), the server stores
only `cardValidatedAt`, and the switch `FREE_CREDITS_REQUIRE_CARD_VALIDATION` ships off with
"production enablement only on the owner's yes after QA on the Chargebee test site."

Today the switch is off and no queue row or open pull request flips it:

- `shared/planFamily.ts:76` `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = false` (comment: D-079's card
  check is built behind `FREE_CREDITS_REQUIRE_CARD_VALIDATION`, which is off in production, "so no
  card is required today. Flip this with that switch; shared/planFamily.test.ts fails if the two
  disagree").
- `.env.example:320` `FREE_CREDITS_REQUIRE_CARD_VALIDATION=false`; `wrangler.jsonc` vars carry no
  `FREE_CREDITS_REQUIRE_CARD_VALIDATION` key; `src/worker.ts:23` forwards it;
  `server/billingSettings.ts:55-56` reads it.
- `server/cardValidation.ts:15-40` creates the hosted page and re-reads provider truth;
  `server/chargebeeRoutes.ts:413-425` `POST /api/chargebee/card-validation` answers 503 while off;
  `:541-551` handles the card-validation webhook event; `server/creditCycles.ts:137,214` gates the
  free cycle grant on the flag and `cardValidatedAt`; `server/db.ts:6321-6364` marks the wallet
  validated and grants the month; `server/privateReferralRoutes.ts:262` reconciles on the return path.
- `shared/planFamily.test.ts:163-171` pins the constant false and the env false;
  `server/billingSettings.test.ts:29-32` covers the flag reader.
- `client/src/pages/PlansV2.tsx:62` renders "no card needed" while the constant is false;
  `shared/moneyCopy.ts:28,30` and `shared/earlyBirdOffer.ts:13` omit "with a verified card".
- No client source calls `/api/chargebee/card-validation`: the D-127 goal-UI migration (`93003de21`)
  removed the sign-up card-validation gate UX ("Card validation moves to first purchase; the
  server-side card-check env stays OFF").
- No queue row or open pull request flips the switch (board and open PRs checked 20 Dec 2026;
  `QA-demo-test-billing-release` is the Chargebee TEST demo billing switch, not this one).
- The earlier D-481 recounts (D-619, D-641, D-724, D-766, D-823) missed it: the switch is
  `FREE_CREDITS_REQUIRE_CARD_VALIDATION` (an env string in `.env.example`, not `*_ENABLED`) and the
  mirror constant is `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` (not `*_ENABLED`).

So the frozen pricing rule and the live product disagree: the live product grants 3 free referrals a
month with no card and `/plans` says "no card needed", while the built server-side card check has no
finishing row.

## Release condition (owner)

The row is parked at `owner` for the owner's yes (D-079; D-434 (3) money rules). The owner's yes is
the one action: confirm the D-219 (3) verified-card rule is to be enabled, after the client entry
point is restored and the Chargebee TEST-site QA passes. No real card, no real charge (D-065).

## What to build (`owns`) when the row is picked

- **`client/src/components/SeekerCreditsCard.tsx`** and the free-allowance surface on `/plans`:
  restore the card-validation entry point removed in D-127's goal-UI migration, shown only while
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true (a signed-in free seeker with no validated card
  sees one plain action that calls `POST /api/chargebee/card-validation` and returns to
  `/plans?card-validation=return`; the provider-hosted page does the check and nothing settles).
  Captures at 1280 and 390.
- **`wrangler.jsonc`**: set `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"` in vars (`.env.example`
  stays false; setting it false is the rollback).
- **`shared/planFamily.ts`**: set `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true` so the copy lines
  (`shared/moneyCopy.ts:28,30`, `shared/earlyBirdOffer.ts:13`, `client/src/pages/PlansV2.tsx:62`)
  say "with a verified card" / "verified card required".
- **`shared/planFamily.test.ts`** and **`server/configContract.test.ts`**: update the pins to the
  flipped values (the env true in `wrangler.jsonc`, false in `.env.example`; the constant true).
- **`docs/qa/free-credits-card-release.md`**: record the release evidence.
  - Chargebee TEST-site QA on the D-393 sandbox: the hosted card-validation page opens for a signed-in
    free seeker; a valid test card validates the wallet and grants the current free month once; a
    declined card grants nothing; the webhook and the provider-truth reconcile both set
    `cardValidatedAt`; nothing settles and no real card is used (D-065); the free allowance stays 3 a
    month at any level with no carry-forward; a paid plan's included referrals are unchanged.
  - 1280/390 captures of the entry point, the return state and the locked state.
  - Live readback after the flip: a fresh free seeker sees the card action and no free referrals are
    granted before validation; a validated wallet gets the month once; the 24 h Sentry watch follows
    the flip as monitoring (D-497, no date gate).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Rollback: set `FREE_CREDITS_REQUIRE_CARD_VALIDATION` false (or remove it) in `wrangler.jsonc` and
`FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = false` in `shared/planFamily.ts`; the copy lines revert and
the free allowance is granted with no card as today.

No schema, migration, new switch, dependency, price, legal text, login, identity, privacy or
ranking-order change. The free allowance stays 3 a month at any level with no carry-forward.

## 10/10 precheck (D-437)

- **Any seeker** on desktop or phone sees one plain card-validation action only when the rule is on,
  and the provider-hosted page does the check without charging anything.
- **Truth:** the copy says "with a verified card" only when the switch is on; the grant happens once
  per month after provider-confirmed validation; a declined card grants nothing.
- **First page and other inputs unchanged:** paid plans, included referrals, the free allowance
  count, no carry-forward and the D-034/D-047 spend rules are unchanged.
- **Failure stays honest:** a provider error or a missing validation leaves the free month locked
  with a plain message and the retry action; no silent grant.
- **No new cost or risk:** reuses the built Chargebee card-validation page and webhook; no new
  provider, dependency, table, key or paid service; never a real card or real charge (D-065).

## Acceptance

- The owner's yes recorded in this packet; the client entry point restored with 1280/390 captures;
  the Chargebee TEST-site QA recorded in `docs/qa/free-credits-card-release.md`; the switch and the
  constant flipped together with the pins updated; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082); live
  readback after deploy.
- No schema, migration, new switch, dependency, price, legal text, login, identity, privacy or
  ranking-order change.

## Sources

- Main `5989e243c`: `shared/planFamily.ts:70,76`; `.env.example:314-320`; `wrangler.jsonc` vars;
  `src/worker.ts:23`; `server/billingSettings.ts:55-56`; `server/cardValidation.ts:15-40`;
  `server/chargebeeRoutes.ts:413-425,541-551`; `server/creditCycles.ts:137,214`;
  `server/db.ts:6117-6119,6321-6364`; `server/privateReferralRoutes.ts:262`;
  `shared/planFamily.test.ts:163-171`; `server/billingSettings.test.ts:29-32`;
  `client/src/pages/PlansV2.tsx:62`; `shared/moneyCopy.ts:28,30`; `shared/earlyBirdOffer.ts:13`;
  commit `93003de21` (D-127 goal-UI migration).
- Decisions: D-219 (3), D-079, D-127, D-481, D-434 (3), D-153, D-437, D-085.

## Status

- FREE-credits-card-release: owner — registered by CEO review (D-939), 2026-12-20. Waits for the
  owner's yes to the D-219 (3) verified-card rule; then the client entry point, Chargebee TEST-site
  QA and the flip.
- FREE-credits-card-release: split — CEO review D-1126 — 2026-12-22. This row is now the flip alone.
  The client entry point moved to `FREE-credits-card-build` (`docs/plans/FREE-credits-card-build.md`),
  which lands it on `main` behind the off switch, so the release condition can finally run in the
  order this packet states: the Chargebee TEST-site QA on a page that is already on `main`, then the
  owner's yes, then `FREE_CREDITS_REQUIRE_CARD_VALIDATION` and
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` with the copy lines and the two pins. The build existed
  and was green the whole time — PR #4111, `MERGEABLE`, checks `SUCCESS` — as a draft no session
  might land, because this row is the owner's and held the build half with it.


- FREE-credits-card-release: flip already live — CEO review D-1256 — 2026-12-25. `RELEASE-nine-switches`
  (`2dee7b0a9`, 23 Dec 2026, owner order) set `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `true` in `wrangler.jsonc:121`
  and `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` `true` in `shared/planFamily.ts:102`; the client entry point landed as
  PR #4822 (`af678ec59`, `FREE-credits-card-build` done). The server lock was still retired by D-127, so
  `FREE-credits-card-gate` (D-1256, `docs/plans/FREE-credits-card-gate.md`) restores it under the on switch. This row
  keeps `owner` for the Chargebee TEST-site QA, the live 1280/390 readback and the recorded owner yes.
