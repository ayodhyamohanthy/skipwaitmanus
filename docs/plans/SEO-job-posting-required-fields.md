# `SEO-job-posting-required-fields` — every job page's `JobPosting` markup fails Google's required fields

**Registered by** D-871 (CEO review, D-085) · **Tier** 2 · **Lane** `seo-job-posting-required-fields` ·
**Branch** `agent/queue/seo-job-posting-required-fields` · **Priority** P1 (a decision in the last 14 days names it) ·
**dependsOn** none · **syncedTo** D-871

`SEARCH-job-pages-pages` (D-545) gave every open role its own server-rendered page **"so SkipWait can appear in
Google's job results"**. Google answers that markup with three hard errors today, so not one of the 38,443 pages can
qualify.

## 1. What is wrong, live on 20 Dec 2026 (API `1bdd8b3e7`, web `1bdd8b3e7`)

Google's [Job posting (`JobPosting`) structured data](https://developers.google.com/search/docs/appearance/structured-data/job-posting)
guide (read 20 Dec 2026) lists `title`, `description`, `datePosted`, `hiringOrganization` and `jobLocation` as
**required**, says of `jobLocation` *"Note that you must include the `addressCountry` property"*, and says of a 100 %
remote job *"You must specify a minimum of one country from which applicants are eligible to work, using
`applicantLocationRequirements` (preferred), or a default to the country of a `jobLocation`"*.

| Live URL | `jobLocation` the page emits | What Google needs |
| --- | --- | --- |
| `/jobs/536383-finance-systems-integration-engineer` | `[{"address":{"addressLocality":"San Francisco"}}]` | `addressCountry` on the address |
| `/jobs/413749-sr-backend-engineer` (Zapier, onsite, `locations:["India"]`) | `[{"address":{"addressLocality":"India"}}]` | the country in `addressCountry`, not in `addressLocality` |
| `/jobs/504626-senior-developer-machine-identity` (1Password, remote, `["United States","United Kingdom","Canada"]`) | three places, each `{"addressLocality":"<country>"}`, `jobLocationType:"TELECOMMUTE"`, **no** `applicantLocationRequirements` | country codes + the countries applicants may work from |
| `/jobs/517829-senior-ai-engineer` (ServiceTitan, remote, `["California"]`) | `[{"address":{"addressLocality":"California"}}]`, `TELECOMMUTE`, no `applicantLocationRequirements` | a country, and the applicant countries |
| `/jobs/510213-sr-staff-software-engineer-legal-technology` (Shield, remote, `["Remote"]`) | `[{"address":{"addressLocality":"Remote"}}]`, `TELECOMMUTE`, no `applicantLocationRequirements` | "Remote" is not a place; the page claims a location that does not exist |
| `/jobs/544460-creative-marketing-manager-europe-dtc-performance` (Pocket, remote, `["Remote"]`) | same shape | same |
| `/jobs/491129-interim-marketing-director-maternity-cover-6-months` (Bitmovin, remote, no location) | no `jobLocation`, `TELECOMMUTE`, no `applicantLocationRequirements` | a country, or no `TELECOMMUTE` claim at all |

Two further defects in the same block:

- **`description` is a 400-character snippet cut mid-word.** `/jobs/517829` ends `"You will own how these agents are
  built, evaluated, and mon"`. Google requires *"a complete representation of the job"* and its content policy refuses
  *"incomplete job descriptions"*. D-465 (6) keeps full text unstored on purpose, so the honest fix is the page's own
  visible description, cut on a word, with the careers-site sentence — never markup that claims more than the page
  shows, and never a sentence that stops mid-word.
- **`directApply` is absent.** Every application finishes on the employer's own ATS (`applyUrl`), so `false` is the
  truthful value and stops Google assuming a direct apply.

Scale: `GET /api/jobs/results?offset=0` reports `total: 38443` with facet `Remote: 4712`; the three shapes above cover
every one of those pages, because `functions/jobs/[id].ts:jobPageJsonLd` writes `addressLocality` from the board's own
label and never writes `addressCountry`.

Code, on `main` before this packet: `functions/jobs/[id].ts:88-113` (`jobPageJsonLd`), `:60-79` (`jobPageMarkup`, whose
Description section prints the raw `snippet`), `shared/jobsResults.ts:544` (the stored 400-character snippet),
`server/jobPlaces.ts:82-105` (`COUNTRY_NAMES`, `extraNames`, D-793/D-854) and `shared/jobLocation.ts:20-41`
(`ALIAS_GROUPS`) — both server-side, so the edge function cannot import them as they stand.

## 2. What to build

