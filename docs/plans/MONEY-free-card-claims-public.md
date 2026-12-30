# MONEY-free-card-claims-public: the live /pricing category summary and the live public MCP how_it_works cost line state the free monthly allowance without the verified-card condition production requires

Registered by CEO review D-400000 (D-085, D-515 stand-in, money and funnel numbers focus), 30 Dec 2026,
origin/main `e0a0c2c05`, live web/API `7698585a73`. Tier 2, `syncedTo: D-400000`, `dependsOn: []`.

**Human:** a visitor, crawler or AI assistant that reads the pricing page or calls the public MCP is told
there is a free monthly allowance of referral requests and never told it unlocks only after a verified card
(D-219 (3), D-079, D-1259). On production a Free seeker without a validated card opens locked at 0
allowance, yet `/pricing`'s own category summary and the MCP `how_it_works` cost answer state the allowance
without the condition; the `/pricing` Free card directly below the summary says a verified card is required.

## Evidence, 30 Dec 2026

- **Production requires a verified card.** `wrangler.jsonc:124` sets
  `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102` sets
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true` (`:103` `FREE_ALLOWANCE_NO_CARRY_FORWARD = true`);
  `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` = "3 free referrals a month at any level with a verified
  card; no carry-forward."; live `/pricing`'s Free card reads that sentence.
- **The `/pricing` category summary omits the condition.** `shared/landingContent.ts:49`
  `PRICING_CATEGORY_SUMMARY` = "skipwait.me is a job referral platform; referral requests come with a free
  monthly allowance, and paid plans add more." It is rendered at
  `client/src/pages/goal/pricing/GoalPricing.tsx:91` on `/pricing` (`client/src/pages/Pricing.tsx:1-7`,
  prerendered by `scripts/prerender-public-pages.tsx:137`). Cache-busted `GET https://skipwait.me/pricing`
  (30 Dec 2026, web/API `7698585a73`) serves it in the page HTML directly under
  `<h1>Know what a referral request costs.</h1>`; the whole page carries one "with a verified card" (the
  Free card, the next section: "3 free referrals a month at any level with a verified card; no
  carry-forward.").
- **The public MCP cost line omits the condition.** `POST https://skipwait.me/api/mcp/public` with
  `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"how_it_works","arguments":{}}}` answers
  200 with `cost: "Seekers get a free monthly allowance of referral requests; current prices are only on
  https://skipwait.me/pricing. Employees are never paid."` (30 Dec 2026, live API `7698585a73`). Code:
  `server/publicMcp.ts:121` inside `HOW_IT_WORKS`, returned for `how_it_works` (`:249-252`), served at
  `PUBLIC_MCP_PATH` = `/api/mcp/public` (`:24`, `registerPublicMcpRoutes`). No other free/card/cost wording
  exists in the file (`grep -n "free\|card\|allowance\|cost" server/publicMcp.ts` matches lines 105 and 121
  only).
- **Not covered by the adjacent rows.** D-150000's row `docs/plans/rows/150000-MONEY-free-card-claims.json`
  owns `shared/moneyCopy.ts`, `shared/publicRoutes.ts`, `client/src/content/guides.ts`, `guidesEs.ts`,
  `guidesPtBr.ts`, their tests, `shared/landingContentEs.ts`, `landingContentPtBr.ts`,
  `scripts/prerender-public-pages.tsx` and the pinned tests — not `shared/landingContent.ts`, not
  `client/src/pages/goal/pricing/*`, not `server/publicMcp.ts`. D-270000's row owns
  `client/src/content/guidesHi.ts` and its test; D-160000's row owns `client/public/llms.txt`,
  `llms-full.txt` and `scripts/llmsTxt.test.ts`; D-90000's row owns `scripts/prerender-public-pages.tsx` and
  its test only. Open PR #4161 touches `shared/landingContent.ts` for the nav shell and does not change
  `PRICING_CATEGORY_SUMMARY`; no open PR touches `server/publicMcp.ts`; every row that owns
  `server/publicMcp.ts` (0067, 0080, 1169, 1208, 1494, 1558, 1592, 1630) is `done`.
- **Tests today.** `client/src/pages/goal/pricing/pricingCategorySummary.test.tsx:17-24` imports
  `PRICING_CATEGORY_SUMMARY` and asserts it renders before the prices; no content pin.
  `server/publicMcp.test.ts:306-329` pins privacy, the pricing link, no price, the assistants surface and the
  sign-in step; it pins nothing about the allowance sentence. `scripts/prerenderPublicPages.test.ts:337`
  pins only the nav summary `shared/landingContent.ts:77` ("The free monthly allowance, extra referral
  requests, ..."), not the category summary at `:49`.

## What to build (`owns`)

`shared/landingContent.ts`, `shared/landingContent.test.ts`,
`client/src/pages/goal/pricing/pricingCategorySummary.test.tsx`, `server/publicMcp.ts`,
`server/publicMcp.test.ts`, this packet and its row file.

- **`PRICING_CATEGORY_SUMMARY`** (`shared/landingContent.ts:49`): state the verified-card condition from the
  `shared/planFamily` mirror while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true, for example
  `skipwait.me is a job referral platform; referral requests come with a free monthly allowance with a verified card, and paid plans add more.`
  (a single sentence keeping the category definition first and "paid plans add more" last); with the mirror
  off it reverts byte-for-byte to today's sentence. Leave `shared/landingContent.ts:77` (the nav summary,
  pinned at `scripts/prerenderPublicPages.test.ts:337`) unchanged: it names the pricing page's contents, not
  a term.
- **`HOW_IT_WORKS.cost`** (`server/publicMcp.ts:121`): state the same fact, for example
  `Seekers get ${FREE_ALLOWANCE_LINE} Current prices are only on ${SITE}/pricing. Employees are never paid.`
  derived from `shared/moneyCopy.ts` so it cannot drift from `/pricing`; keep the pricing link and the
  "Employees are never paid" clause. Do not add a rupee or dollar figure.

## Red-first test (fails before the change)

- `shared/landingContent.test.ts` (and/or `client/src/pages/goal/pricing/pricingCategorySummary.test.tsx`):
  while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true, `PRICING_CATEGORY_SUMMARY` names the verified card;
  with the mirror mocked false the old sentence returns; no other landing text changes.
- `server/publicMcp.test.ts`: `how_it_works` `cost` carries the verified-card condition (and the
  no-carry-forward fact or the `FREE_ALLOWANCE_LINE` wording) and never states the unconditional "free
  monthly allowance" sentence; keep the existing pins at `:306-329` green (privacy, the pricing link, no
  currency figure, the live grant surface, the sign-in step).

