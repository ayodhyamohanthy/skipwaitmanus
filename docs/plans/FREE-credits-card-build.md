# FREE-credits-card-build: D-219 (3) card-validation entry point restored (D-1126)

> **Historical scope:** “Why” through “Acceptance” record the 22 Dec 2026 assumptions at `e623838a9`. [D-1147](../decisions/D-1147.md) supersedes the switch and copy instructions below.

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

D-1126 split out the client work. Landing it is necessary but not sufficient for release:

- **The entry point is not on `main`.** The D-127 goal-UI migration (`93003de21`) removed the
  sign-up card-validation gate UX, so no client source calls `POST /api/chargebee/card-validation`.
  Draft PR #4111 (`50304cc9f`) supplied the client entry point behind the off switch.
- **Full TEST-site QA also needs a real locked allowance.** The release must prove the hosted
  page opens from the seeker's card, a valid test card validates the wallet and grants the month
  once, a declined card grants nothing, the webhook and provider-truth reconcile agree, and
  nothing settles. The current server grants the allowance without validation (see below).

## What to build (`owns`)

Land the client entry point on `main`, behind the off switch, carrying PR #4111's content forward
(merging its branch into `main` or rebuilding from it are both fine; its commits are the accepted
build):

- **`client/src/components/SeekerCreditsCard.tsx`** — restore the locked branch, gated on
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` (`shared/planFamily.ts:76`, `false`): a signed-in free
  seeker with an explicitly locked allowance and unvalidated card sees one plain action,
  **"Validate your card"**. It calls `POST /api/chargebee/card-validation` and opens the hosted page; a failure
  shows "Card validation is unavailable right now. Nothing has been charged." Nothing renders
  while the constant is false, so the live card is byte-identical in behaviour.
- **`client/src/pages/PlansV2.tsx`** — the same entry point on the plans surface (PR #4111's
  +47/-1), so the seeker who reads the free allowance can act from there.
- **`client/src/components/seekerCreditsCardValidation.test.tsx`** and
  **`client/src/pages/plansV2CardValidation.test.tsx`** — PR #4111's 88 added test lines must pass.
- Label the 1280 and 390 locked and unavailable component captures as **fixtures** in the pull request.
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
- The action calls `POST /api/chargebee/card-validation` and opens the returned hosted page.
  With the server flag off, a signed-in request gets 503. The enabled client fixture must show
  the plain unavailable line; with the client switch off there is no action.
- 1280 and 390 fixture captures of the locked and unavailable states in the pull request.
- `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- No schema, migration, new switch, dependency, price, money rule, legal text, login, identity,
  privacy or ranking-order change.

## After landing (23 Dec 2026)

#4823 set both switches true. #4822 restored the client action; #4945 marked this build done.
The [two prerequisites](FREE-credits-card-prerequisites.md) preserve both switches and the locked-account action:
`P0-free-allowance-copy` gives neutral interim wording; `FREE-credits-card-wallet` tests enforcement
in isolation behind a separate server constant that stays false in production.
[FREE-credits-card-release](FREE-credits-card-release.md) stays at `owner` for enforcement after
isolated Chargebee TEST proof and explicit owner approval (D-079).

### Evidence on `fc65794c5` (23 Dec 2026)

- **Release blocker:** `server/db.ts:6317–6320` always returns `freeCreditsLocked: false`.
  Under D-127, `server/creditCycles.ts:64–80` ignores `FREE_CREDITS_REQUIRE_CARD_VALIDATION`
  for the initial Free grant. The flag gates the hosted page, not that grant. **44/44 passed**
  across `server/creditCycles.cardValidation.test.ts:22–51`, `server/db.cardValidation.test.ts:49–61`,
  `server/chargebeeRoutes.cardValidation.test.ts:87–122`, `shared/planFamily.test.ts` and
  `server/billingSettings.test.ts`, confirming current behaviour, not release readiness.
- **Reach:** legacy `client/src/pages/ReferralRequest.tsx:83–92` drops `freeCreditsLocked` and
  `cardValidated` when passing props to `SeekerCreditsCard`. `/ask` uses `Ask`, not that page
  (`client/src/App.tsx:203`). A locked component fixture does not prove a reachable `/ask` flow.
- **Red baseline:** before restoring the UI, PR #4111's two test files (`50304cc9f`) passed 2/5.
  Three tests could not find “Validate your card” (two on `SeekerCreditsCard`, one on `PlansV2`).
  No signed-in provider journey or live verification is established here.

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
- FREE-credits-card-build: takeover — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — branch `agent/queue/free-credits-card-build`; merged current `origin/main` (`a9517efb6`, which includes `RELEASE-nine-switches` PR #4823 turning `FREE_CREDITS_REQUIRE_CARD_VALIDATION` on and `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`). Fixed the red CI: `PlansV2.tsx` now mounts the account check in a child component so `useQuery` is only called when the seeker can be checked, reads `window.location.search` instead of `useSearch`, and renders the retry alert/button without importing `components/goal` (goal boundary); `bandedSales.test.tsx` and `plansV2.config-guard.test.tsx` mock `@/_core/auth` as signed out; `seekerCreditsCard.test.tsx`'s D-127 switch-off pin passes `cardValidationEnabled={false}`; `seekerCreditsCardValidation.test.tsx` mocks the constant false for its switch-off test. Focused suites 143/143 pass (PlansV2, PlansV2Connected, seekerCreditsCard, seekerCreditsCardValidation, plansV2CardValidation, bandedSales, plansV2.config-guard, pricingConsistency, goalBoundary); `pnpm check`, design-token audit and build pass. No switch flip, copy, price, money, login, identity, privacy or legal change by this row.
- FREE-credits-card-build: done — af678ec59 — verified 2026-12-23 by DeepSeek V4.1 Flash 1214 · e3ce — [PR #4822](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4822) (head `918847f27`) merged as `af678ec59`. Restored the D-219 (3) card-validation entry point in `client/src/components/SeekerCreditsCard.tsx` and `client/src/pages/PlansV2.tsx` behind `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD`; fixed the red CI after main `a9517efb6` (nine-switches turned the constant true): `PlansV2` mounts the account check only for a signed-in seeker, reads `window.location.search`, renders the retry alert/button without `components/goal` imports; `bandedSales.test.tsx` and `plansV2.config-guard.test.tsx` mock `@/_core/auth` as signed out; the D-127 switch-off pin passes `cardValidationEnabled={false}`; the validation test mocks the constant false. Focused suites 143/143 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check, scope-check and `pnpm build` pass; full local vitest 31,465 passed with only the 3 known macOS script flakes and 2 load flakes passing alone. Landed after the live release recovered (live API/web `4235a9ec7`, no open incidents). Chargebee TEST-site QA and owner-approved activation remain separate release work.
