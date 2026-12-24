# SEARCH-website-search-jobs: a pasted company website resolves the company but answers no company row and none of its jobs

| Field | Value |
|---|---|
| Task / tier | `SEARCH-website-search-jobs` / Tier 2 |
| Lane / branch | `search-website-search-jobs` / `agent/queue/search-website-search-jobs` |
| Depends on | none (shares the search files with the todo search rows, D-768) |
| Tracked issue | none (measured live on 19 Dec 2026; D-363 (2), D-394, D-360) |
| Checked | main `64ece4cee` (live web and API read 2026-12-19), D-768 |

## Why

D-363 (2): "A pasted company website (for example a careers or home page URL) resolves to that
company, like a typed company name; it is one more input to the single search box, never a separate
mode." D-394 and D-360: one search box takes a job title, a job link, a company name or a company
website and answers with careers job links, and searching a company returns its jobs careers-page style.

Live on 19 Dec 2026 (main `64ece4cee`), a pasted company website resolves the company but answers no
company row and no jobs:

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/search?q=stripe.com` | 200, `kind: "company-website"`, `companies: [{slug: "stripe"}]`, `jobs: []`, no `total` |
| `GET https://skipwait.me/api/search?q=stripe.com&offset=0` | 200, `total: 0`, `nextOffset: null`, `jobs: []` |
| `GET https://skipwait.me/api/search?q=notion.so` | 200, `companies: [notion]`, `jobs: []` |
| `GET https://skipwait.me/api/search?q=openai.com` | 200, `companies: [openai]`, `jobs: []` |
| `GET https://skipwait.me/api/search?q=stripe&offset=0` | 200, `kind: "company-name"`, `companies: [stripe]`, 20 jobs, `total` 725, `nextOffset` 20 |
| `https://skipwait.me/explore?q=stripe.com` (1280, signed out) | combobox `stripe.com`, option `Stripe`; no company row, no job list, no "See all jobs" |
| `https://skipwait.me/explore?q=stripe` (1280, signed out) | "Updated 15 min ago", "Jobs at Stripe in Bengaluru", 20 jobs, "See all jobs for “stripe”" → `/jobs?q=stripe&location=Bengaluru`, "1 company · Stripe" |

Source on main `64ece4cee`:

- `server/search.ts:444-551` — `runUniversalSearch`'s non-text branch resolves `owner` with
  `companyForHost` (`:522`) but only an exact job-link match ever fills `jobs` (`:479-487`); the return
  sends `jobs: pagedJobs` (`:538,546`) with no job read for a `company-website` search. With `offset=0`
  the same branch answers `total: jobs.length` = 0 and `nextOffset: null`.
- `client/src/pages/explore/UniversalSearchResults.tsx:30-37,81,85,93,96` — `namedCompany` matches
  `fold(query)` to a company's name or slug only, `rankedQuery` is the typed query (so a "See all jobs"
  link and the paged list would search `stripe.com`), and the component returns `null` while
  `jobs.length === 0`.
- `client/src/pages/Explore.tsx:181,187,311,459` — `filterCompanies(companies, { query })` matches no
  row for `stripe.com`, and `shown.length === 0 && searchSpeaks` hides the directory body, so the page
  shows no company row while `UniversalSearchResults` shows no jobs.
- `client/src/pages/explore/findModel.ts:16-27` — `companyMatches` folds only name, industry and
  functions, never a company domain or the server's resolved company.

D-748 already added `offset`, `total` and `nextOffset` to `/api/search` for text searches; a
`company-website` answer reports `total: 0` today. No open row or pull request covers this:
`SEARCH-universal` (todo) is the one-box contract, `SEARCH-website-brand-match` (done) covers only the
other-country domain company match (D-423), and `SEARCH-company-careers-query` (D-765) covers a company
name plus "careers" or "jobs" words.

## What to build (`owns`)

- **`server/search.ts`** (`runUniversalSearch`, the non-text branch):
  - a `company-website` search that resolves a directory `owner` reads that company's open jobs with
    the same page read a company-name search uses: the company's name as the search text,
    `ownCompanyIds` `[owner.id]`, `offset`, `location`/`loc` and `locationDetails`; the company's own
    jobs lead, newest first, with `total` and `nextOffset` when `offset` is sent, `updatedAt`, and
    `locationResult`/`locationMatch` when `loc` and `locationDetails=1` are sent;
  - keep `kind: "company-website"`, `companies: [owner]`, `discovered`, `discoveryState`,
    `jobLink: null`, `catalogState` and the existing error/fallback answers; an unresolved website
    (no directory company) keeps empty jobs;
  - every job-link, company-name and job-title answer stays unchanged.
