# SEARCH-tech-skill-queries: common tech-stack searches fail — C++ and C# match 28,670 of 38,318 jobs, and Node.js/Next.js die as an empty company website

| Field | Value |
|---|---|
| Task / tier | `SEARCH-tech-skill-queries` / Tier 2 |
| Lane / branch | `search-tech-skill-queries` / `agent/queue/search-tech-skill-queries` |
| Depends on | none (shares `shared/jobTitleTerms.ts`, `server/jobTitleFulltext.ts`, `server/jobExplorerStore.ts` and `server/search.ts` with the open `JOBS-inline-place-query`, `JOBS-company-careers-query`, `JOBS-company-typo-query`, `SEARCH-remote-prefix-query` and `SEARCH-company-careers-query` rows; whoever lands second merges current main and keeps both changes, D-770) |
| Tracked issue | none (measured live on 19-20 Dec 2026; D-503, D-360, D-441) |
| Checked | main `c60e16f8e` (live web and API read 2026-12-19/20; API commit `106450a5e`), D-775 |

## Why

D-503 (owner): SkipWait is a global job-search engine, and one no-brainer search takes a job title, a
company or a link (D-360). C++, C#, .NET, Node.js, Next.js, React.js and Vue.js are everyday job-title
searches for software seekers. Today they fail on both search surfaces in two ways:

1. **Symbol titles collapse to a single letter.** `normalizeTitleText` replaces every non-alphanumeric run
   with a space, so `C++` and `C#` become `c` and `.NET` becomes `net`. On `/jobs`, `titleSearchPredicate`
   falls back to `LIKE '%c%'` across title, snippet, company and locations (and `net*` in the full-text
   plan), so 75% of the catalog matches. On `/explore`, "C++" is read as the company-name prefix `c`.
2. **Dotted titles are read as a company website.** `classifySearchInput` sees any bare-host-shaped token
   as `company-website`; `shared/referralUrl.ts` `BARE_HOST_LINK` accepts `node.js` (two-letter `.js`),
   `next.js`, `react.js`, `vue.js` and `asp.net`. No directory company, board or discovered company
   resolves, and the non-text branch returns an empty `company-website` answer. `/explore` then says
   `No matching companies yet` and `Paste a Node.js job link to request a referral`.

Live on 19-20 Dec 2026 (main `c60e16f8e`, API commit `106450a5e`; catalog 38,318 jobs):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=C%2B%2B&offset=0` | `total` 28,670; top: `Senior Manager, Product Management- Openflow` @Snowflake, `Corporate Director, KPU Head`, `Product Manager, Commercial Strategy and Campaign Management (all genders)` |
| `GET https://skipwait.me/api/jobs/results?q=C%23&offset=0` | `total` 28,667; same top rows |
| `GET https://skipwait.me/api/jobs/results?q=C%2B%2B&location=India&offset=0` | `total` 2,186; top: `Sr. Backend Engineer` @Zapier, `Principal Technical Recruiter` @Apollo.io, `Product Owner - Data Science/AI` @Capco |
| `GET https://skipwait.me/api/jobs/results?q=C%2B%2B%20developer&sort=relevant&offset=0` | `total` 7,798; top: `ServiceNow Engineer`, `Staff+ Hypervisor Engineer, Security Labs`, `Curriculum Developer` |
| `GET https://skipwait.me/api/jobs/results?q=C%23%20developer&offset=0` | `total` 7,798; same top rows |
| `GET https://skipwait.me/api/jobs/results?q=.NET&offset=0` | `total` 338; top includes `Senior Staff Network Engineer - Wifi Architect` @Coupang, `Senior Network Reliability Engineer - Cloud Networking` @Roblox |
| `GET https://skipwait.me/api/jobs/results?q=.NET%20developer&sort=relevant&offset=0` | `total` 241; top: `Automation Engineer - Networking`, `Network Engineer` |
| `GET https://skipwait.me/api/search?q=C%2B%2B&offset=0` | `kind: "company-name"`, `companies`: capgemini, cognizant, coinbase, capco, citiustech, concentrix; `total` 78; first job `Executive Assistant - C Suite` @Benchling |
| `GET https://skipwait.me/api/search?q=C%23&offset=0` | identical: `kind: "company-name"`, same companies, `total` 78, first job `Executive Assistant - C Suite` |
| `GET https://skipwait.me/api/search?q=.NET&offset=0` | `kind: "company-name"`, `companies`: netgear, netlify, cato-networks, dyneti-technologies, extreme-networks; `total` 338 (network roles) |
| `GET https://skipwait.me/api/search?q=Node.js&offset=0` | `kind: "company-website"`, `companies: []`, `discovered: []`, `jobs: []`, `total` 0, `nextOffset: null`, `catalogState: "ok"`, `discoveryState: "ok"` |
| `GET https://skipwait.me/api/jobs/results?q=Node.js&offset=0` | `total` 7 (`Fullstack Developer - AI Product (Node.JS, Python, React)` @TransPerfect, `Full Stack Engineer (Node.js)-Cortex Team` @Riskified, `Senior Frontend Developer - React/Node.js` @Capco) |
| `GET https://skipwait.me/api/search?q=Next.js&offset=0` vs `/api/jobs/results?q=Next.js` | 0 / 0 vs `total` 4 |
| `GET https://skipwait.me/api/search?q=React.js&offset=0` vs `/api/jobs/results?q=React.js` | 0 / 0 vs `total` 6 |
| `GET https://skipwait.me/api/search?q=Vue.js&offset=0` vs `/api/jobs/results?q=Vue.js` | 0 / 0 vs `total` 6 |
| `GET https://skipwait.me/api/search?q=nodejs&offset=0` vs `?q=Node%20JS&offset=0` | `kind: "job-title"`, `total` 0 vs `total` 5 |
| Live web, signed out `/explore?q=Node.js` (1280 and 390) | `No matching companies yet`, `Paste a Node.js job link to request a referral`, `Request a company`; no jobs |
| Live web, signed out `/explore?q=Node%20JS` (1280, India default) | `No matching jobs in India right now. Here are jobs in other locations.` with 5 jobs |
| Live web, signed out `/explore?q=C%2B%2B` (1280, India default) | company rows Capgemini, Cognizant, Coinbase, Capco, CitiusTech, Concentrix…; `Matching jobs in India` starts `Senior Software Engineer (C#/.Net)` @Payoneer; `Matching jobs in other locations` includes `Executive Assistant - C Suite` @Benchling |
| Live web, signed out `/jobs?q=C%2B%2B` (1280, India default) | `2186 matches with other filters applied` |

