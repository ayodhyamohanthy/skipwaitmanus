---
id: D-PENDING
date: 2026-12-26
status: active
affects: COMPANY-phenom-jobs-empty
---
**Register `COMPANY-phenom-jobs-empty`: the company pages of the three phenom employers (Cisco, Adobe, Mastercard) say "No listed jobs were found in the latest careers-source check" and list zero jobs while the catalog holds 1,221 Cisco, 288 Adobe and 472 Mastercard jobs, because `evidenceFromBoard` drops every job whose applyUrl is not on the company domain or the checked board path and a phenom board's own postings apply on the employer's Workday host (changeable; rated 8/10).**

CEO review under D-085, D-515, D-200, D-434, D-437 and D-153 · **8/10**. Register [COMPANY-phenom-jobs-empty](../plans/COMPANY-phenom-jobs-empty.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 25-26 Dec 2026 (main `337090d77`, live web and API `3646e6884`)

Public reads, 25 Dec 2026 19:30-19:45 UTC:

- **The company SEO document is empty for all three phenom employers.** `GET /api/company-seo/directory/cisco` → `state: "empty"`, `total: 0`, `jobs: []`, `sources: [{key: "phenom-1", provider: "phenom", boardUrl: "https://careers.cisco.com/", checkedAt: "2026-12-25T19:00:25.000Z"}]`. Same shape for `adobe` (`careers.adobe.com`) and `mastercard` (`careers.mastercard.com`).
- **The company page says so to a seeker.** Raw `GET /explore/cisco` HTML carries `Jobs at Cisco`, `No jobs were returned by these checked careers sources.` and `Source 1: phenom careers source`; the hydrated page (390×844, signed out) renders `No listed jobs were found in the latest careers-source check.` and a `Retry careers check` button. Same copy on `/explore/adobe` and `/explore/mastercard`.
- **The catalog holds the jobs and the company's own jobs API returns them.** `GET /api/companies/cisco/jobs` → 50 jobs, all `sourceId: 775`, `applyUrl` host `cisco.wd5.myworkdayjobs.com`, `source: {provider: "phenom", boardToken: "careers.cisco.com", status: "verified"}`, `syncedAt: "2026-12-25T19:00:25.000Z"`, `completeness: "complete"`. Same for adobe (`adobe.wd5.myworkdayjobs.com`) and mastercard (`mastercard.wd1.myworkdayjobs.com`).
- **Search totals:** `GET /api/jobs/results?q=cisco&offset=0` → `total` 1,221, first 50 all on `cisco.wd5.myworkdayjobs.com`; `q=adobe` → 288 (all `adobe.wd5.myworkdayjobs.com`); `q=mastercard` → 472 (all `mastercard.wd1.myworkdayjobs.com`).
- **The phenom board itself answers the same links:** `POST https://careers.cisco.com/widgets` (the reader's own body) → 200, `totalHits` 1,221, every sampled `applyUrl` on `cisco.wd5.myworkdayjobs.com`; `careers.adobe.com` → 278 (`adobe.wd5.myworkdayjobs.com`); `careers.mastercard.com` → 471 (`mastercard.wd1.myworkdayjobs.com`).
- **The sitemap drops the three pages:** `GET /sitemap-pages.xml` includes `/explore/stripe` and not `/explore/cisco`, `/explore/adobe` or `/explore/mastercard` (an empty document is not indexable).

Code read on main `337090d77`:

- `server/companySeoSources.ts:135-139` — `withinDomain(host, domain)` and `withinBoard(apply, board)`; `:172-174` in `evidenceFromBoard`: `const onDomain = withinDomain(apply.hostname, input.domain); const boardIndex = boards.findIndex(board => withinBoard(apply, board)); if (!onDomain && boardIndex < 0) continue;`
- `server/companySeoSources.ts:127-131` — `boardUrlsFor` for `phenom` returns `[`https://${host}/`]` (the careers host, e.g. `careers.cisco.com`).
- `server/jobSources/phenom.ts:122` — the reader keeps the site's own apply target (`applyUrl: job.applyUrl`), which for all three admitted hosts is the employer's Workday host.
- `server/jobSources/sourceAdmission.ts:146-150` — `ADMITTED_PHENOM_HOSTS` = `careers.adobe.com`, `careers.cisco.com`, `careers.mastercard.com` (D-1149).
- `server/companySeoSources.ts:257-300` — `readDirectory` reads the selected source's unclosed catalog jobs and passes them to `evidenceFromBoard`, so every phenom job fails the domain/board check and the document is `empty` with `total: 0`.

No row or open pull request covers it: the board (1,571 rows) and open pull requests checked 26 Dec 2026 show no row for phenom company pages, an empty SEO document for a phenom employer, or the applyUrl host filter. `JOBS-phenom` (D-1149) built the reader; `JOBS-smartrecruiters-description` is the description reader; `COMPANY-presence-empty-source` is the presence line and share prompt; `EXPLORE-company-jobs-more` is the 50-job cap link; `SEARCH-employer-diversity` is the search page spread.

## (2) Ruling

Register Tier 2 row `COMPANY-phenom-jobs-empty` (lane `company-phenom-jobs-empty`, branch `agent/queue/company-phenom-jobs-empty`, packet `docs/plans/COMPANY-phenom-jobs-empty.md`, `syncedTo: D-1277`, dependsOn none, owns `server/companySeoSources.ts`, `server/companySeoSources.test.ts`, the packet, its task row file `docs/plans/tasks/1479-COMPANY-phenom-jobs-empty.json` and `docs/plans/assignments.json`):

- **List a phenom board's own postings.** A phenom board is the employer's own careers host (`careers.cisco.com`), and its payload's own `applyUrl` points at the employer's ATS (`cisco.wd5.myworkdayjobs.com`), which is neither the company domain nor the board path. Accept the applyUrl when it is the employer's own apply target — the host the board's own payload uses — while keeping the existing domain/board-path rule for every other provider and never accepting a link from a caller. Keep the posting's own `applyUrl` (never constructed), the posted-date and dedupe rules, the `phenom-1` source key, and a `state: "ready"` document with up to 50 jobs and the true `total`.
- **Red-first tests** in `server/companySeoSources.test.ts`: a phenom record whose jobs apply on the employer's Workday host yields `state: "ready"` with those jobs and `total` = all open jobs; a job whose applyUrl is on an unrelated host is still dropped; a non-phenom provider keeps today's domain/board-path rule; the existing `evidenceFromBoard` tests stay green.
- **No change** to which jobs are read, the phenom reader, the catalog, the response schema, UI copy, any data source, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking fairness (D-006/D-040: relevance only, never a paid rank).

## (3) Why 8/10, and the case against

Cisco, Adobe and Mastercard are three of the largest employers a seeker searches for, and their company pages — the page a search engine lands a seeker on and the page the "Ask for a referral" flow starts from — say there are no jobs while 1,981 of their jobs sit in the catalog and the same page's jobs API returns them. The pages are also excluded from the sitemap. The cause is one filter in `evidenceFromBoard`, and the fix is small and testable. **Strongest counterargument:** the jobs are still reachable through `/jobs` and `/explore` search, the company page still offers "Ask for a referral", and no money or identity path is touched; that is why this is 8 and not a P0. Not 10 because the fix needs a live readback on the three pages and the sitemap after release.

Affects tasks: COMPANY-phenom-jobs-empty