- **`client/src/pages/explore/UniversalSearchResults.tsx`**:
  - `namedCompany` recognises the single directory company of a `company-website` answer (the answer's
    resolved company), so the heading reads `Jobs at <Company>` like a typed company name;
  - `rankedQuery` uses that company's name for the "See all jobs" link and the full list, so they
    search the name and never the URL (`/jobs?q=Stripe`, not `q=stripe.com`); without a resolved
    company every value stays as today.
- **`client/src/pages/Explore.tsx`**:
  - show the resolved company's directory row (respecting the active function filter) instead of the
    blank results body, the same row a typed company name shows; keep the commit, the suggestions
    listbox and the no-match line unchanged.
- **`server/search.test.ts`** (red first): a website resolving a directory company answers the
  company's jobs and `total`/`nextOffset` with `offset=0`, `offset=20` returns the next 20, a short
  last page has `nextOffset: null`, `loc` + `locationDetails=1` keeps the location ranking and
  `locationResult`, an unresolved website keeps `jobs: []` and `companies: []`, and company-name,
  title and job-link answers are unchanged; keep every existing fixture unchanged.
- **`client/src/pages/explore/universalSearch.test.tsx`** and **`client/src/pages/explore.test.tsx`**
  (red first): a `company-website` answer names the company (heading `Jobs at Stripe`, "See all jobs"
  with `q=Stripe`), shows its company row, and a `job-title` or `job-link` answer is unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/search.ts` and `server/search.test.ts` with the todo
`SEARCH-universal`, `P0-title-search`, `SEARCH-description-words`, `SEARCH-api-paging`,
`SEARCH-board-job-link`, `SEARCH-company-careers-query`, `JOBS-url-any` and `LOC-typeahead`, and
`client/src/pages/Explore.tsx` and `client/src/pages/explore/UniversalSearchResults.tsx` with those and
`REACH-ui`, `SEARCH-try-chips` and the `EXPLORE-*` rows; whoever lands second merges current `main` and
keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any visitor** pasting a company website in the one box sees what a typed company name shows: the
  company row and "Jobs at <Company>" with its open jobs, the "See all jobs" link and the paged full
  list, at 1280, 390 and 320, keyboard and screen reader included.
- **Truth:** the jobs are the company's own open jobs from the catalog; no invented job or total; an
  unresolved website shows no invented company or jobs.
- **First page and other inputs unchanged:** company-name, job-link and job-title answers, their
  ranking and the search box copy stay as today.
- **Failure stays honest:** a failed catalog read keeps `catalogState: "unavailable"` and the existing
  error answers; an invalid query keeps its 400.
- **No new cost or risk:** reuses the existing catalog page read and company-name rendering; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/search.test.ts`, `client/src/pages/explore/universalSearch.test.tsx` and
  `client/src/pages/explore.test.tsx`; affected search, explore and job-explorer suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=stripe.com&offset=0` answers `companies:
  [stripe]`, 20 jobs, `total` 725 and `nextOffset` 20; `/explore?q=stripe.com` shows the Stripe
  company row, "Jobs at Stripe" and "See all jobs" with `q=Stripe`; `/explore?q=stripe` and
  `/explore?q=engineering` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/search?q=stripe.com` (kind company-website,
  companies [stripe], jobs []), `&offset=0` (total 0, nextOffset null), `?q=notion.so`, `?q=openai.com`,
  `?q=stripe&offset=0` (kind company-name, 20 jobs, total 725, nextOffset 20); web
  `/explore?q=stripe.com` and `/explore?q=stripe` at 1280 signed out.
- `server/search.ts:444-551,522,538,546`; `client/src/pages/explore/UniversalSearchResults.tsx:30-37,81,85,93,96`;
  `client/src/pages/Explore.tsx:181,187,311,459`; `client/src/pages/explore/findModel.ts:16-27`;
  `server/search.test.ts`; `client/src/pages/explore/universalSearch.test.tsx`;
  `client/src/pages/explore.test.tsx`.
- D-363, D-394, D-360, D-500, D-441, D-748, D-434, D-200, D-085.

## Status

- SEARCH-website-search-jobs: in progress — DeepSeek V4.1 Flash 1214 · 0134 — 2026-12-19 — branch agent/queue/search-website-search-jobs
- SEARCH-website-search-jobs: todo — registered by CEO review (D-768), 2026-12-19.