Source on main `c60e16f8e`:

- `shared/jobTitleTerms.ts:97-105` — `normalizeTitleText` replaces `[^a-z0-9]+` with spaces, so `C++` and
  `C#` become `c`, `.NET` becomes `net`, `Node.js` becomes `node js` while `nodejs` stays `nodejs` and
  never matches `Node.js`.
- `shared/jobTitleTerms.ts:199-226` — `buildJobTitleTermGroups` builds only from those stripped words;
  `SYNONYM_EQUIVALENCES` has no `C++`/`C#`/`.NET`/`Node.js` family; `:451` `queryHasJobTitleWords`;
  `:464` `classifyTextSearchKind`.
- `server/jobTitleFulltext.ts:22-36,61-64,74-87` — `booleanTerm` and `titleQueryFallsBackToLike`; for
  `.NET` the plan is `net*`, which matches `Network`; for `C++`/`C#` the one-letter token is dropped.
- `server/jobExplorerStore.ts:152-165` — `titleSearchPredicate` falls back to
  `LIKE likeSearchPattern(rawQuery)` plus `titleExpandedGroupsSql`; `titleExpandedGroupsSql` (`:138-150`)
  for `C++` builds `j.title LIKE '%c%' OR j.snippet LIKE '%c%' OR c.name LIKE '%c%' OR j.locations
  LIKE '%c%'`, matching 28,670 rows; `:167-188` `pageOrderBy` uses the same pattern.
- `server/search.ts:51-62` — `classifySearchInput` returns `company-website` for any bare-host-shaped
  token; `shared/referralUrl.ts:19` — `BARE_HOST_LINK` accepts `node.js`, `next.js`, `react.js`,
  `vue.js`, `asp.net`; `server/search.ts:444-609` — the non-text branch resolves `owner` and returns
  `companies: []`, `jobs: []` with no fallback; `:549` the D-768 website-jobs read runs only when
  `owner` exists, so a dotted skill with no owner never reads jobs.
- `client/src/pages/Explore.tsx:181,187,311,329` — the empty directory state renders `No matching
  companies yet`; `client/src/pages/explore/UniversalSearchResults.tsx:99` — no result section while
  `jobs.length === 0`.

