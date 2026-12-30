# MONEY-free-card-claims: the short free-allowance sentence and hardcoded public claims omit the verified-card condition production requires

Registered by CEO review D-150000 (D-085, D-515 stand-in, money and funnel numbers focus), 30 Dec 2026,
origin/main `bfec5966a9`, live web+API `47fd77c4b4`. Tier 2, `syncedTo: D-150000`, `dependsOn: []`.

**Human:** a job seeker reading `/pricing`, `/help`, a guide, a search description or the employer snapshot
is told "3 free referrals every month" with no mention that the free allowance unlocks only after a
verified card (D-219 (3), D-079, D-1259). On `/pricing` the free card states "with a verified card; no
carry-forward" while the balance section on the same page says "3 free referrals every month; extra
referral requests use your balance." — a seeker who trusts the short sentence plans around an allowance
that stays locked (0 allowance, 0 remaining) until card validation.

## Evidence, 30 Dec 2026

- **Production requires a verified card.** `wrangler.jsonc:124` sets
  `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102` sets
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`; D-1259 records the restored D-219 (3) gate (a Free
  seeker cycle without `cardValidatedAt` opens locked: 0 allowance, 0 remaining, no `plan_grant` row).
  `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` and `:30` `FREE_ALLOWANCE_EVERY_MONTH` already gate on
  the imported mirror (`:14`).
- **The shared short sentence omits it.** `shared/moneyCopy.ts:60`
  `export const FREE_ASKS_CHIP = \`${FREE_ASKS_PER_MONTH} free referrals every month\`;` — no card
  condition; `:63` `ASK_COST_SENTENCE = \`${FREE_ASKS_CHIP}; extra referral requests use your balance.\``;
  `:105` `MONEY_SENTENCE` and `:108` `MONEY_SENTENCE_SHORT` inherit it.
- **Live readbacks (`https://skipwait.me`, 30 Dec 2026, web+API `47fd77c4b4`):**
  - `/pricing`: free card "3 free referrals a month at any level with a verified card; no carry-forward.";
    "How referral requests use your balance" says "3 free referrals every month; extra referral requests
    use your balance." (no card condition).
  - `/help`: "Does asking for a referral cost anything? 3 free referrals every month; extra referral
    requests use your balance…" — 0 "verified card" hits on the page.
  - `/what-is-skipwait`: meta description "… Nobody is paid. 3 free a month."; body "you get 3 free
    referrals every month" and "Job seekers get 3 free referral requests every month." — 0 card hits.
  - `/job-referral-platforms`: meta description "… 3 free referrals a month."; body "you get 3 free
    referrals every month" twice — 0 card hits.
  - `/how-to-get-a-referral-without-knowing-anyone`: body "You get 3 free referrals every month" twice —
    0 card hits.
