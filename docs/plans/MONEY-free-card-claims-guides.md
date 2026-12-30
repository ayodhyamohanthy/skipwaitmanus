# MONEY-free-card-claims-guides: three English guide claims still state the free monthly allowance without production's verified-card condition

Registered by CEO review D-450000 (D-085, D-515 stand-in, money and funnel numbers focus), 30 Dec 2026,
origin/main `676326c3d1`, live web/API `f3933543c8`. Tier 2, `syncedTo: D-450000`, `dependsOn: []`.

**Human:** a seeker reading `/how-to-apply-for-jobs` or `/job-applying-platforms` is told they get "a free
monthly allowance of requests" (and the guide FAQ says "skipwait.me gives a free monthly allowance of
referral requests, and paid plans add more") without being told production unlocks it only after a verified
card (D-219 (3), D-079, D-1259). On production a Free seeker without a validated card opens locked at 0
allowance. D-150000 fixed every "3 free referrals every month/a month" guide claim, D-270000 fixed the
Hindi guides and D-400000 registered the `/pricing` summary and public MCP cost line, but these three
"free monthly allowance" phrases in the English guides were missed.

## Evidence, 30 Dec 2026

- **Production requires a verified card.** `wrangler.jsonc:124` sets
  `"FREE_CREDITS_REQUIRE_CARD_VALIDATION": "true"`; `shared/planFamily.ts:102` sets
  `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true` (`:103` `FREE_ALLOWANCE_NO_CARRY_FORWARD = true`);
  `shared/moneyCopy.ts:28` `FREE_ALLOWANCE_LINE` = "3 free referrals a month at any level with a verified
  card; no carry-forward."; the live `/pricing` Free card states that sentence. `client/src/content/guides.ts:31`
  already defines `const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " with a verified card" : "";`.
- **Three claims still omit it on main `676326c3d1`.** They are plain string literals that do not use
  `VERIFIED_CARD`:
  - `client/src/content/guides.ts:496` in the `/how-to-apply-for-jobs` guide (route `:478`):
    `"You can browse companies and their open jobs without an account. Many jobs shown come from companies' own careers sites. Sending a referral request needs a seeker account, and you get a free monthly allowance of requests."`
  - `client/src/content/guides.ts:569` in the `/job-applying-platforms` guide (route `:534`):
    `"Referrers are never paid, and nobody can buy a referral. No referral or interview is guaranteed. There is a free monthly allowance of requests."`
  - `client/src/content/guides.ts:577` in the same guide's FAQ:
    `{ question: "Does it cost anything to ask for a referral?", answer: "skipwait.me gives a free monthly allowance of referral requests, and paid plans add more. Referrers are never paid, and nobody can buy a referral. Current prices are on the pricing page." }`
  `grep -n "free monthly allowance" client/src/content/guides.ts` matches only `:165` (a generic question
  about the category, not a skipwait claim), `:496`, `:569` and `:577`.