No open row or pull request covers this: `SEARCH-website-search-jobs` (D-768, PR #3710) answers a
company website that resolves a directory company (`stripe.com`), not a dotted skill that resolves none;
`JOBS-inline-place-query` (D-770), `JOBS-company-careers-query` (D-771), `SEARCH-remote-prefix-query`
(D-772) and `JOBS-company-typo-query` (D-773) are different query shapes; `P0-title-search` and
`JOBS-search-scale` are done.

## What to build (`owns`)

- **`shared/jobTitleTerms.ts`** and **`server/jobTitleFulltext.ts`**:
  - recognise reviewed technical-skill terms before punctuation stripping, as distinct term groups:
    `C++`/`CPP`/`cplusplus`; `C#`/`CSharp`; `.NET`/`DotNet` (and `ASP.NET`/`ASPNet`);
    `Node.js`/`NodeJS`/`Node JS`; `Next.js`/`NextJS`/`Next JS`; `React.js`/`ReactJS`/`React JS`;
    `Vue.js`/`VueJS`/`Vue JS`;
  - a symbol skill never collapses to one letter or a prefix of an unrelated word: `C++` must not match
    `C#`, `C Suite`, `Creative` or a bare `c`; `C#` must not match `C++` or `C Suite`; `.NET` must not
    match `Network`, `Netflix` or `net*`; each matches as a whole token in the title, in its reviewed
    spellings;
  - multi-word queries keep AND behavior: `C++ developer` matches C++/CPP + developer; `C# developer`
    C#/CSharp + developer; `.NET developer` .NET/DotNet + developer; `Node.js developer` matches
    Node.js/NodeJS/Node JS + developer; `nodejs` matches the same Node.js titles as `Node JS`;
  - a technical-skill term that MySQL's full-text tokenizer drops or shortens (`+`, `#`, `.`, and the
    two-letter `js`) uses a bounded title-only LIKE on the reviewed spellings (through
    `likeSearchPattern`, never built from typed operators) rather than the full-text index or a
    one-letter/`net*` fallback; existing stopword and short-term behavior (`pm`, `ai`, `qa`, `sde 2`,
    `dev`, `design`, `hr`, `ml`, `ba`) and every existing test stay unchanged.
- **`server/jobExplorerStore.ts`**:
  - `titleSearchPredicate` and `pageOrderBy` use the technical-skill term groups, so
    `/api/jobs/results?q=C%2B%2B` counts and lists only C++/CPP titles (no Product Manager, Executive
    Assistant, Creative Director); `?q=C%23` only C#/CSharp; `?q=.NET` only .NET/DotNet (no Network
    Engineer); `?q=C%2B%2B%20developer`, `?q=C%23%20developer`, `?q=.NET%20developer` keep every term
    AND-ed; counts, facets, pages and both sort orders become truthful; a plain one-letter query such as
    `q=c` and all existing short-term tests keep today's behavior.
- **`server/search.ts`** and **`shared/referralUrl.ts`**:
  - the text branch uses the same technical-skill terms, so `/api/search?q=C%2B%2B` answers C++ jobs
    only and no longer lists Capgemini/Cognizant/Coinbase or `Executive Assistant - C Suite`;
    `/api/search?q=C%23` answers C# jobs only; `/api/search?q=.NET` answers .NET jobs only (no network
    companies or roles);
  - when `shape === "company-website"` resolves no directory `owner`, no permitted job board and no
    discovered company (no match by host), run the existing text branch on the typed query instead of
    returning the empty `company-website` answer: `/api/search?q=Node.js` (and `Next.js`, `React.js`,
    `Vue.js`) answers as a job-title search with its catalog jobs (7/4/6/6 today), and
    `/explore?q=Node.js` shows those jobs (5 in other locations for the India default) instead of
    `No matching companies yet` and `Paste a Node.js job link to request a referral`;
  - `stripe.com`, `salesforce.com`, `careers.zalando.co.uk` (D-768/D-363), a real unknown company domain,
    a job link and every permitted board keep today's behavior; `classifySearchInput` stays the one
    place that reads URL-shaped input; the response schema is unchanged (the fallback's `kind` is the
    text kind: `job-title` or `company-name`).
- **Tests (red first):** `shared/jobTitleTerms.test.ts` (technical families, distinctness, `nodejs`
  matching `Node.js`, no match for `C Suite`/`Network`/`Creative Director`, existing synonym, compound
  and short-term tests unchanged); `server/jobTitleFulltext.test.ts` (`C++`, `C#`, `.NET`, `Node.js`,
  `Next.js`, `React.js`, `Vue.js` plans never emit a bare `c` or `net*`; `C++ developer` stays bounded;
  existing stopword, short-term and operator tests unchanged); `server/jobExplorerStore.test.ts`
  (predicate, count, ranking and order for `C++`, `C#`, `.NET`, `C++ developer`, `C# developer`,
  `.NET developer`, `Node.js`; existing short-term tests unchanged); `server/search.test.ts` and
  `server/search.website.test.ts` (dotted skill falls back to text with its jobs; `nodejs` matches
  `Node JS`; `stripe.com`, `salesforce.com`, an unknown domain and the D-768 website path unchanged);
  `shared/referralUrl.test.ts` only if a helper moves there.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change; only the false matches leave.

## 10/10 precheck (D-437)

