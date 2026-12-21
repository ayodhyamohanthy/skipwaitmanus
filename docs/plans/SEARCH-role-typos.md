# SEARCH-role-typos: misspelled role words ("sofware engineer", "software enginer", "enginer", "product manger", "develper", "recruter") answer 0 jobs on /jobs and the one search box

| Field | Value |
|---|---|
| Task / tier | `SEARCH-role-typos` / Tier 2 |
| Lane / branch | `search-role-typos` / `agent/queue/search-role-typos` |
| Depends on | none (shares `server/search.ts`, `server/jobExplorerStore.ts`, `server/companySearch.ts`, `shared/jobTitleTerms.ts` and the `/jobs`/`/explore` pages with the open `SEARCH-*` and `JOBS-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 21 Dec 2026; D-498, D-503, D-773, D-835) |
| Checked | main `5f3bf8142`, live API `8cfb2c47f`, web `1bec87b3a`, 21 Dec 2026, D-999 |

## Why

A seeker typing a role on a phone keyboard gets a dead end: `sofware engineer`, `software enginer`,
`enginer`, `product manger`, `develper` and `recruter` all answer 0 jobs on `/api/jobs/results` and
`/jobs`, and 0 jobs with no `correctedQuery` or `suggestions` in the one search box (`/api/search`,
`/explore`). The same correction machinery already forgives a company-name typo — `stirpe engineer`
answers 157 jobs on `/api/jobs/results` with `correctedQuery: "Stripe engineer"` (D-773/D-835) and
20 jobs on `/api/search?typos=1` with `correctedQuery: "Stripe engineer"` (D-498) — and the existing
"Showing results for … Search instead for …" line renders it — but only company words are corrected;
a misspelled role word never is.

Live reads, 21 Dec 2026 (main `5f3bf8142`, API `8cfb2c47f`, web `1bec87b3a`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=sofware%20engineer&offset=0` | `total` 0, no `correctedQuery` |
| `GET /api/jobs/results?q=software%20engineer&offset=0` | `total` 3,638 |
| `GET /api/jobs/results?q=software%20enginer&offset=0` | `total` 0; `?q=software%20engineer` 3,638 |
| `GET /api/jobs/results?q=enginer&offset=0` | `total` 0; `?q=engineer` 11,874 |
| `GET /api/jobs/results?q=product%20manger&offset=0` | `total` 0; `?q=product%20manager` 1,279 |
| `GET /api/jobs/results?q=develper&offset=0` | `total` 0; `?q=developer` 11,874 |
| `GET /api/jobs/results?q=recruter&offset=0` | `total` 0; `?q=recruiter` 271 |
| `GET /api/jobs/results?q=stirpe%20engineer&offset=0` | `total` 157, `correctedQuery: "Stripe engineer"` (D-835 works for a company typo) |
| `GET /api/jobs/results?q=stirpe%20enginer&offset=0` | `total` 0, no `correctedQuery` (company + role typos together remain a dead end) |
| `GET /api/search?q=sofware%20engineer&typos=1&locationDetails=1` | `jobs` [], `companies` [], no `correctedQuery`, `suggestions` absent |
| `GET /api/search?q=software%20engineer&typos=1&locationDetails=1` | 20 jobs (first page) |
| `GET /api/search?q=stirpe%20engineer&typos=1&locationDetails=1` | 20 jobs, `correctedQuery: "Stripe engineer"` |
| `/jobs?q=sofware%20engineer` | "0 jobs match this search. No jobs match this search." |
| `/jobs?q=software%20engineer` | 3,638 jobs |

Source on main `5f3bf8142`:

- `server/jobExplorerStore.ts:533` — `correctedCompanyName`; `:554` — `correctedMixedCompanyName`;
  `:1156-1170` — the correction runs only when the response has 0 jobs and `exact` is off, and picks
  `correctedMixedCompanyName` / `correctedCompanyName`; there is no role-word correction.
- `server/search.ts:638` — `runUniversalSearch`; `:1329-1361` — the typo block; `:1332` computes
  `titleWords = queryHasJobTitleWords(searchText)`; `:1334` runs only when `!titleWords || mixedWords !== null`;
  `:1338` tries only `correctedMixedCompanyQuery`; `:1343` `else if (!titleWords)` runs only company
  correction, so a query with a real role word leaves only company-typo correction and a query whose
  role word is misspelled fails `queryHasJobTitleWords`.
- `server/companySearch.ts:177` — `searchCompaniesForgiving`; `:215` — `mixedQueryWords` (only words in
  `JOB_TITLE_VOCABULARY` count as role words, so `enginer` is not one); `:242` —
  `correctedMixedCompanyQuery`.
- `shared/jobTitleTerms.ts:142` — `tokenizeJobTitleWords`; `:186` — `JOB_TITLE_VOCABULARY`
  (engineer, developer, software, product, manager, designer, data, analyst, recruiter, …);
  `:558` — `queryHasJobTitleWords`.
- `shared/companyTypos.ts:30` — `companyTypoBudget` (1 edit for 4–6 chars, 2 for 7+, none under 4);
  `:39` — `typoAlignment`; `:98` — `buildCompanyTypoIndex`, generic over entries, so the existing
  edit-distance index can score `JOB_TITLE_VOCABULARY` words too.
- Existing correction UI: `client/src/pages/jobs/JobsResultsPage.tsx:218-221` renders
  "Showing results for <correctedQuery>. Search instead for “<typed>”"; `client/src/pages/explore/Explore.tsx:687`
  and `SearchCorrection.tsx` render the same for `/explore`; both consume the additive
  `correctedQuery` field, so no new client UI is needed.

No open row or pull request covers it: `SEARCH-company-typos` (D-498, done) is the bare company name,
`JOBS-company-typo-query` (D-773, done) the bare company name on `/jobs`,
`SEARCH-company-role-typos` (D-835, done) a misspelled company plus role words, and
`SEARCH-tech-skill-queries` (D-775, done) technical skill tokens; none corrects a misspelled role
word itself.

## What to build (`owns`)

- **`shared/jobTitleTerms.ts`**: add one role-word typo helper over `JOB_TITLE_VOCABULARY` using the
  existing `buildCompanyTypoIndex` / `companyTypoBudget` / `typoAlignment` (D-498 budget, minimum 4
  characters, 1 edit for 4–6, 2 for 7+); it returns a corrected query string only when a token is a
  clear unique match to a vocabulary word and no token is already an exact vocabulary word, a
  technical skill term, or a real listed company name (leave that decision to the caller, which has
  the directory); never invent a role outside `JOB_TITLE_VOCABULARY`; preserve the other words and
  order. Examples: `sofware engineer` → `software engineer`, `software enginer` → `software engineer`,
  `enginer` → `engineer`, `product manger` → `product manager`, `develper` → `developer`,
  `recruter` → `recruiter`.
- **`server/companySearch.ts`**: export the role-word correction helper beside
  `correctedMixedCompanyQuery`, using the same hidden/listed-company checks as D-498 and the same
  `exact` guard; a query that already names a listed company or has no title words stays unchanged.
- **`server/jobExplorerStore.ts`**: when the literal read has 0 jobs, `exact !== "1"`, and the company
  / mixed-company correction found nothing (or the mixed correction still gives 0 jobs, e.g.
  `stirpe enginer` → `Stripe engineer`), try the role-word correction, re-run `readJobResults` with
  the corrected words and return the existing additive `correctedQuery` (same schema, absent when no
  correction). Keep every existing company correction, place/work-mode/employment/level split, and
  `exact=1` behaviour unchanged.
- **`server/search.ts`**: in the `correctTypos` path (`GET /api/search?typos=1`), when the company
  path corrects nothing or still leaves 0 jobs, apply the same role-word correction to `searchText`
  and re-run, returning `correctedQuery` so `/explore` shows the existing correction line and
  "Search instead" (`exact=1`) searches the typed words literally; `suggestions` stays company-only
  and unchanged.
- **Tests (red first):** `shared/jobTitleTerms.test.ts` (the six corrections above; valid role words,
  short or ambiguous typo words, and queries with a company/place name unchanged; no invented role);
  `server/companySearch.test.ts` (helper cases, company-name match wins, no correction when a listed
  company is named); `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`
  (`sofware engineer` → 3,638 jobs with `correctedQuery: "software engineer"`, `software enginer` →
  3,638, `enginer` → 11,874, `product manger` → 1,279, `stirpe enginer` → `Stripe engineer` 157,
  `exact=1` returns the literal 0, a query that already matches jobs or names a company unchanged,
  zero `correctedQuery` on a non-typo query); `server/search.test.ts` (`/api/search?q=sofware%20engineer&typos=1`
  → 20 jobs with `correctedQuery: "software engineer"`, `?q=enginer&typos=1` → 20 with `correctedQuery: "engineer"`,
  `?q=stirpe%20engineer&typos=1` unchanged at 20 with `"Stripe engineer"`, `exact=1` returns 0,
  `suggestions` absent for a role typo). Keep every existing company-typo/place/split test green.
- **Existing UI checks:** `client/src/pages/jobs/JobsResultsPage.test.tsx` and the `/explore`
  `SearchCorrection` tests stay green; no client code change is required because the existing
  `correctedQuery` line and "Search instead" already read the field.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing a misspelled role on `/jobs` or the one search box sees the corrected results
  with the honest "Showing results for … Search instead for …" line, and "Search instead" returns
  the literal 0-result typed search.
- **Truth:** only a clear match to the reviewed role vocabulary is corrected; an unclear typo, an
  exact real role, a technical skill term, or a company/place query is never changed; no wrong job
  match is invented.
- **Phone and desktop:** the existing correction line and 44px controls are unchanged at 1280/390;
  the `/jobs` server-rendered count and list follow the same API answer.
- **Failure stays honest:** a 0-result query with no clear correction stays 0; provider/catalog
  failure keeps its existing recovery states; no new network call, retry loop or client tracking.
- **Privacy and trust:** no new data, log, event or identifier; `exact=1` and the correction line
  keep the person in control.

## Acceptance

- Red-first tests fail before the helper and pass after on the exact head; the affected suites and
  existing company-typo/search tests stay green; `pnpm check`, token audit, migration lint,
  deploy-trigger check, `pnpm build` and required CI on the exact head pass.
- After deploy, live reads: `GET /api/jobs/results?q=sofware%20engineer&offset=0` answers
  `total` 3,638 with `correctedQuery: "software engineer"`; `product%20manger` answers 1,279 with
  `"product manager"`; `enginer` answers 11,874 with `"engineer"`; `GET /api/search?q=sofware%20engineer&typos=1`
  answers 20 jobs with `correctedQuery: "software engineer"`; `exact=1` answers the literal 0;
  `/jobs?q=sofware%20engineer` shows the correction line and `Search instead` returns 0.
- Rollback: revert the commit (no switch or flag; a pure query-correction change bounded to 0-result
  queries; the company-typo paths stay).

## Sources

- Live reads 21 Dec 2026 (main `5f3bf8142`, live API `8cfb2c47f`, web `1bec87b3a`): `/api/jobs/results`
  and `/api/search?typos=1` cases above; `/jobs?q=sofware%20engineer` 0-result page.
- Code on main `5f3bf8142`: `server/jobExplorerStore.ts:533,554,1156-1170`;
  `server/search.ts:638,1329-1361,1332-1343`; `server/companySearch.ts:177,215,242`;
  `shared/jobTitleTerms.ts:142,186,558`; `shared/companyTypos.ts:30,39,98`;
  `client/src/pages/jobs/JobsResultsPage.tsx:218-221`; `client/src/pages/explore/Explore.tsx:687`;
  `client/src/pages/explore/SearchCorrection.tsx`.
- D-498, D-503, D-773, D-835, D-775, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-role-typos: new-provider-18/deepseekv4.1-flash-1214 · 601e — 2026-12-21 — built; `shared/jobTitleTerms.ts` adds `correctedRoleWord`/`correctedRoleTypoQuery` over `JOB_TITLE_VOCABULARY` on the D-498 budget; `server/companySearch.ts` adds `correctedRoleQuery` with the listed-company and exact guards; `server/jobExplorerStore.ts` and `server/search.ts` apply the role correction after the company/mixed correction (including `stirpe enginer` → `Stripe engineer` and the `product manger` place-split case), returning `correctedQuery` and keeping `exact=1` literal; red-first tests in `shared/jobTitleTerms.test.ts`, `server/companySearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; affected suites pass (167 shared/companySearch, 606 jobExplorerStore, 150 jobExplorerRoutes, 611 search, JobsResultsPage and SearchCorrection); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; PR pending; live readback after deploy pending.
- Registered by CEO review (D-515 stand-in), 2026-12-21, without a decision row: D-999 on main is the `P0-email-code-server` unblock ruling and the register parser still accepts three digits until `PROCESS-decision-id-4digit` lands.
