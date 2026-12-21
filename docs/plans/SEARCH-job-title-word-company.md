# SEARCH-job-title-word-company: "sales", "data" and "intern" open a company (Salesloft, Databricks, IBM) instead of the jobs

| Field | Value |
|---|---|
| Task / tier | `SEARCH-job-title-word-company` / Tier 2 |
| Lane / branch | `search-job-title-word-company` / `agent/queue/search-job-title-word-company` |
| Depends on | none (shares the search files with the open search rows, D-802) |
| Tracked issue | none (measured live on 20 Dec 2026; D-500, D-797, D-490) |
| Checked | main `64c3933e0` (live web `efbf0817f`, live API `922309ef6`, 20 Dec 2026), D-802 |

## Why

"sales", "data" and "intern" are among the most common job searches, and each is a job-title word in
the reviewed vocabulary (`shared/jobTitleTerms.ts`). On the live one search box they are classified as
company searches because a directory company's name starts with or contains the word, so the typeahead
offers that company first and pressing Enter opens its page instead of the jobs:

| Read (live 20 Dec 2026, web `efbf0817f`, API `922309ef6`) | Answer |
|---|---|
| `GET /api/search?q=sales&offset=0` | `kind: "company-name"`, `total` 2453, `companies: [Salesloft, SalesPatriot]`, 20 jobs |
| `GET /api/search?q=data&offset=0` | `kind: "company-name"`, `total` 1291, `companies: [Databricks, Datadog, Datafold, Dataiku, ...]` |
| `GET /api/search?q=intern&offset=0` | `kind: "company-name"`, `total` 837, `companies: [IBM, ASM International, PWR PACK INTERNATIONAL B.V.]` |
| `GET /api/search?q=mechanic&offset=0` | `kind: "company-name"`, `total` 296, `companies: [Astro Mechanica]` |
| `GET /api/search?q=doctor&offset=0` | `kind: "company-name"`, `total` 13, `companies: [Time Doctor]` |
| `GET /api/search?q=agent&offset=0` | `kind: "company-name"`, `total` 545, `companies: [AgentMail]` |
| `GET /api/search?q=marketing&offset=0` (control) | `kind: "job-title"`, `total` 922, `companies: []` |
| `GET /api/search?q=designer&offset=0` (control) | `kind: "job-title"`, `total` 826, `companies: []` |
| `GET /api/search?q=engineer&offset=0` (control) | `kind: "job-title"`, `total` 11879, `companies: []` |
| `GET /api/search?q=software%20engineer&offset=0` (control) | `kind: "job-title"`, `total` 3644, `companies: []` |
| `GET /api/search?q=Stripe&offset=0` (control) | `kind: "company-name"`, `total` 725, `companies: [Stripe]` |
| `GET /api/search?q=Salesloft&offset=0` (control) | `kind: "company-name"`, `total` 19, `companies: [Salesloft]` |
| `GET /api/jobs/results?q=sales&offset=0` | `total` 2453 (the /jobs page answers the sales jobs) |

Rendered live (signed out, 20 Dec 2026, 1280 and 390): `/explore?q=sales` shows `Salesloft` and
`SalesPatriot` as the company suggestions above `Matching jobs in India` (the sales jobs); pressing
Enter in the box opens `/explore/salesloft`. `/explore?q=data` + Enter opens `/explore/databricks`;
`/explore?q=intern` + Enter opens `/explore/ibm`. The "Find your company" commit opens the same
company (`universalCommit` takes `suggestions[0]`).

Cause on main `64c3933e0`:

- `shared/jobTitleTerms.ts:186-196` — `JOB_TITLE_VOCABULARY` holds "data" (`:189`), "intern" (`:193`)
  and "sales" (`:195`); `:558-561` `queryHasJobTitleWords` is true for them. "mechanic", "doctor" and
  "agent" are not in the vocabulary.