- **Hardcoded sites:** `shared/publicRoutes.ts:52,54-57` meta descriptions; `client/src/content/guides.ts`
  `:68,164,315,335,362,381,409,625,700,756,762,812,862,897,917,1000`;
  `client/src/content/guidesEs.ts:83,160`; `client/src/content/guidesPtBr.ts:84,161`;
  `shared/landingContentEs.ts:35`; `shared/landingContentPtBr.ts:35`;
  `scripts/prerender-public-pages.tsx:383` (production `/employer` snapshot says "seekers get 3 free
  referrals every month").
- **Tests today:** `server/moneyCopy.test.ts:11,21,24` pins the unconditioned strings;
  `client/src/pages/policyPages.test.tsx:29,149`, `client/src/pages/explore.test.tsx:614`,
  `client/src/components/plans/planCatalog.test.ts:32`, `scripts/referralCopyPrep.test.ts:89` use/pin the
  old wording; no test pins the condition on the short sentence, guides, route descriptions,
  Spanish/Portuguese landing answers or the employer snapshot.

## What to build (`owns`)

`shared/moneyCopy.ts`, `shared/moneyCopy.test.ts`, `server/moneyCopy.test.ts`, `shared/publicRoutes.ts`,
`shared/publicRoutes.test.ts`, `client/src/content/guides.ts`, `client/src/content/guidesEs.ts`,
`client/src/content/guidesPtBr.ts`, `client/src/content/guidesEs.test.ts`,
`client/src/content/guidesPtBr.test.ts`, `shared/landingContentEs.ts`, `shared/landingContentPtBr.ts`,
`shared/landingContentEs.test.ts`, `shared/landingContentPtBr.test.ts`,
`scripts/prerender-public-pages.tsx`, `scripts/prerenderPublicPages.test.ts`,
`client/src/pages/policyPages.test.tsx`, `client/src/pages/explore.test.tsx`,
`client/src/components/plans/planCatalog.test.ts`, `scripts/referralCopyPrep.test.ts`, this packet and its
row file.

- **`shared/moneyCopy.ts`:** make `FREE_ASKS_CHIP` state the condition from the existing mirror:
  ``export const FREE_ASKS_CHIP = `${FREE_ASKS_PER_MONTH} free referrals every month${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " with a verified card" : ""}`;``
  so `ASK_COST_SENTENCE`, `MONEY_SENTENCE` and `MONEY_SENTENCE_SHORT` inherit it. Keep
  `FREE_ALLOWANCE_LINE` and `FREE_ALLOWANCE_EVERY_MONTH` as they are; with the mirror off the short
  sentence reverts byte-for-byte to today's wording. Update the comment beside the chip.
- **`shared/publicRoutes.ts:52,54-57`:** derive the free-allowance words in those descriptions from
  `FREE_ASKS_CHIP` (or the same mirror) so none hardcodes "3 free a month" / "3 free referrals a month"
  without the condition; keep every route, title, slug and other description word unchanged.
- **`client/src/content/guides.ts` (`:68,164,315,335,362,381,409,625,700,756,762,812,862,897,917,1000`),
  `guidesEs.ts` (`:83,160`), `guidesPtBr.ts` (`:84,161`):** add the verified-card condition to every
  free-allowance claim when `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true — English from
  `FREE_ASKS_CHIP` or the same gated phrase; Spanish "con una tarjeta verificada"; Portuguese
  "com um cartão verificado" — leaving the rest of each sentence, link, FAQ and answer unchanged; with
  the mirror off the text is unchanged.
- **`shared/landingContentEs.ts:35`, `shared/landingContentPtBr.ts:35`:** the same gated condition in
  the "¿Cuánto cuesta?" / "Quanto custa?" answers (mirroring the English `ASK_COST_SENTENCE`), rest of
  the answer unchanged.
- **`scripts/prerender-public-pages.tsx:383`:** use `FREE_ASKS_CHIP` in the production `/employer`
  snapshot rather than the hardcoded "3 free referrals every month"; the on-sale branch inherits the
  chip too.

## Red-first tests (each fails before the change)

- `shared/moneyCopy.test.ts` and `server/moneyCopy.test.ts`: `FREE_ASKS_CHIP`, `ASK_COST_SENTENCE`,
  `MONEY_SENTENCE` and `MONEY_SENTENCE_SHORT` carry "with a verified card" while
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true, never "no card needed"; `FREE_ALLOWANCE_LINE` and
  `FREE_ALLOWANCE_EVERY_MONTH` stay as they are.
- `shared/publicRoutes.test.ts` (new): every route description that states the free allowance carries
  the condition while the mirror is true.
- `client/src/content/guidesEs.test.ts`, `guidesPtBr.test.ts` and `shared/landingContentEs.test.ts`,
  `landingContentPtBr.test.ts`: the free-allowance claims carry the translated condition; with
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` mocked false the old wording returns.
- `scripts/prerenderPublicPages.test.ts`: the production `/employer` snapshot carries "with a verified
  card" while the mirror is true (the `/plans` pin from D-90000 stays green).
- Update exact-string assertions in `client/src/pages/policyPages.test.tsx`,
  `client/src/pages/explore.test.tsx`, `client/src/components/plans/planCatalog.test.ts` and
  `scripts/referralCopyPrep.test.ts` to the new wording without weakening their intent.

## 10/10 precheck (D-437)

- **Truth (D-153):** every short money sentence and public claim states the verified-card condition the
  production switch enforces; with the mirror off it reverts byte-for-byte to today's wording.
- **Any entry path and device:** `/pricing`, `/help`, the guides, the landing FAQ and the
  `/employer` snapshot read the same condition at 320, 390/393 and 1280; no layout or control changes.
- **Accessibility and SEO:** the meta descriptions remain truthful standalone copy; no link, heading or
  structured-data change.
- **Empty, error, offline:** copy-only; no state renders differently beyond the added condition.

## Acceptance

- Red-first pins above fail before and pass after; `shared/moneyCopy.test.ts`, `server/moneyCopy.test.ts`,
  `shared/publicRoutes.test.ts`, the guides/landing tests, `scripts/prerenderPublicPages.test.ts`,
  `client/src/pages/policyPages.test.tsx`, `client/src/pages/explore.test.tsx` and
  `client/src/components/plans/planCatalog.test.ts` are green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `pnpm build` and required CI on the exact head
  pass (D-082).
- After release, live `/pricing`'s balance section, `/help`'s cost answer, `/what-is-skipwait`'s meta
  and any guide page name the verified card (readback links in the packet Status).

## Not in scope

`client/src/pages/PlansV2.tsx` (free card already shows "verified card required" beside the count), the
`/plans` snapshot fixed by D-90000, rendered layout/token changes, open PR #6437's files
(`client/src/pages/Plans.tsx`, `client/src/pages/pricingConsistency.test.tsx`,
`docs/qa/firstvisit-pricing-consistency.md`, `shared/planFamily.ts`), `shared/planFamily.ts`,
`wrangler.jsonc`, any route, API, server, schema, migration, switch, environment key, dependency, price,
plan contents, money rule, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `bfec5966a9`: `shared/moneyCopy.ts:14,28,30,60,63,105,108`;
  `shared/planFamily.ts:102`; `wrangler.jsonc:124`; `shared/publicRoutes.ts:9-11,52,54-57`;
  `client/src/content/guides.ts:68,164,315,335,362,381,409,625,700,756,762,812,862,897,917,1000`;
  `guidesEs.ts:83,160`; `guidesPtBr.ts:84,161`; `shared/landingContentEs.ts:35`;
  `shared/landingContentPtBr.ts:35`; `scripts/prerender-public-pages.tsx:383`;
  `server/moneyCopy.test.ts:11,21,24`; `client/src/pages/policyPages.test.tsx:29,149`;
  `client/src/pages/explore.test.tsx:614`; `client/src/components/plans/planCatalog.test.ts:32`.
- Live, 30 Dec 2026 (web+API `47fd77c4b4ac717b6a6d271a8f6663e6f10cbfc3`): `/pricing`, `/help`,
  `/what-is-skipwait`, `/job-referral-platforms`, `/how-to-get-a-referral-without-knowing-anyone`
  readbacks recorded in the decision evidence above.
- Related rows and decisions: D-150000, D-90000, D-1259, D-22000, D-219, D-079, D-153, D-443, D-437,
  D-434, D-200, D-085, D-515; `PLANS-snapshot-verified-card`, `FLAGS-stale-comments`,
  `FREE-credits-card-release` (owner), `FREE-credits-card-gate` (done).

## Status

- MONEY-free-card-claims: in progress — DeepSeek · a576 (takeover from DeepSeek V4.1 Flash · ad36, D-520 (3)) — 2026-12-30 — branch agent/queue/money-free-card-claims — merged origin/main `8df53b9e96`; focused 12 files / 227 tests pass; `pnpm check`, design-token audit and `pnpm build` next.
- MONEY-free-card-claims: done — cd41af3608 — DeepSeek · 0152 — 2026-12-30 — verification re-sync (D-986): PR #7059 merged as cd41af3608 (in main); merged tree carries `FREE_ASKS_CHIP` built from the mirror with " with a verified card" (`shared/moneyCopy.ts:63`) and the gated condition in `shared/publicRoutes.ts`, `guides.ts`/`guidesEs.ts`/`guidesPtBr.ts`, `landingContentEs.ts`/`landingContentPtBr.ts` and `scripts/prerender-public-pages.tsx`; focused 12 files 227/227 pass on the claim branch (Node 22.21.1), PR #7059 checks all green; live API and web `2ea89988bb` (contains cd41af3608): `/pricing` balance section "3 free referrals every month with a verified card; extra referral requests use your balance.", `/help` cost answer same, `/what-is-skipwait` meta "3 free a month with a verified card" and body, `/job-referral-platforms` meta "3 free referrals a month with a verified card", `/how-to-get-a-referral-without-knowing-anyone` body "You get 3 free referrals every month with a verified card". No change to server, schema, migration, switches, environment keys, dependencies, prices, plan contents, money rules, login, identity, privacy, legal text or ranking order.