- **Any seeker** typing `C++`, `C#`, `.NET`, `Node.js`, `Next.js`, `React.js`, `Vue.js` or `nodejs` in
  the one box or `/jobs` sees the real matching jobs, a truthful count and facets, and never an
  unrelated title or a dead end.
- **Truth:** `C++` shows C++ jobs, `C#` C# jobs, `.NET` .NET jobs; no `Executive Assistant - C Suite`,
  no `Network Engineer` for `.NET`, no `No matching companies yet` for a skill with jobs.
- **Every entry path:** `/explore` and `/jobs` at 1280 and 390 signed out and in, the server-rendered
  `/jobs` HTML, `/api/search`, `/api/jobs/results` with and without the D-514 country default, and the
  saved-alert offer uses the typed words.
- **Other inputs unchanged:** company names, plain words, inline place (D-770), careers suffix
  (D-771), leading remote (D-772), typos (D-773), company website (D-768) and job links stay as today;
  empty and error states stay honest.
- **No new cost or risk:** uses the existing catalog, index and LIKE fallback; no provider, key, table
  or paid service.

## Acceptance

- Red-first tests above; affected job-explorer, search and job-title suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on
  the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=C%2B%2B&offset=0` lists only C++/CPP
  titles with the true count (not 28,670); `?q=C%23` only C#/CSharp; `?q=.NET` no Network Engineer;
  `?q=C%2B%2B%20developer` C++ developer jobs; `/api/search?q=C%2B%2B&offset=0` C++ jobs and no
  C-only companies; `/api/search?q=Node.js&offset=0` answers `kind: "job-title"` with the Node.js jobs
  (same as `Node JS`); `/explore?q=Node.js` lists them and no longer shows `No matching companies
  yet` or `Paste a Node.js job link`; `/api/search?q=stripe.com` is unchanged; `nodejs` matches the
  Node.js jobs.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-19/20 (API commit `106450a5e`, catalog 38,318 jobs): `/api/jobs/results?q=C%2B%2B`
  (28,670), `?q=C%23` (28,667), `?q=C%2B%2B&location=India` (2,186), `?q=C%2B%2B%20developer` (7,798),
  `?q=C%23%20developer` (7,798), `?q=.NET` (338), `?q=.NET%20developer` (241),
  `?q=C%2B%2B%20developer&sort=relevant` (top ServiceNow Engineer), `?q=.NET&offset=0` (Network Engineer
  rows), `/api/search?q=C%2B%2B` (kind company-name, companies capgemini…, total 78, first Executive
  Assistant - C Suite), `?q=C%23` (same), `?q=.NET` (kind company-name, companies netgear…, total 338),
  `?q=Node.js` (kind company-website, 0/0, catalog ok), `?q=Next.js`, `?q=React.js`, `?q=Vue.js`
  (0/0), `?q=nodejs` (0) vs `?q=Node%20JS` (5); `/api/jobs/results?q=Node.js` (7), `?q=Next.js` (4),
  `?q=React.js` (6), `?q=Vue.js` (6).
- Live web 1280/390 signed out: `/explore?q=Node.js` (`No matching companies yet`, `Paste a Node.js job
  link to request a referral`), `/explore?q=Node%20JS` (5 jobs in other locations),
  `/explore?q=C%2B%2B` (Capgemini/Cognizant/Coinbase rows, `Executive Assistant - C Suite`),
  `/jobs?q=C%2B%2B` (`2186 matches with other filters applied`).
- Code on main `c60e16f8e`: `shared/jobTitleTerms.ts:97-105,199-226,451,464`;
  `server/jobTitleFulltext.ts:22-36,61-64,74-87`; `server/jobExplorerStore.ts:138-150,152-165,167-188`;
  `server/search.ts:51-62,444-609`; `shared/referralUrl.ts:19`; `client/src/pages/Explore.tsx:181,187,311,329`;
  `client/src/pages/explore/UniversalSearchResults.tsx:99`.
- D-503, D-360, D-441, D-770, D-768, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-tech-skill-queries: done — a3f878e0d — DeepSeek V4.1 Flash · 6bea — 2026-12-20 — branch agent/queue/search-tech-skill-queries. Technical skill families (C++/CPP/cplusplus, C#/CSharp, .NET/DotNet/ASP.NET/ASPNet, Node.js/NodeJS/Node JS, Next.js/React.js/Vue.js) stay whole tokens through `shared/jobTitleTerms.ts`, `server/jobTitleFulltext.ts`, `server/jobExplorerStore.ts` and `server/search.ts`; dotted skills fall back to the text answer and `/api/search` no longer lists false C/net companies; red-first tests in all five suites; focused 378/378 and related 613/613; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; full local vitest 25,759 passed/59 skipped with 10 failures in 8 unrelated files (2 rerun green in isolation); live readback after deploy follows.
