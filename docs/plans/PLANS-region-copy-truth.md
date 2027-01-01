# PLANS-region-copy-truth: the /plans "How plans work" disclosure says the price book is set by "your profile location", while it is set by the internet connection's country

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-30000000.md) · `agent/queue/plans-region-copy-truth` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker who opens "How plans work" on `/plans` to understand where the founding-member price comes from is told it is "set by your profile location", a field the page never reads; the book actually follows the internet connection's country at the Cloudflare edge. When the profile and the connection disagree, the seeker is given the wrong reason for the price shown.

## Evidence (31 Dec 2026, origin/main `f319085c95565c7a9910608ed138d50b6382bbed`; code, live Playwright and HTTP readbacks, signed out)

- **The sentence.** `client/src/pages/PlansV2.tsx:231-233`: for the INR book, `"Founding-member prices for India - set by your profile location, confirmed against your card's billing country at checkout."`; for the USD book the same line with `"Founding-member global prices"`. It renders inside the panel opened by the "How plans work" button (`PlansV2.tsx:218-220`, `:226`).
- **What the page actually reads.** `client/src/pages/PlansV2Connected.tsx:25`: `const book: PlanPriceBook = catalog?.currency ?? browserPaymentRoute();`, from `usePlansCatalog(true)` (`:31`). The catalog is `GET /api/plans/catalog`; `server/plansCatalogRoutes.ts:122` sets `const region = regionFromHeader(req.headers[EDGE_COUNTRY_HEADER])` and answers `currencyForRegion(region)`. `shared/billingRegion.ts:1-10` documents the rule: the region comes from Cloudflare's `CF-IPCountry`, rewritten from the edge's `request.cf.country` in `src/worker.ts` so a caller cannot pick one (`:43-45` reads it, `:52-60` sets it). No catalog route, `PlansV2Connected.tsx` or `PlansV2.tsx` code reads a profile location or country.
- **Live proof the book follows the connection country.** Playwright with `locale: "en-US"` and `timezoneId: "America/New_York"`, 1280x800, `https://skipwait.me/plans` from this India connection: still the India book — `₹229 / month`, `₹899 / month`, `₹1,299 / month · by application`, extras `₹49 / ₹199 / ₹399 / ₹799`. `GET https://skipwait.me/api/plans/catalog` on the same connection answered 200 `{"region":"IN","currency":"INR",...}`; the same request with a caller-sent `CF-IPCountry: US` header also answered `"currency":"INR"` (the Worker rewrites the header from the edge). On the same connection `/explore` describes the same default truthfully: "Set from your internet connection's country".
- **Why it matters (D-153, D-122, D-007).** D-153 binds a page to promise only what works today; the explanation of where the price book comes from is a factual claim a seeker relies on. D-122 records the owner's draft rule for the real book (billing country of the payment method cross-checked with profile country, "never by IP alone", flag OFF); whichever rule the owner settles, the current sentence is false today and this row corrects the copy only.
- **Not covered** (31 Dec 2026, origin/main `f319085c9`; `docs/plans/rows/`, `docs/decisions/` and the open pull requests' changed files checked): "profile location" and "Founding-member prices" appear only in `PlansV2.tsx`, `PlansV2.test.tsx` and D-122; `PLANS-four-col-toggle` (D-477) is the card layout; `PLANS-billing-link` (row 2110), `PLANS-claim-signin-return` (D-776), `PLANS-cancelled-return-notice` (D-1357) and the `MONEY-free-card-claims*` rows are other lines; no open PR touches `PlansV2.tsx` or `PlansV2.test.tsx`.

## What to build (`owns`)

`client/src/pages/PlansV2.tsx`, `client/src/pages/PlansV2.test.tsx`, this packet and its row file.

- In `PlansV2.tsx:232-233`, replace `set by your profile location` with `set by your internet connection's country` in both sentences, keeping `Founding-member prices for India -` / `Founding-member global prices -`, `confirmed against your card's billing country at checkout.` and every price, card and layout unchanged.
- Add a red-first pin in `PlansV2.test.tsx`: the opened "How plans work" panel states the connection-country sentence and contains no `profile location`, for both `book="INR"` and `book="USD"`; the test fails before the copy change and passes after, and the existing explanation-line cases at `:119-126` stay green (keep the `"Founding-member prices for India"` substring expectation intact).

**Not in scope:** prices, price-book selection or region logic (D-122, D-115, D-219), checkout, billing-country handling, the price book's source, copy elsewhere, routes, API, server, schema, migration, switch, environment key, dependency, money, login rule, identity, privacy, legal text or ranking order.

## Acceptance

- Both `/plans` "How plans work" sentences say `set by your internet connection's country` with no `profile location`; the panel's other lines, prices and cards are unchanged; `pnpm check`, the affected test file (`PlansV2.test.tsx`), and required CI on the exact head pass (D-082).
- No runtime change beyond the two copy strings and the pin; no price, price-book, config, switch, schema, migration, env-key, dependency, money, login, identity, privacy, legal-text or ranking-order change.

## Status

- PLANS-region-copy-truth: in progress — DeepSeek v4.1 Flash · 100d — 2026-12-31 — branch agent/queue/plans-region-copy-truth
- PLANS-region-copy-truth: done — 1e693805df — DeepSeek v4.1 Flash · 100d — 2026-12-31 — branch agent/queue/plans-region-copy-truth — both `/plans` "How plans work" sentences now read "set by your internet connection's country" with no "profile location" (`PlansV2.tsx:232-233`); red-first pin in `PlansV2.test.tsx` failed on the old sentence and passes after (`PlansV2.test.tsx` 24/24, with `plansV2.config-guard` 27/27 and the other plans tests 90/90); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; no price, region, checkout, server/API, schema, switch, env, dependency, money, login, identity, privacy, legal or ranking change.