- **D-150000's fix missed these phrases.** PR #7059 merged `cd41af360` (guide commit `5b2d43ac49` "add the
  verified-card condition to the guide claims in English, Spanish and Portuguese") added `${VERIFIED_CARD}`
  to the "3 free referrals every month" / "3 free referrals a month" claims and its decision listed those
  line sites; `git show 5b2d43ac49 -- client/src/content/guides.ts | grep -i "monthly allowance"` matches
  none. D-270000 fixed `client/src/content/guidesHi.ts` and its test; D-400000 registered
  `shared/landingContent.ts:49` and `server/publicMcp.ts:121` (open PR #7080); `shared/publicRoutes.ts:56-61`
  descriptions already carry `${VERIFIED_CARD}`.
- **Live readback.** Cache-busted `GET https://skipwait.me/how-to-apply-for-jobs` (30 Dec 2026, web/API
  `f3933543c8`) serves "you get a free monthly allowance of requests." and
  `GET https://skipwait.me/job-applying-platforms` serves "There is a free monthly allowance of requests."
  and the FAQ answer; both pages have 0 "verified card" occurrences. Live `f3933543c8` predates PR #7059's
  merge (`cd41af360`), so the uncarded copy on `/what-is-skipwait` and the other pages D-150000 fixed is
  deploy lag; the three lines named here remain ungated on main `676326c3d1` itself and survive the deploy.
- **Tests today.** `client/src/content/guidesEs.test.ts`, `guidesPtBr.test.ts` and `guidesHi.test.ts` pin the
  card condition per language. There is no English `client/src/content/guides.test.ts`;
  `client/src/pages/trustCluster.test.tsx:117-169` reads `GUIDES` but pins only the spend rule, referral
  words and the employee-rules callout; `client/src/pages/policyPages.test.tsx` pins the money sentence and
  `/pricing` lines, not these guide bodies. No test pins `:496`, `:569` or `:577`.
- **Not covered by another row, decision or open PR.** D-160000's row `AGENT-llms-free-allowance-card`
  (PR #7075 merged) fixed only `client/public/llms.txt` and `llms-full.txt`; D-400000's row
  `MONEY-free-card-claims-public` owns only `shared/landingContent.ts`, `server/publicMcp.ts` and their tests
  (open PR #7080); D-270000's row owns `guidesHi.ts` and its test; D-150000's row
  `150000-MONEY-free-card-claims` is in verify after PR #7059 and its `owns` includes `guides.ts`, but its
  decision listed only the "3 free referrals" claims and its diff never touched these phrases. No open pull
  request touches `client/src/content/guides.ts` (all open PR files checked on 30 Dec 2026).

## What to build (`owns`)

`client/src/content/guides.ts`, `client/src/content/guides.test.ts`, this packet and its row file.

- In `client/src/content/guides.ts`, interpolate `${VERIFIED_CARD}` into the three sentences (`:496`, `:569`,
  `:577`) so each states " with a verified card" while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true and
  reverts byte-for-byte to today's wording when it is false — for example
  `"...and you get a free monthly allowance of requests${VERIFIED_CARD}."`,
  `"...There is a free monthly allowance of requests${VERIFIED_CARD}."`,
  `"skipwait.me gives a free monthly allowance of referral requests${VERIFIED_CARD}, and paid plans add more. ..."`.
  Leave every other word, link, FAQ and answer unchanged.
- Leave `guides.ts:133` and `:165` (generic descriptions of referral-service charging shapes, not skipwait
  claims), `PlansV2.tsx` (D-150000 excluded it), `shared/moneyCopy.ts`, `shared/publicRoutes.ts`,
  `shared/landingContent.ts`, `server/publicMcp.ts` and the llms files unchanged.

## Red-first test (fails before the change)

New `client/src/content/guides.test.ts` (mirroring `client/src/content/guidesHi.test.ts`):

- while `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is true, every "free monthly allowance" claim in `GUIDES`
  carries "with a verified card" and none names the card as absent; the rest of each sentence and the
  no-guarantee line stay unchanged;
- with the mirror mocked false, every phrase reverts byte-for-byte to today's wording.

## 10/10 precheck (D-437)

- **Truth (D-153):** both guide pages state the same condition as `/pricing`'s Free card and
  `FREE_ALLOWANCE_LINE`; with the mirror off nothing changes.
- **Any device and reader:** copy-only inside existing guide paragraphs and FAQ answers; the live no-JS HTML
  and JSON-LD FAQ carry the corrected sentences at 320, 390 and 1280.
- **Accessibility and SEO:** no heading, link, route, structured-data shape or language change.

## Acceptance

- The red-first pins fail before and pass after; `client/src/content/guides.test.ts` is green; `pnpm check`
  and required CI on the exact head pass (D-082).
- Live readback after release: `GET https://skipwait.me/how-to-apply-for-jobs` and
  `GET https://skipwait.me/job-applying-platforms` state "with a verified card" in those sentences and in the
  FAQ JSON-LD.

## Out of scope

`client/src/content/guidesHi.ts`, `guidesEs.ts`, `guidesPtBr.ts` and their tests, `PlansV2.tsx`,
`shared/moneyCopy.ts`, `shared/publicRoutes.ts`, `shared/landingContent.ts`, `server/publicMcp.ts`,
`client/public/llms.txt`, `client/public/llms-full.txt`, routes, API, server, schema, migrations, switches,
environment keys, dependencies, prices, plan contents, money rules, legal text, login, identity, privacy,
layout, tokens and ranking order.

## Status

- MONEY-free-card-claims-guides: todo — registered by CEO review D-450000 (30 Dec 2026).