- `server/companySearch.ts:21-27` — `rank` returns 0 for a name prefix ("Salesloft" starts with
  "sales", "Databricks" with "data"), 1 for an alias match (IBM's alias "International Business
  Machines" contains "intern"), 2 for a name contains ("ASM International", "Astro Mechanica",
  "Time Doctor", "AgentMail").
- `server/search.ts:653-660` — `matchedFor` returns every `searchCompanies` hit; `:839` builds
  `companies` from them; `:874` calls `classifyTextSearchKind(searchText, companies.length, discovered)`.
- `shared/jobTitleTerms.ts:571-590` — `classifyTextSearchKind` returns `"company-name"` whenever
  `directoryMatchesCount > 0` (`:576`), whatever the match quality and even when the query has a
  job-title word. D-500's P0-title-search fixed this for discovered names ("sales" → Salesforce) but
  left directory matches.
- `client/src/pages/Explore.tsx:552-555` — the typeahead options put every directory suggestion first;
  `:579-585` Enter takes `options[0]`; `:264-268` `universalCommit` takes `companySearch.suggestions[0]`
  before the first job.

No open row or pull request covers this: `SEARCH-top-employer-first` (D-797) orders a discovered top
employer above a directory suggestion for a company query (Meta, Intel, EY, Ola);
`SEARCH-company-title-query` (D-786) lets a term group match the company name in the fulltext path;
`SEARCH-role-jobs-query` (D-783) strips job-search words from a role query;
`SEARCH-company-careers-query` (D-765) strips a company-search word; `SEARCH-company-typos` (D-498)
corrects a misspelled company name; `P0-title-search` (D-500) fixed the discovered-name flip and the
title matching. None keeps a job-title word from being classified and opened as a prefix/contains
company.

## What to build (`owns`)

- **`shared/jobTitleTerms.ts`**: refine `classifyTextSearchKind` (or add a sibling) so a directory
  match counts as `"company-name"` only when it is an exact name/alias match, or when the query has no
  job-title words; a prefix/contains directory match ("Salesloft" for "sales", "Databricks" for
  "data", "IBM" for "intern") does not flip a job-title-word query to `"company-name"`. Keep
  `"Stripe"`/`"Salesloft"` exact → `"company-name"`, `"software engineer"`/`"sales"` with discovered
  names → `"job-title"`, and a non-job-title query with a directory match unchanged. Update the
  existing `classifyTextSearchKind` tests and add the new cases.
- **`server/search.ts`**: when `queryHasJobTitleWords(searchText)` is true, pass the count of exact
  name/alias directory matches (the `isExactCompanyName` check at `:420` that `companiesNamedBy` at
  `:435` already uses) to `classifyTextSearchKind`; keep the `companies` list (the prefix/contains
  matches stay as suggestions) and the jobs/total unchanged. `q=sales` answers `kind: "job-title"`,
  `total` 2453; `q=data` `job-title` 1291; `q=intern` `job-title` 837; `q=Stripe`/`q=Salesloft` stay
  `company-name`.
- **`client/src/pages/Explore.tsx`**: when the search answer is `kind: "job-title"`, Enter and the
  "Find your company" commit follow the job-title rule (open the first job's company with that job's
  link, or run the search) instead of opening a prefix/contains company suggestion; an exact company
  answer (`kind: "company-name"`) still opens the company. Keep the D-797 ordering, the confirm card,
  keyboard navigation and the no-match line unchanged.
- **Red-first tests**: `shared/jobTitleTerms.test.ts` (`classifyTextSearchKind` with exact vs
  prefix/contains directory matches for a job-title word and a non-job-title query),
  `server/search.test.ts` (`q=sales` → `kind: "job-title"`, `total` 2453, `companies` still
  `[Salesloft, SalesPatriot]`; `q=data` → `job-title` 1291; `q=intern` → `job-title` 837;
  `q=mechanic`/`q=doctor`/`q=agent` → `job-title`; `q=Stripe`/`q=Salesloft` → `company-name`;
  `q=software engineer` unchanged), `client/src/pages/explore/companySearch.test.tsx` and
  `client/src/pages/explore.test.tsx` (Enter on "sales" does not open `/explore/salesloft`; Enter on
  "Stripe"/"Salesloft" still opens the company); keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `shared/jobTitleTerms.ts`, `server/search.ts` and
