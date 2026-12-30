# MONEY-free-card-claims-hi: the two live Hindi guides promise the free allowance without the verified-card condition production requires

Registered by CEO review D-270000 (D-085, D-515 stand-in, money and funnel numbers focus), 30 Dec 2026,
origin/main `7c178396c3`, live web `47b35c146b`, live API `d6739a9f3e`. Tier 2, `syncedTo: D-270000`,
`dependsOn: []`.

**Human:** a Hindi-speaking job seeker reading `/hi/job-referral-kaise-maange` or
`/hi/job-referral-platform` is told "हर महीने 3 रेफरल मुफ्त हैं" (you get 3 free referrals every month) with no
mention that the free allowance unlocks only after a verified card (D-219 (3), D-079, D-1259). The same
seeker's plan stays locked (0 allowance, 0 remaining) until card validation, and the English, Spanish and
Portuguese guides are being corrected by `MONEY-free-card-claims` (D-150000) while Hindi was left out.

## Evidence, 30 Dec 2026

- **Production requires a verified card.** `wrangler.jsonc:124` sets
  `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102` sets
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`; D-1259 records the restored D-219 (3) gate.
  `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` and `:30` `FREE_ALLOWANCE_EVERY_MONTH` already gate on
  the mirror, and live `/pricing`'s free card says "3 free referrals a month at any level with a verified
  card; no carry-forward."
- **The Hindi guide states it without the condition.** `client/src/content/guidesHi.ts:85` and `:147` both
  carry "हर महीने 3 रेफरल मुफ्त हैं, और भेजने से पहले कीमत दिखती है।" — 0 card mentions in the file
  (`grep 'कार्ड\|सत्यापित कार्ड\|verified card'` matches none).
- **Live readbacks (30 Dec 2026, cache-busted):** `GET https://skipwait.me/hi/job-referral-kaise-maange`
  and `GET https://skipwait.me/hi/job-referral-platform` serve that sentence in the HTML; both routes are in
  `shared/publicRoutes.ts:73-74` (`lang: "hi"`) and `client/src/App.tsx`, so crawlers and AI readers reach
  them without JavaScript (D-443).
- **Not covered by the adjacent row.** PR #7022 (merged, D-150000) registered `MONEY-free-card-claims`
  whose `owns` are `shared/moneyCopy.ts`, `shared/publicRoutes.ts`, `client/src/content/guides.ts`,
  `guidesEs.ts`, `guidesPtBr.ts`, their tests, `shared/landingContentEs.ts`, `landingContentPtBr.ts`,
  `scripts/prerender-public-pages.tsx` and the pinned tests — not `client/src/content/guidesHi.ts` or
  `client/src/content/guidesHi.test.ts`. Its packet names EN/ES/PT only.
- **Tests today:** `client/src/content/guidesHi.test.ts` pins route, twin, hreflang and forbids rupee
  figures or provider names; it pins nothing about the free-allowance wording.

## What to build (`owns`)

`client/src/content/guidesHi.ts`, `client/src/content/guidesHi.test.ts`, this packet and its row file.

- Add the verified-card condition to the two sentences at `guidesHi.ts:85` and `:147` when
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true, in natural Hindi (for example "सत्यापित कार्ड के साथ"),
  deriving the condition from the `shared/planFamily` mirror (or the same `FREE_ALLOWANCE_EVERY_MONTH`-style
  pattern `MONEY-free-card-claims` uses for the English guides) so that with the mirror off the Hindi text
  reverts byte-for-byte to today's wording. Leave the rest of each sentence, links, FAQ, answers, twin route
  and hreflang unchanged.

## Red-first test (fails before the change)

- `client/src/content/guidesHi.test.ts`: while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true, every
  free-allowance claim in `HI_GUIDES` names the verified card; with the mirror mocked false the old wording
  returns; no other text or claim changes. Keep the existing route/twin/hreflang and no-rupee/no-rival
  assertions green.

## 10/10 precheck (D-437)

- **Truth (D-153):** the two Hindi pages state the same condition as `/pricing` and the other guides; with the mirror off nothing changes.
- **Any device and reader:** copy-only inside existing guide prose; the live no-JS HTML carries the corrected
  sentence at 320, 390 and 1280.
- **Accessibility and SEO:** no heading, link or structured-data change.

## Acceptance

- The red-first pin fails before and passes after; `client/src/content/guidesHi.test.ts` and the related
  guide/hreflang tests are green; `pnpm check` and required CI on the exact head pass (D-082).
- Live readback after release: `/hi/job-referral-kaise-maange` and `/hi/job-referral-platform` name the
  verified card beside the free-allowance sentence.

## Out of scope

`MONEY-free-card-claims`'s files (`guides.ts`, `guidesEs.ts`, `guidesPtBr.ts`, `shared/moneyCopy.ts`,
`shared/publicRoutes.ts`, landing content, prerender snapshot), prices, plan contents, money rules, legal
text, login, identity, privacy, routes, API, server, schema, migrations, switches, environment keys,
dependencies and ranking order.

## Status

- MONEY-free-card-claims-hi: done — f1381ba80e — GPT-6 Astra · 8d48 — 2026-12-30 — branch agent/queue/money-free-card-claims-hi. Both Hindi free-allowance claims now read "सत्यापित कार्ड के साथ हर महीने 3 रेफरल मुफ्त हैं, …" while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true and revert byte-for-byte with the mirror off; red-first pin in `client/src/content/guidesHi.test.ts` failed before the change and the related guide/hreflang/prerender tests pass 107/107; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass, and the prerendered `/hi/job-referral-kaise-maange.html` and `/hi/job-referral-platform.html` carry the conditioned sentence. Full local vitest run: 35,909 passed, 8 failed only in unrelated script/server suites (macOS `/var` vs `/private/var` temp paths, missing temp hooks, 401/404 timing) that also fail on main on this machine; exact-head CI is the gate.
