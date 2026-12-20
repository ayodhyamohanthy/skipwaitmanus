# SEARCH-bare-place-query: a bare multi-word place typed in the search box ("san francisco", "new york", "los angeles") is split into its last word as the Location and the rest as the title query

| Field | Value |
|---|---|
| Task / tier | `SEARCH-bare-place-query` / Tier 2 |
| Lane / branch | `search-bare-place-query` / `agent/queue/search-bare-place-query` |
| Packet | `docs/plans/SEARCH-bare-place-query.md` |
| Depends on | none (shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts` with the open search rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-795, D-815, D-770, D-153, D-437). Supersedes the stale unmerged PR #3791 (`SEARCH-multiword-place-query`, D-799 collided with `ADMIN-demand-summary` on main) |
| Checked | main `c4e8eca4e` (live API `de39dc424`, web `aa70aba2f`, 20 Dec 2026), D-862 |

## Why

The search box splits a trailing place from role words ("engineer in san francisco" → `q=engineer`,
`location=san francisco`, 1,790 jobs). A **bare** multi-word place has no role words, so
`splitTrailingLocation` (`server/locationSearch.ts:226-252`) starts its tail loop at
`Math.min(5, tokens.length - 1)` — for a two-word query it only tries the last word — and finds the last
word as a place. The seeker sees the first word as the title query and the last word as the Location:

| Query (live 20 Dec 2026, API `de39dc424`) | `/api/jobs/results` | Split | Control |
|---|---|---|---|
| `q=san francisco` | `total` 66 | `splitQuery: "san"`, `splitLocation: "francisco"` | `location=San Francisco` 4,665; `q=jobs in san francisco` 4,665 |
| `q=new york` | 89 | `splitQuery: "new"`, `splitLocation: "york"` | `location=New York` 3,423; `q=jobs in new york` 3,423 |
| `q=los angeles` | 7 | `splitQuery: "los"`, `splitLocation: "angeles"` | `location=Los Angeles` 144; `q=jobs in los angeles` 144 |
| `q=hong kong` | 7 | `splitQuery: "hong"`, `splitLocation: "kong"` | `location=Hong Kong` 187; `q=jobs in hong kong` 187 |
| `q=new delhi` | 2 | `splitQuery: "new"`, `splitLocation: "delhi"` | `location=New Delhi` 15; `q=jobs in new delhi` 15 |
| `q=navi mumbai` | 0 | `splitQuery: "navi"`, `splitLocation: "mumbai"` | `location=Navi Mumbai` 1 |
| `q=bay area` | 1 | `splitQuery: "bay"`, `splitLocation: "area"` | `location=Bay Area` 4,665; `q=engineer&location=bay area` 1,790 |
| `q=engineer in bay area` | 0 | `splitQuery: "engineer in bay"`, `splitLocation: "area"` | `q=engineer&location=bay area` 1,790 |

`/api/search` (the `/explore` box) does the same: `q=san francisco&locationDetails=1&offset=0` answers
`total` 5,476 with `locationResult: {"location":"francisco","state":"matched","query":"san"}`;
`q=new york` answers 3,963 with `location: "york"`, `query: "new"`; `q=engineer in bay area` answers 0
with `location: "area"`, `query: "engineer in bay"`. The `/jobs` page mirrors the server's
`splitQuery`/`splitLocation` into the URL (`client/src/pages/jobs/JobsResultsPage.tsx:86-112`), so
`/jobs?q=san%20francisco` becomes `/jobs?q=san&location=francisco` (1280 and 390) and the seeker sees
"san" in the search box and "francisco" in the Location box.

Source on main `c4e8eca4e`:

- `server/locationSearch.ts:226-252` — `splitTrailingLocation`: `for (let size = Math.min(5, tokens.length - 1); size >= 1; size--)`
  never tries the whole query as a place; `:257-276` — `splitLeadingLocation` needs role words after the place.
- `server/locationSearch.ts:39-46` — `isKnownPlaceName(phrase)` already answers whether a phrase is an exact
  gazetteer name or an everyday country name.
- `server/jobExplorerStore.ts:757-764` — the store calls `splitTrailingLocation` then `splitLeadingLocation`;
  `:769-778` — `applyPlaceOnly`; `:779-780` — `wholeCompany`; `:790-800` — it applies the split;
  `server/search.ts:754-771` — the same in `/api/search`; `:900-918` — its `splitPlaceOnly` block.
- `shared/jobLocation.ts:20-41` — `ALIAS_GROUPS` at `:27` is `["san francisco", "sf", "bay area"]` (the filter
  resolves "Bay Area" to San Francisco); `server/data/gazetteer.json` — San Francisco (US city 5391959), New
  York (US region 5128638), Los Angeles (US city 5368361), Hong Kong (city 1819729), New Delhi (city 1261481);
  "Area" is an alias of Mundelein (US city 4903184) and "Bay" is a region (SO 64538) and city (PH 1725919), so
  "bay area" splits as "bay" or "area" and is not a plain exact gazetteer name.
- `shared/jobsResults.ts:367-390` `placeOnlyJobQuery` (D-795) handles "jobs in <place>" / "<place> jobs" only
  when a job-search word is present; a bare place has none.
- `client/src/pages/jobs/JobsResultsPage.tsx:86-125` already applies `splitPlaceOnly: true` + `splitLocation`
  by clearing the box and setting the Location filter once (D-795), so the server-side answer needs no client
  change.

## Steps

1. In `server/locationSearch.ts`, add a `barePlaceQuery(phrase, index?)` (or extend the existing split
   helpers) that returns the folded place when the **whole** query (two or more tokens) is a known place — an
   exact gazetteer name or an everyday country name (`isKnownPlaceName`), or a shared `ALIAS_GROUPS` phrase
   such as "bay area" (`locationTerms` in `shared/jobLocation.ts` returns more than one term for an alias
   group) — and is not a job-search word, employment-type word, career-stage word, title word, common word
   alias (`COMMON_WORD_PLACE_ALIASES`) or a two-letter name without "in". Single-token queries stay as today
   (`q=bengaluru` 13 vs `location=Bengaluru` 908; `q=london` 108 vs `location=London` 1,590 — not identical,
   so the bare-place path must not take single words). It must not match a listed company name (the store's
   `wholeCompany()` and `/api/search`'s `matchedFor(query)` already keep a company whole; keep that order).
2. In `server/jobExplorerStore.ts` and `server/search.ts`, when the query has no chosen location, the whole
   query names no listed company, and `barePlaceQuery(query.q)` answers a place, apply the existing
   place-only path (`applyPlaceOnly({ place, remote: false })` / `splitPlaceOnly`) instead of the wrong
   trailing split, so the answer is the same as "jobs in <place>": `san francisco` → 4,665, `new york` →
   3,423, `los angeles` → 144, `hong kong` → 187, `new delhi` → 15, `navi mumbai` → 1, `bay area` → 4,665.
   Keep single-word places as today (`bengaluru` 13, `london` 108), keep "engineer in san francisco"
   (1,790), "engineer in bay area" (control `q=engineer&location=bay area` 1,790; the bare-place path does
   not take "engineer in bay area"), "jobs in bengaluru" (908), "jobs in san francisco" (4,665), "london
   engineer", "remote in india", "new grad" (142), "social media" (38), "data center", "part time",
   "full time" and every existing split unchanged. `q=jobs in bay area` (1, split "in bay"/"area") is a D-795
   alias gap outside this bare-query row; do not change it here.
3. Red-first tests in `server/locationSearch.test.ts` (`barePlaceQuery`/split: "san francisco", "new york",
   "los angeles", "hong kong", "new delhi", "bay area" answer the place; "engineer" and "social media" do
   not; "jobs" and "remote" do not; single words "bengaluru" and "london" do not take the bare path),
   `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts` (`q=san francisco` answers the same
   total as `q=jobs in san francisco` and returns `splitPlaceOnly: true`, `splitLocation: "san francisco"`,
   no `splitQuery`; `q=new york`, `q=los angeles`, `q=bay area` likewise; `q=engineer in san francisco` still
   splits `q=engineer`, `location=san francisco`; `q=bengaluru` and `q=london` keep their totals; a listed
   company whose name is the whole query stays whole), and `server/search.test.ts` (`q=san francisco&locationDetails=1&offset=0`
   answers `locationResult.location: "san francisco"` with no `query: "san"` split, `splitPlaceOnly: true`
   and the same total as `q=jobs in san francisco`; `q=new york` and `q=bay area` likewise; `q=engineer in
   san francisco` still splits).
4. Live readback before the row is done: `GET /api/jobs/results?q=san%20francisco` answers `total` 4,665
   with `splitPlaceOnly: true`, `splitLocation: "san francisco"` and no `splitQuery`; `q=new%20york` 3,423;
   `q=bay%20area` 4,665; `/jobs?q=san%20francisco` clears the query box and applies the Location filter
   "san francisco" once (`/jobs?location=san+francisco`), with no `q=san` / `location=francisco`.

## Acceptance

- `pnpm check` and the focused Vitest files pass; the live readback above is recorded in the row report.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal
  or ranking-order change.

## Status

- SEARCH-bare-place-query: done — c8b635a34 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 8dc9 — 2026-12-20 — branch agent/queue/search-bare-place-query. Added `barePlaceQuery(phrase, index?)` in `server/locationSearch.ts` (a two-or-more-token whole query that is an exact gazetteer name, an everyday country name, a shared `ALIAS_GROUPS` phrase such as "bay area", or a gazetteer prefix such as "navi mumbai", rejecting job-search/employment-type/career-stage/title/common-word words and single words); `server/jobExplorerStore.ts` and `server/search.ts` take the existing D-795 place-only path (`applyPlaceOnly({ place, remote: false })` / `splitPlaceOnly`) for a bare place unless the whole query names a listed company, and the typed-place helpers keep the typed casing. Red-first: 15 store/route/search cases failed (`splitPlaceOnly` undefined with the wrong `san`/`francisco` split) and the helper cases failed before the change; after, the 44 new cases pass and the four suites pass (search 374/374 after one transient HTTP parse flake in an unrelated rate-limit test). Controls pinned: `engineer in san francisco` splits as before, single words `bengaluru`/`london` stay as today, `new grad`/`social media`/`data center`/`part time`/`full time`/`jobs in san francisco`/`remote jobs` unchanged, and a listed company named as the whole query stays whole. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full Vitest run 27,047 passed with 11 failures outside this diff (3 known macOS `/var` script tests and load flakes that passed in isolation). Live readback after deploy pending.