## 10/10 precheck (D-437)

- **Truth (D-153):** both public surfaces state the same condition as `/pricing`'s Free card and
  `FREE_ALLOWANCE_LINE`; with the mirror off nothing changes.
- **Any device and reader:** copy-only inside the existing `/pricing` paragraph and MCP JSON; the live no-JS
  HTML carries the corrected sentence at 320, 390 and 1280, and the MCP answer stays valid JSON at the same
  shape.
- **Accessibility and SEO:** no heading, link, route, structured-data or tool-schema change.

## Acceptance

- The red-first pins fail before and pass after; `shared/landingContent.test.ts`,
  `client/src/pages/goal/pricing/pricingCategorySummary.test.tsx` and `server/publicMcp.test.ts` are green;
  `pnpm check` and required CI on the exact head pass (D-082).
- Live readback after release: `GET https://skipwait.me/pricing` states the verified-card condition in the
  category summary, and `POST https://skipwait.me/api/mcp/public` `how_it_works` `cost` does the same.

## Out of scope

`shared/moneyCopy.ts`, the guides and their tests, the llms files, `shared/publicRoutes.ts`,
`scripts/prerender-public-pages.tsx`, `client/src/pages/goal/pricing/GoalPricing.tsx` (it renders the
constant unchanged), prices, plan contents, money rules, legal text, login, identity, privacy, routes, API,
server behaviour, schema, migrations, switches, environment keys, dependencies and ranking order.

## Status

- MONEY-free-card-claims-public: done — ad574bd5c — DeepSeek V4.1 Flash 1214 · aab4 — 2026-12-30 — branch agent/queue/money-free-card-claims-public; `PRICING_CATEGORY_SUMMARY` gates the verified-card condition on `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` (reverts byte-for-byte off) and `HOW_IT_WORKS.cost` uses `FREE_ALLOWANCE_LINE` from `shared/moneyCopy.ts`; red-first pins in `shared/landingContent.test.ts`, `client/src/pages/goal/pricing/pricingCategorySummary.test.tsx` and `server/publicMcp.test.ts` failed before (3) and pass after (43/43); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `287cc47a60`; exact-head CI and post-release live readback pending.
