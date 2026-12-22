# FREE-credits-card-build: land the D-219 (3) card-validation entry point behind the off switch (D-1126)

| Field | Value |
|---|---|
| Task / tier | `FREE-credits-card-build` / Tier 2 |
| Lane / branch | `free-credits-card-build` / `agent/queue/free-credits-card-build` |
| Packet | `docs/plans/FREE-credits-card-build.md` |
| Checked | main `e623838a9`, D-1126 |
| Depends on | none |
| Split from | `FREE-credits-card-release` (Tier 1, `owner`) |

## Why

`FREE-credits-card-release` parked the D-219 (3) verified-card rule at `owner` on 20 Dec 2026
(D-939), and its packet puts the owner's yes in an order:

> The owner's yes is the one action: confirm the D-219 (3) verified-card rule is to be enabled,
> **after the client entry point is restored and the Chargebee TEST-site QA passes.**

Both preconditions are unreachable while the row is one owner-parked unit:

- **The entry point is not on `main`.** The D-127 goal-UI migration (`93003de21`) removed the
  sign-up card-validation gate UX, so no client source calls `POST /api/chargebee/card-validation`.
  PR #4111 (`agent/queue/free-credits-card-release`) restored it behind the off switch and is
  finished and green — `SUCCESS` status rollup on `50304cc9f`, `mergeable: MERGEABLE` — but it has
  been a **draft since 20 Dec 2026 20:19Z**, because the row it belongs to is the owner's and no
  session may land any part of it. It is 3201 commits behind `main`.
- **The TEST-site QA cannot run before the screen ships.** The packet's QA proves the hosted
  page opens from the seeker's card, a valid test card validates the wallet and grants the month
  once, a declined card grants nothing, the webhook and provider-truth reconcile agree, and
  nothing settles. None of that can be exercised from a branch nobody lands.

So the owner is being asked to say yes to a money rule whose own screen does not exist, and the
QA that would inform that yes cannot start. D-428 already separates these halves — "build first,
pay at push": work that needs a paid item is built and tested in full up to the step that spends.

## What to build (`owns`)

Land the client entry point on `main`, behind the off switch, carrying PR #4111's content forward
(merging its branch into `main` or rebuilding from it are both fine; its commits are the accepted
build):

- **`client/src/components/SeekerCreditsCard.tsx`** — restore the locked branch, gated on
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` (`shared/planFamily.ts:76`, `false`): a signed-in free
  seeker with no validated card sees one plain **"Validate your card"** action that calls
  `POST /api/chargebee/card-validation` and opens the provider-hosted page; an unavailable page
  shows "Card validation is unavailable right now. Nothing has been charged." Nothing renders
  while the constant is false, so the live card is byte-identical in behaviour.
- **`client/src/pages/PlansV2.tsx`** — the same entry point on the plans surface (PR #4111's
  +47/-1), so the seeker who reads the free allowance can act from there.
- **`client/src/components/seekerCreditsCardValidation.test.tsx`** and
  **`client/src/pages/plansV2CardValidation.test.tsx`** — PR #4111's 88 added test lines, green.
- Captures at 1280 and 390 of the locked state and the unavailable-page state, in the pull request.
- **This packet**: Status line and evidence.

## What this row must not do

- **No switch flip.** `wrangler.jsonc` stays without `FREE_CREDITS_REQUIRE_CARD_VALIDATION`,
  `.env.example` keeps it `false`, and `shared/planFamily.ts:76` keeps
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = false`. The flip and the pins belong to
  `FREE-credits-card-release`, after the owner's yes (D-079, D-434 (3)).
- **No copy change on a live surface.** `shared/moneyCopy.ts`, `shared/earlyBirdOffer.ts` and the
  `/plans` "no card needed" line change only with the flip, because until then the live product
  still grants the free allowance with no card and those lines are true.
- **No provider spend, card or charge** (D-065): the entry point only opens the provider-hosted
  page the server already builds; it never takes a card itself.

## Acceptance

- Red-first: the two component tests fail before the restore (no "Validate your card" action on a
  locked free seeker) and pass after; the constant-false path renders exactly today's card.
- The action posts to the existing `POST /api/chargebee/card-validation` route and opens the
  returned hosted page; while the switch is off the route answers 503 and the UI shows the
  plain unavailable line, never a silent failure.
- 1280 and 390 captures of the locked state and the unavailable state in the pull request.
- `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- No schema, migration, new switch, dependency, price, money rule, legal text, login, identity,
  privacy or ranking-order change.

## After this lands

`FREE-credits-card-release` is then the flip alone, and its own condition becomes executable in
the order the packet states: run the Chargebee TEST-site QA on a page that is already on `main`,
then ask the owner for the yes, then set `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"` in
`wrangler.jsonc` vars and `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`, update the copy lines
and the two pins, and verify live. The rollback stays the flip.

## Sources

- Main `e623838a9`: `docs/plans/FREE-credits-card-release.md` (release condition, `owns`, QA);
  `shared/planFamily.ts:76`; `server/chargebeeRoutes.ts:413-425`; `server/cardValidation.ts:15-40`;
  `client/src/pages/PlansV2.tsx:62`; `docs/plans/assignments.json` (`FREE-credits-card-release`
  `status: "owner"`).
- PR #4111 (`50304cc9f`, draft, `MERGEABLE`, checks `SUCCESS`): its four files and 88 added test
  lines.
- Decisions: D-1126, D-939, D-428, D-399, D-520, D-481, D-219 (3), D-079, D-127, D-434 (3),
  D-153, D-437, D-065, D-082, D-085.

## D-437 precheck (goals, not results)

- A seeker checking their monthly allowance may fear a charge. Reduce uncertainty (Hirsh, Mar &
  Peterson 2012, [psychological entropy](../PSYCHOLOGY.md)): state the correct allowance of 3 free
  referrals a month and explain that only their action opens Chargebee. No card input on SkipWait
  and no payment.
- Offer one **Validate your card** action only with the switch on for a signed-in Free seeker whose
  allowance is explicitly locked and card explicitly unvalidated. Keep the switch-off `/explore`
  link, existing locales and INR/USD prices. Never prompt paid users, referrers or signed-out
  visitors, or infer eligibility from missing data.
- At 320, 390 and 1280 px, aim for a 44 px touch target, visible keyboard focus and an accessible
  alert. Show loading, prevent duplicate activation and offer retry after offline, error or malformed
  responses. Trust checks: one POST per deliberate activation and no navigation on any failure.

## Status

- FREE-credits-card-build: in progress — takeover by GPT-6.3 Astra (Xingchi 6) · 95a8 on 2026-12-23 at `1f529e848`, salvage `a33b891d4`. Chargebee TEST-site QA and owner-approved activation remain separate release work.