`client/src/pages/Explore.tsx` with the open `SEARCH-top-employer-first` (D-797),
`SEARCH-company-title-query` (D-786), `SEARCH-role-at-company` (D-790) and
`SEARCH-company-careers-query` (D-765) rows; whoever lands second merges current `main` and keeps both
changes. No schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "sales", "data", "intern", "mechanic", "doctor" or "agent"
  in the one search box sees the jobs and pressing Enter does not open a company that merely starts
  with or contains the word.
- **Truth:** the jobs and counts are the same catalog answer as today; the company suggestions stay
  visible as suggestions; an exact company name ("Stripe", "Salesloft") still opens that company.
- **No regression:** "software engineer", "marketing", "designer", "engineer", "Stripe", "Salesloft",
  the D-797 top-employer ordering, the confirm card, keyboard navigation and the no-match line keep
  their answers.
- **Failure stays honest:** loading, error, degraded discovery and no-match states are unchanged; no
  new read, provider, dependency, table or key.
- **Reversible:** one classification rule and the Enter/commit preference; no data or schema change.

## Acceptance

- Red-first `shared/jobTitleTerms.test.ts`, `server/search.test.ts`,
  `client/src/pages/explore/companySearch.test.tsx` and `client/src/pages/explore.test.tsx`; affected
  search and Explore suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger
  check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=sales&offset=0` answers
  `kind: "job-title"`, `total` 2453; `?q=data&offset=0` `job-title` 1291; `?q=intern&offset=0`
  `job-title` 837; `?q=Stripe&offset=0` and `?q=Salesloft&offset=0` stay `company-name`;
  `/explore?q=sales` at 1280 and 390 shows the sales jobs and Enter does not open
  `/explore/salesloft`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (web `efbf0817f`, API `922309ef6`): `GET https://skipwait.me/api/search?q=sales&offset=0`
  (kind company-name, total 2453, companies [Salesloft, SalesPatriot]), `?q=data&offset=0`
  (company-name, 1291, [Databricks, Datadog, Datafold, Dataiku, Dataleap, Hevo Data, InfluxData]),
  `?q=intern&offset=0` (company-name, 837, [IBM, ASM International, PWR PACK INTERNATIONAL B.V.]),
  `?q=mechanic&offset=0` (company-name, 296, [Astro Mechanica]), `?q=doctor&offset=0`
  (company-name, 13, [Time Doctor]), `?q=agent&offset=0` (company-name, 545, [AgentMail]),
  `?q=marketing&offset=0` (job-title, 922), `?q=designer&offset=0` (job-title, 826),
  `?q=engineer&offset=0` (job-title, 11879), `?q=software%20engineer&offset=0` (job-title, 3644),
  `?q=Stripe&offset=0` (company-name, 725, [Stripe]), `?q=Salesloft&offset=0` (company-name, 19,
  [Salesloft]); `GET https://skipwait.me/api/jobs/results?q=sales&offset=0` (total 2453); rendered
  `/explore?q=sales` at 1280 and 390 (suggestions Salesloft, SalesPatriot; "Matching jobs in India"),
  Enter → `/explore/salesloft`; `/explore?q=data` Enter → `/explore/databricks`;
  `/explore?q=intern` Enter → `/explore/ibm`.
- `shared/jobTitleTerms.ts:186-196,558-561,571-590`; `server/companySearch.ts:21-27`;
  `server/search.ts:420,435,653-660,839,874`; `client/src/pages/Explore.tsx:264-268,552-555,579-585`;
  `client/src/pages/explore/UniversalSearchResults.tsx:30-42`.
- D-500, D-797, D-490, D-498, D-765, D-783, D-786, D-790, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-job-title-word-company: in progress — Claude Code · ec9f — 2026-12-21 — branch agent/queue/search-job-title-word-company.
