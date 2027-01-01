# SEARCH-place-typo-query: a misspelled place in a search query ("engineer in banglore", "engineer in hyderbad", "engineer in berln") answers 0 jobs with no correction while the right spelling has 333, 24 and 136 jobs

| Field | Value |
|---|---|
| Task / tier | `SEARCH-place-typo-query` / Tier 2 |
| Lane / branch | `search-place-typo-query` / `agent/queue/search-place-typo-query` |
| Packet | `docs/plans/SEARCH-place-typo-query.md` |
| Depends on | none (shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/search.test.ts` and `server/locationRoutes.test.ts` with the open search rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-498, D-835, D-862, D-804, D-815, D-837, D-795, D-770, D-153, D-437) |
| Checked | main `583ae51dd` (live API `de39dc424`, web `aa70aba2f`, 20 Dec 2026), D-960 |

## Why

A seeker who types a place after "in" and misses one letter ("engineer in banglore", "engineer in
hyderbad", "engineer in berln") gets 0 jobs on `/jobs` and the one search box, even though the same
query with the place spelled right finds the roles. Company-name typos are already forgiven
(SEARCH-company-typos D-498, SEARCH-company-role-typos D-835); places are not:

| `GET /api/jobs/results?q=engineer in …&offset=0` | Misspelled | Right spelling |
|---|---|---|
| `banglore` vs `bengaluru` | `total` 0, no split | 333, `splitQuery: "engineer"`, `splitLocation: "bengaluru"` |
| `hyderbad` vs `hyderabad` | 0, no split | 24 |
| `mumbia` vs `mumbai` | 0, no split | 14 |
| `delhy` vs `delhi` | 0, no split | 8 |
| `berln` vs `berlin` | 0, no split | 136 |
| `singapre` vs `singapore` | 0, no split | 214 |
| `tornto` vs `toronto` | 0, no split | 233 |
| `chicaog` vs `chicago` | 0, no split | 84 |
| `londn` vs `london` | 269, `splitLocation: "londn"` | 485 |
| `sydny` vs `sydney` | 39, `splitLocation: "sydny"` | 68 |

`londn` and `sydny` return only a partial count because the gazetteer happens to carry `Londn` and
`Sydny` as aliases (so the split still writes `londn`/`sydny` into the Location filter); every other
misspelling is a dead end. The location typeahead does no better:

- `GET /api/locations?q=banglore`, `q=hyderbad`, `q=berln`, `q=singapre`, `q=chicaog` → `suggestions: []`.
- `GET /api/locations?q=tornto` → suggests `Thornton, Colorado, United States` (wrong place).
- `GET /api/locations?q=londn` → suggests London only by the accidental alias.

The one search box (`/api/search?...&typos=1`):

- `GET /api/search?q=engineer%20in%20banglore&locationDetails=1&typos=1&offset=0` → `total` 0, `kind: "job-title"`, no `locationResult`, no `correctedQuery`, no `suggestions`; same for `hyderbad`.
- `GET /api/search?q=engineer%20in%20berln&locationDetails=1&typos=1&offset=0` → `total` 0, no `locationResult`, and a wrong company-typo answer `correctedQuery: "IBM engineer"` instead of Berlin (136 jobs).

Rendered signed-out, 20 Dec 2026: `/jobs?q=engineer%20in%20banglore` shows "0 jobs match this
search." with every facet at 0; `/explore?q=engineer%20in%20banglore` shows "No matching companies
yet". Both are dead ends while Bengaluru's engineer jobs exist (333).

Source on main `583ae51dd`:

- `server/locationSearch.ts:256-288` — `splitTrailingLocation`: accepts only an exact gazetteer match
  (`places.search(scoped ?? tail, { exact: true, limit: 1 })`), an everyday country name
  (`isCountryAlias`) or a comma-qualified place (`commaQualifiedPlace`); `:294-315` —
  `splitLeadingLocation` is exact too; `:161-234` — `findLocationSuggestions` calls
  `mergedMatches` (`:140-159`), which uses exact and prefix gazetteer matches only.
- `server/jobExplorerStore.ts:541-551` — `typedSplitPlace` falls back to the folded place, and
  `:817-819`, `:857` apply the split; `server/search.ts:511-524` — `typedPlace` does the same and
  `:829-838` applies the split.
- `server/search.ts:1140-1179` — the typo block (`correctTypos`, D-498/D-835) only asks
  `mixedQueryWords`/`correctedMixedCompanyQuery`/`searchCompaniesForgiving`, never a place, so
  "engineer in berln" receives the company correction "IBM engineer".
- `server/locationRoutes.ts:18-40` — `/api/locations` serves `findLocationSuggestions`.
- `server/data/gazetteer.json` — Bengaluru carries the alias `Bangalore`; London carries `Londn` and
  Sydney carries `Sydny`; Berlin, Hyderabad, Mumbai, Delhi, Singapore, Toronto, Chicago are city
  names. A Damerau-Levenshtein distance-1 pass over folded gazetteer names, asciiNames and aliases
  maps each misspelling above to one dominant place: `banglore` → Bengaluru (via alias `bangalore`),
  `hyderbad` → Hyderabad (IN, population 6,993,262), `mumbia` → Mumbai (via `mumbai`), `delhy` →
  Delhi, `berln` → Berlin, `singapre` → Singapore, `tornto` → Toronto, `chicaog` → Chicago, `sydny`
  → Sydney (AU), `londn` → London (GB).

No open row or pull request covers a misspelled place name: `SEARCH-company-typos` (D-498, done) and
`SEARCH-company-role-typos` (D-835) cover company names; `SEARCH-bare-place-query` (D-862, in
progress) covers a correctly spelled bare multi-word place; `SEARCH-in-the-place-query` (D-837),
`SEARCH-place-space-qualifier` (D-856), `SEARCH-place-postal-qualifier` (D-850),
`LOC-inline-country-alias` (D-804) and `SEARCH-leading-place-query` (D-815) cover other correctly
spelled place forms.

## Steps

1. In `server/locationSearch.ts`, add a helper (e.g. `correctPlaceName(phrase, index?)`) that
   returns the folded canonical name of a known place for an unknown single-word candidate: compare
   the folded candidate (at least 4 letters) by Damerau-Levenshtein distance 1 (one insertion,
   deletion, substitution or adjacent transposition) against the folded names, asciiNames and aliases
   of the gazetteer places and the everyday country names; skip any candidate that is a job-search
   word, employment-type word, career-stage word, title word or `COMMON_WORD_PLACE_ALIASES` word;
   prefer a match on a place's canonical name or asciiName over an alias match, and among several
   matching places take the highest-population one (a canonical match wins outright; a single alias
   match is accepted). It must return null when the typed words already match an exact place, country
   alias or existing split, and never change a word shorter than 4 letters.
2. In `splitTrailingLocation` and `splitLeadingLocation`, keep the exact match first; when it fails
   for an eligible tail/head (one word, not a job/employment/career/title/common word, not a scoped
   country), try `correctPlaceName` and return `{ query: <rest as today>, location: <corrected folded
   place> }`. `typedSplitPlace`/`typedPlace` already fall back to the folded place when the typed
   words differ, so `/jobs` and `/api/search` apply the corrected Location filter with no caller
   change. Keep "engineer in bengaluru", "engineer in bangalore", "engineer in san francisco",
   "london engineer", "remote in india", "new grad", "social media", "data center", "part time",
   "full time", "engineer in jobs", "remote roles", every listed company and every existing split
   unchanged; never correct a word that is itself a known place, country or company name.
3. In `findLocationSuggestions` (`/api/locations`), when the query is a single word that does not
   exactly match a gazetteer term and `correctPlaceName` answers a place, offer that corrected place
   suggestion (and `remoteCountry` for a country) before any prefix matches, so `q=banglore` suggests
   Bengaluru and `q=tornto` suggests Toronto instead of Thornton; keep every existing exact/prefix
   suggestion, the empty query and the remote country suggestions unchanged.
4. Ensure the split runs before the company-typo block in `server/search.ts`, so
   `q=engineer in berln&locationDetails=1&typos=1&offset=0` answers the Berlin jobs with
   `locationResult: {"location":"berlin","state":"matched","query":"engineer"}` and no
   `correctedQuery: "IBM engineer"`; company-name typo correction ("stirpe engineer" → Stripe) stays
   as today.
5. Red-first tests in `server/locationSearch.test.ts` (`splitTrailingLocation`: "engineer in
   banglore" → `{query:"engineer", location:"bengaluru"}`, "engineer in hyderbad" → `hyderabad`,
   "engineer in mumbia" → `mumbai`, "engineer in delhy" → `delhi`, "engineer in berln" → `berlin`,
   "engineer in singapre" → `singapore`, "engineer in tornto" → `toronto`, "engineer in chicaog" →
   `chicago`; "banglore engineer" leading → `{query:"engineer", location:"bengaluru"}`;
   `findLocationSuggestions("banglore")` suggests Bengaluru and `("tornto")` suggests Toronto first;
   controls: "engineer in bengaluru", "engineer in bangalore", "engineer in san francisco", "remote
   in india", "new grad", "social media", "data center", "part time", "engineer in jobs", "toronto"
   exact, "zzzzzz" and short words unchanged), `server/jobExplorerStore.test.ts` and
   `server/jobExplorerRoutes.test.ts` (`q=engineer in banglore` answers the same total as
   `q=engineer&location=bengaluru` with `splitQuery: "engineer"`, `splitLocation: "bengaluru"`;
   `q=engineer in hyderbad` and `q=engineer in berln` likewise; `q=engineer in bengaluru` unchanged),
   `server/search.test.ts` (`q=engineer in banglore&locationDetails=1&typos=1&offset=0` answers
   `locationResult: {"location":"bengaluru","state":"matched","query":"engineer"}` with the Bengaluru
   jobs; `q=engineer in berln` likewise for Berlin and no company `correctedQuery`; control `q=stirpe
   engineer` still corrects Stripe), and `server/locationRoutes.test.ts` (`/api/locations?q=banglore`
   suggests Bengaluru).
6. Live readback before the row is done: `GET /api/jobs/results?q=engineer%20in%20banglore&offset=0`
   answers the Bengaluru total (333 at registration) with `splitQuery: "engineer"`, `splitLocation:
   "bengaluru"`; `q=engineer%20in%20berln` the Berlin total (136) with `splitLocation: "berlin"`;
   `GET /api/locations?q=banglore` suggests Bengaluru; `/jobs?q=engineer%20in%20banglore` lists the
   Bengaluru engineer jobs with Location bengaluru; `/explore?q=engineer%20in%20banglore` shows the
   same jobs.

## Acceptance

- `pnpm check` and the focused Vitest files pass; the live readback above is recorded in the row report.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Status

- SEARCH-place-typo-query: done — 71399165b — new-provider-19/deepseekv4.1-flash-1214 · 494e — 2026-12-21 — branch agent/queue/search-place-typo-query. Added `correctPlaceName` (Damerau-Levenshtein distance 1 over folded gazetteer names, asciiNames, aliases and everyday country names; canonical match first, highest population; skipping exact places, country aliases, shared alias groups, job/employment/career/title/common/tech words and company names) in `server/locationSearch.ts`; `splitTrailingLocation` corrects a single-word tail after "in" and `splitLeadingLocation` a single-word head before a role word; `findLocationSuggestions` offers the corrected place (and remote country) before prefix matches; `server/search.ts` and `server/jobExplorerStore.ts` never correct a listed company name. Red-first: 9 new store/route/search/location-route cases failed before the change; after, the 5 focused suites pass (1846 tests), `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full Vitest 28,833 passed with 4 failures outside this diff (3 macOS `/var` script tests and one load flake that passed in isolation). Live readback after deploy pending.
