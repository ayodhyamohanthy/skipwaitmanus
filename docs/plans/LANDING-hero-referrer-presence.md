# LANDING-hero-referrer-presence: the landing hero rotates only companies with a verified referrer

| Field | Value |
|---|---|
| Task / tier | `LANDING-hero-referrer-presence` / Tier 2 |
| Lane / branch | `hero-referrer-presence` / `agent/queue/hero-referrer-presence` |
| Depends on | none |
| Tracked issue | [#3325](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/3325) |
| Checked | main `dcae69ab3`, D-591 |

## Why

Issue #3325 (live 2026-12-18, API `97478e8`): the landing hero's visible sentence names a company that has no
verified referrer. `shared/landingContent.ts:270` sets the h1 lines to `["Get referred by", "people who work
at"]` and `client/src/pages/goal/home/HeroLogoSlot.tsx` rotates `stripe`, `openai`, `coinbase`, `pinterest`
into the slot, so the rendered sentence reads "Get referred by people who work at OpenAI" (and the same for
the other three). `GET /api/companies/{stripe,openai,coinbase,pinterest}` all answer
`company.referrerPresence: "none"`; 29 further sampled companies also answer `none`; `/api/company-demand` and
`/api/opportunities` are empty. Only the small sr-only line says the logos are illustrative.

The hero is owner-approved (D-508: "The approved globe hero stays; its cards link to company pages"), so the
wording itself is the owner's call. The defect is that the sentence asserts a state the product does not have
(D-430: no untrue sentence; D-153: promise only what works today; D-454: never fake social proof).

## What to build (`owns`)

- **`server/companyDirectoryRoutes.ts`**: add one small public, cached read `GET /api/landing/wordmarks`
  (registered before `/api/companies/:slug`; `public, max-age=60` like the directory) that answers
  `{ "wordmarks": [ { "slug", "present" } ] }` for the four `GLOBAL_LANDING.wordmarks`, using the existing
  `getCompanyDirectoryEntry` presence (`referrerPresence === "present"`). No person, count, availability,
  email or per-referrer field; an unavailable directory answers the existing sanitised 503. Document the read
  in `client/public/llms.txt` (D-443).
- **`server/companyDirectoryRoutes.test.ts`**: red-first cases — present/none per wordmark, unknown slug is
  `present: false`, the response carries no person/count field, a store failure is a sanitised 503.
- **`client/src/pages/goal/home/HeroLogoSlot.tsx`** and **`GlobalLandingHero.tsx`**: accept the present
  wordmarks (fetched once from `/api/landing/wordmarks`, `retry: false`, stale 60 s). Rotate only wordmarks
  whose `present` is true; when none are present, or before the read answers, hold the neutral slot text
  "the company you want to join" (the existing `SlotCompany` text path, `known: false`, quieter) so the
  visible sentence reads "Get referred by people who work at the company you want to join" — true today and
  matching the existing sr-only line. A pasted job link keeps its current behaviour (its own company holds
  the slot). Do not change the owner-approved `h1Lines` wording.
- **`scripts/prerender-public-pages.tsx`**: render the landing snapshot's hero slot with no present wordmarks
  (the neutral text), so the no-JavaScript HTML never names a company without a referrer.
- **`client/src/pages/GoalLandingV9.test.tsx`**, **`shared/landingGlobalTrust.test.ts`**,
  **`client/src/pages/home.snapshotParity.test.tsx`**: update the pins red-first — the static snapshot shows
  the neutral slot text, the client rotates only present wordmarks, none present keeps the neutral text, and
  the h1 wording is unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No new dependency, paid service, price, money, login, identity, privacy,
switch, schema, migration or legal-text change; the owner-approved hero wording stays.

## 10/10 precheck (D-437)

- **Any visitor or crawler** on `/`, `/es` and `/pt-br` sees a true sentence: the slot names a company only
  when `referrerPresence` is `present`, otherwise it says "the company you want to join".
- **Failure stays honest:** a failed or slow presence read keeps the neutral text, never a guessed company.
- **No new cost or block risk:** one small cached public read for four slugs; no new provider or dependency.
- **Privacy:** the read returns only the four wordmarks' presence booleans; no person, count or availability.

## Acceptance

- Red-first tests in `server/companyDirectoryRoutes.test.ts`, `client/src/pages/GoalLandingV9.test.tsx`,
  `shared/landingGlobalTrust.test.ts` and `client/src/pages/home.snapshotParity.test.tsx`; affected suites,
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy, live readback: `GET https://skipwait.me/api/landing/wordmarks` answers the four slugs with
  `present: false` today; the `/` HTML snapshot and the rendered hero show the neutral slot text, not a
  company wordmark, while every wordmark with `present: true` still rotates. Issue #3325 closes only on that
  matching live readback (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Issue [#3325](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/3325); live reads 2026-12-18:
  `/api/companies/{stripe,openai,coinbase,pinterest}`, `/api/company-demand`, `/api/opportunities`, `/`.
- `shared/landingContent.ts` (`GLOBAL_LANDING.h1Lines`, `wordmarks`, `h1Sr`),
  `client/src/pages/goal/home/HeroLogoSlot.tsx`, `client/src/pages/goal/home/GlobalLandingHero.tsx`,
  `server/companyDirectoryRoutes.ts`, `server/search.ts` (`companyHit`), `scripts/prerender-public-pages.tsx`.
- D-508, D-430, D-153, D-454, D-443, D-547.

## Status

- LANDING-hero-referrer-presence: done — 757f762d0 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-18 — branch agent/queue/hero-referrer-presence — GET /api/landing/wordmarks answers `{ wordmarks: [{ slug, present }] }` from the directory's own `referrerPresence` (strict schema, `public, max-age=60`, sanitised 503); the hero rotates only wordmarks whose `present` is true and holds the neutral slot text "the company you want to join" before the read answers or when none are present; the prerendered snapshot carries the neutral text for `/`, `/es` and `/pt-br`; red-first server/client pins pass; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; exact-head CI, landing and live readback remain pending.

## Amendment, 23 Dec 2026: the hero carries the conversion claim

**This supersedes the line above that says "Do not change the owner-approved h1Lines wording."** The
owner raised it himself at 07:34 IST (`phonemsg-01MAGA8AF2HDKS7J3HYMRER96Y`, "May be our hero should
show Referral converts better") and approved the sourced wording at 07:39.

- `GLOBAL_LANDING.h1Lines` is now "Referred applications reach an interview 40% of the time." / "Cold
  ones, 3%.", and `h1Sr` carries the attribution: "Ashby, 38 million applications across 93,000 jobs,
  January 2021 to December 2024. Employer-side figures, not a promise for any one person." The
  attribution sits in the element that completes the heading, so no layout change can separate the
  claim from its source.
- The source is checked against the report itself: Ashby Talent Trends, referrals
  (https://www.ashbyhq.com/talent-trends-report/reports/referrals) states 40% of referred candidates go
  from application to interview against 3% of inbound, over 38M applications and 93K jobs from January
  2021 to December 2024.
- The wordmarks leave the hero for the search section, under "Search open roles at these companies and
  ask; your request waits free until an employee joins." The `wordmarks` array is untouched; only the
  render site moved. None of the four present companies has a verified referrer today, so the row shows
  the neutral text and no marker, which is correct rather than a bug.
- `landingContentEs.ts` and `landingContentPtBr.ts` keep their existing hero: a translated number
  without a translated attribution and sample would be a claim without its source.