1. **`shared/jobPostingPlace.ts`** (new, pure, edge-safe — no gazetteer, no Node APIs). Export
   `postalAddress(place)` and `postalAddresses(places)`:
   - a folded country table (folded everyday name → ISO 3166-1 alpha-2) carrying the full names (`united states`,
     `united kingdom`, `india`, `canada`, `germany`, …) plus the D-854 short names (`usa`, `america`, `u.s.`, `u.s.a.`,
     `uk`, `britain`, `u.k.`) and the two-letter codes; the D-741 region words (`AMER`, `APAC`, `EMEA`, `LATAM`,
     `NAMER`, `S.AMER`) name no country and are excluded;
   - a label split on commas: the part that resolves to a country becomes `addressCountry` (the ISO code), a
     remaining USPS state or province code becomes `addressRegion`, the first remaining part becomes
     `addressLocality`;
   - `"Remote"` (and the other `isPlaceholderLocation` words) is never a locality: it contributes no address at all;
   - **no guess**: a label with no resolvable country returns `null`, so the caller omits it.
2. **`functions/jobs/[id].ts`**:
   - `jobPageJsonLd` builds `jobLocation` from those addresses only, and adds `addressCountry` to every one;
   - a `workMode: "remote"` posting emits `jobLocationType: "TELECOMMUTE"` **and** `applicantLocationRequirements` (one
     `{"@type":"Country","name":<name>}` per distinct resolved country). When no country resolves, neither claim is
     written — the page keeps its "Remote" fact in the body and simply is not offered to Google's job experience;
   - the `JobPosting` block is emitted only when the posting has at least one resolvable country; otherwise the page
     keeps its title, description, canonical and body and carries no structured data it cannot back;
   - `directApply: false`;
   - the description the page renders and the description in the markup are one string: `jobPageSnippet` cuts the
     stored snippet on a word boundary (≤ 400 characters) and appends
     ` Read the full description on <Company>’s careers site.`, so the markup never ends mid-word and never claims text
     the page does not show.
3. **Tests, red first.** `shared/jobPostingPlace.test.ts`: country names, the D-854 short names, two-letter codes,
   `City, Region, Country`, country-only, `Remote` only, an unknown label, the D-741 region words, and stability.
   `scripts/jobPageFunction.test.ts`: update the existing `jobLocation` expectation to
   `[{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"Bengaluru","addressCountry":"IN"}}]`
   (the fixture is `hybrid`, so no `applicantLocationRequirements`), and add — a remote job with three country labels
   (three addresses + three applicant countries), a remote job labelled only `Remote` (no `jobLocation`, no
   `TELECOMMUTE`, no block), a remote job with no location, a snippet that would cut mid-word, and `directApply:false`
   on every block.
4. **Live readback after deploy.** `curl` the five URLs above and check every `jobLocation` carries `addressCountry`,
   no `addressLocality` reads `Remote`, every remote role carries `applicantLocationRequirements`, `directApply` is
   `false`, and the markup description equals the page's visible description and ends on a word. The owner's browser is
   the only place the Rich Results Test can run (D-434 reserved list): three sample URLs — one city, one country-only,
   one remote — should read "Job posting: valid".

## 3. What must not change

`title`, `hiringOrganization`, `identifier`, `datePosted`, `baseSalary`, `employmentType`, the canonical URL, the
301 slug redirect, the visible facts, the referral CTA, the SPA mount, the `/jobs` list `ItemList` (which correctly
carries no `JobPosting`, D-545), the sitemap, `/api/jobs/:id`, and the `P0-jobs-page-fallback` shell fallback
(D-645). No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal
change; no job title, location label or apply URL is rewritten — only the structured data built from them.

## 4. Files

`shared/jobPostingPlace.ts` (new), `shared/jobPostingPlace.test.ts` (new), `functions/jobs/[id].ts`,
`scripts/jobPageFunction.test.ts`, `docs/plans/SEO-job-posting-required-fields.md`, `docs/plans/assignments.json`.

`SEARCH-job-pages` (todo) owns `functions/jobs/[id].ts` and `shared/jobPath.ts`; whoever lands second merges current
`main` and keeps both changes.

## 5. Status

- **Registered** — D-871, `todo`, no claim. Packet written by `Claude Sonnet 4.5 · b607`, 20 Dec 2026; evidence is the
  live reads in §1.
- **In progress** — `new-provider-19/deepseekv4.1-flash-1214 · cc05`, 2026-12-21 — branch `agent/queue/seo-job-posting-required-fields`; building `shared/jobPostingPlace.ts` and the `functions/jobs/[id].ts` JobPosting fields; live readback (§2.4) unverified until deploy.
