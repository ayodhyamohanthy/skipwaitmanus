# SEARCH-common-word-place-split: "social media", "data center", "dev ops" and "fine art" answer 0 jobs on /jobs and wrong company-first results on /explore because the trailing-place splitter reads "media", "center", "ops" and "art" as places

| Field | Value |
|---|---|
| Task / tier | `SEARCH-common-word-place-split` / Tier 2 |
| Lane / branch | `search-common-word-place-split` / `agent/queue/search-common-word-place-split` |
| Packet | `docs/plans/SEARCH-common-word-place-split.md` |
| Checked | main `4260c8921` (live API `4834fab27`, web `e2f7ca72c`, read 2026-12-20), D-829 |
| Depends on | none (shares `server/locationSearch.ts` and its tests with the open `SEARCH-new-grad-query` row, D-810) |

## Why

D-503 (owner): SkipWait is a global job-search engine. "social media", "data center", "dev ops",
"fine art", "paid media", "digital media", "contact center", "ml ops", "people ops", "revenue
ops", "marketing ops", "business ops", "it ops", "corporate law", "react mobile" and "apple ios"
are ordinary job-search phrases. The trailing-place splitter (`splitTrailingLocation`,
`server/locationSearch.ts:205-226`) asks the gazetteer for an exact match, and the bundled
gazetteer holds several of these words as exact place names or aliases:

- `media` → Médéa (DZ, id 2488835, pop 145441) and Mehdya (MA, id 2542768, pop 31269), alias "Media";
- `center` → Ózd (HU, id 716671, pop 30056) and Tallmadge (US, id 5173623, pop 17512), alias "Center";
- `centre` → Centre regions (CM id 2233376, HT id 3728069, BF id 6930704);
- `art` → Watertown (US, id 5143396, pop 26780), alias "Art";
- `ops` → Sinop (BR, id 6318696, pop 223780), alias "Ops";
- `law` → Lawton (US, id 96655), alias "Law";
- `mobile` → Mobile (US, id 183289);
- `ios` → Ilhéus (BR, id 189149), alias "IOS".

The existing guards skip only `JOB_SEARCH_WORDS` (`:198`, D-758), `EMPLOYMENT_TYPE_WORDS`
(`:202`, D-789) and the open D-810 `CAREER_STAGE_WORDS` (`grad`, `mid`), so the splitter reads
the trailing word as a place and searches the remaining words with a location that holds no
jobs. On `/explore` the same split makes the one search box fall back to company-first results.

Live on 20 Dec 2026 (main `4260c8921`, API `4834fab27`, web `e2f7ca72c`):

| Query (`/api/jobs/results`) | Answer | Same query with an explicit place |
|---|---|---|
| `q=social media` | `total` 0, `splitQuery: "social"`, `splitLocation: "media"` | `&loc=India` 38; `&location=United States` 17; `&location=India` 3 |
| `q=data center` | `total` 0, `splitQuery: "data"`, `splitLocation: "center"` | `&loc=India` 99; `&location=United States` 87; `&location=India` 5 |
| `q=paid media` | `total` 0, `splitQuery: "paid"`, `splitLocation: "media"` | `&loc=India` 14; `&location=United States` 6 |
| `q=digital media` | `total` 0, `splitQuery: "digital"`, `splitLocation: "media"` | `&loc=India` 3; `&location=United States` 2 |
| `q=contact center` | `total` 0, `splitQuery: "contact"`, `splitLocation: "center"` | `&loc=India` 8; `&location=United States` 1 |
| `q=ml ops` | `total` 0, `splitQuery: "ml"`, `splitLocation: "ops"` | `&loc=India` 9; `&location=United States` 1 |
| `q=dev ops` | `total` 0, `splitQuery: "dev"`, `splitLocation: "ops"` | `&loc=India` 81 |
| `q=fine art` | `total` 0, `splitQuery: "fine"`, `splitLocation: "art"` | `&loc=India` 32 |
| `q=it ops` | `total` 0, `splitQuery: "it"`, `splitLocation: "ops"` | `&loc=India` 17 |
| `q=people ops` | `total` 0, `splitQuery: "people"`, `splitLocation: "ops"` | `&loc=India` 6 |
| `q=revenue ops` | `total` 0, `splitQuery: "revenue"`, `splitLocation: "ops"` | `&loc=India` 6 |
| `q=react mobile` | `total` 0, `splitQuery: "react"`, `splitLocation: "mobile"` | `&loc=India` 4 |
| `q=marketing ops` | `total` 0, `splitQuery: "marketing"`, `splitLocation: "ops"` | `&loc=India` 3 |
| `q=business ops` | `total` 0, `splitQuery: "business"`, `splitLocation: "ops"` | `&loc=India` 3 |
| `q=creative art` | `total` 0, `splitQuery: "creative"`, `splitLocation: "art"` | `&loc=India` 2 |
| `q=corporate law` | `total` 0, `splitQuery: "corporate"`, `splitLocation: "law"` | `&loc=India` 1 |
| `q=sec ops` | `total` 0, `splitQuery: "sec"`, `splitLocation: "ops"` | `&loc=India` 1 |
| `q=data ops` | `total` 0, `splitQuery: "data"`, `splitLocation: "ops"` | `&loc=India` 1 |
| `q=call center` | `total` 0, `splitQuery: "call"`, `splitLocation: "center"` | `&location=United States` 0 (no jobs either way) |
| `q=call centre` | `total` 0, `splitQuery: "call"`, `splitLocation: "centre"` | `&location=United States` 0 |
| `q=graphic art` | `total` 0, `splitQuery: "graphic"`, `splitLocation: "art"` | `&location=United States` 0 |
| `q=apple ios` | `total` 0, `splitQuery: "apple"`, `splitLocation: "ios"` | `&loc=India` 0 |

`GET https://skipwait.me/api/search` (the one search box, no explicit location):

| Query | Answer | With `loc=India` |
|---|---|---|
| `q=social media&locationDetails=1&typos=1&offset=0` | `kind: "company-name"`, `total` 151, `locationResult: {"location":"media","state":"none","query":"social"}` | `kind: "job-title"`, `total` 38, `locationTotal` 3 |
| `q=data center&...` | `kind: "company-name"`, `total` 1291, `locationResult: {"location":"center","state":"none","query":"data"}` | `kind: "job-title"`, `total` 99, `locationTotal` 5 |
| `q=paid media&...` | `kind: "job-title"`, `total` 51, `locationResult: {"location":"media","state":"none","query":"paid"}` | `kind: "job-title"`, `total` 14 |
| `q=digital media&...` | `kind: "company-name"`, `total` 225, `locationResult: {"location":"media","state":"none","query":"digital"}` | `kind: "job-title"`, `total` 4 |
| `q=contact center&...` | `kind: "job-title"`, `total` 11, `locationResult: {"location":"center","state":"none","query":"contact"}` | `kind: "job-title"`, `total` 8 |
| `q=ml ops&...` | `kind: "job-title"`, `total` 477, `locationResult: {"location":"ops","state":"none","query":"ml"}` | `kind: "job-title"`, `total` 7 |
| `q=dev ops&...` | `kind: "job-title"`, `total` 11868, `locationResult: {"location":"ops","state":"none","query":"dev"}` | `kind: "job-title"`, `total` 81 |
| `q=fine art&...` | `kind: "company-name"`, `total` 11, `locationResult: {"location":"art","state":"none","query":"fine"}` | `kind: "company-name"`, `total` 32 |
| `q=it ops&...` | `kind: "company-name"`, `total` 286, `locationResult: {"location":"ops","state":"none","query":"it"}` | `kind: "job-title"`, `total` 1 |
| `q=people ops&...` | `kind: "job-title"`, `total` 212, `locationResult: {"location":"ops","state":"none","query":"people"}` | `kind: "job-title"`, `total` 6 |
| `q=corporate law&...` | `kind: "job-title"`, `total` 214, `locationResult: {"location":"law","state":"none","query":"corporate"}` | `kind: "job-title"`, `total` 1 |
| `q=react mobile&...` | `kind: "company-name"`, `total` 27, `locationResult: {"location":"mobile","state":"none","query":"react"}` | `kind: "job-title"`, `total` 4 |

Rendered signed-out, `/jobs?q=social%20media`, `/jobs?q=data%20center`, `/jobs?q=paid%20media`
and `/jobs?q=ml%20ops` all show "0 jobs match this search. No jobs match this search."

Source on main `4260c8921`:

- `server/locationSearch.ts:195-226` — `TITLE_WORDS` (`:195`), `JOB_SEARCH_WORDS` (`:198`),
  `EMPLOYMENT_TYPE_WORDS` (`:202`), `splitTrailingLocation` (`:205-226`), the guard at `:221-222`;
  `"media"`, `"center"`, `"centre"`, `"art"`, `"ops"`, `"law"`, `"mobile"` and `"ios"` are not in
  `TITLE_WORDS` or the other guards, so the exact gazetteer match splits them.
- `server/data/gazetteer.json` — the exact aliases listed above.
- `server/jobExplorerStore.ts:713-715` — `/jobs` applies `splitTrailingLocation` to `query.q` and
  sets `splitQuery`/`splitLocation`.
- `server/search.ts:748` — `/api/search` applies `splitTrailingLocation` and sets
  `locationResult`/`effectiveLocation`.

No open row or pull request covers these words: `SEARCH-try-chips` (D-758) guards job-search
words; `SEARCH-employment-type-query` (D-789) guards time/part/day; `SEARCH-new-grad-query`
(D-810, open) guards career-stage words `grad`/`mid`; `JOBS-inline-place-query` (D-770),
`JOBS-remote-in-place` (D-798), `LOC-inline-country-alias` (D-804), `SEARCH-jobs-in-place-query`
(D-795), `SEARCH-role-jobs-query` (D-783) and `SEARCH-work-from-home-query` (D-796) cover other
query shapes.

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - add a reviewed `COMMON_WORD_PLACE_ALIASES` set with the common job-search words that are exact
    gazetteer aliases: `media`, `center`, `centre`, `art`, `ops`, `law`, `mobile`, `ios`;
  - in `splitTrailingLocation`, skip a trailing place whose words are in
    `COMMON_WORD_PLACE_ALIASES` beside the existing `JOB_SEARCH_WORDS` and
    `EMPLOYMENT_TYPE_WORDS` guards (`:221`), so "social media", "data center", "dev ops",
    "fine art", "paid media", "digital media", "contact center", "ml ops", "people ops",
    "revenue ops", "marketing ops", "business ops", "it ops", "corporate law", "react mobile" and
    "apple ios" are never split; keep real place splits ("social media in india" →
    `{ query: "social media", location: "india" }`, "data center remote" →
    `{ query: "data center", location: "remote" }`, "Engineer in Bengaluru", "engineer Raleigh"),
    the D-758/D-789/D-810 guards and every D-756/D-762/D-778/D-793 suggestion unchanged.
- **`server/locationSearch.test.ts`** (red first): a D-829 block pinning `splitTrailingLocation`
  null for "social media", "data center", "dev ops", "fine art", "paid media", "digital media",
  "contact center", "ml ops", "people ops", "corporate law", "react mobile", "apple ios"; controls
  "social media in india" → `{ query: "social media", location: "india" }`, "data center remote" →
  `{ query: "data center", location: "remote" }`, "Engineer in Bengaluru", "engineer Raleigh",
  "Remote roles", "part time", "full time"; keep every existing fixture unchanged.
- **`server/jobExplorerStore.test.ts`** and **`server/jobExplorerRoutes.test.ts`** (red first):
  `q=social media` answers the same catalog jobs as the same query with an explicit location and
  returns no `splitQuery`/`splitLocation`; `q=data center` and `q=dev ops` likewise; `q=social
  media in india` still splits the place India; keep every existing fixture unchanged.
- **`server/search.test.ts`** (red first): `q=social media` has no `locationResult.query: "social"`
  / `location: "media"` split and answers `kind: "job-title"` with the catalog's Social Media jobs
  on the fixture (not the company-name fallback); `q=data center` and `q=dev ops` likewise;
  `q=social media&loc=India` keeps the explicit location; `q=social media in india` still splits
  India; keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
`server/jobExplorerRoutes.test.ts` and `server/search.test.ts` with the open `SEARCH-new-grad-query`
(D-810) row and the other open search rows; whoever lands second merges current `main` and keeps
both changes. No schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "social media", "data center", "dev ops", "fine art", "paid media",
  "digital media", "contact center", "ml ops", "people ops", "revenue ops", "marketing ops",
  "business ops", "it ops", "corporate law", "react mobile" or "apple ios" on `/jobs` or
  `/explore` gets the real jobs those words match instead of 0 or wrong company-first results.
- **Truth:** the results are exactly the jobs the same words return with an explicit location; no
  invented job or count.
- **First page and other inputs unchanged:** "social media in india" (38), "data center remote",
  "Engineer in Bengaluru", "engineer Raleigh", "Remote roles", "part time", "full time",
  "new grad" (D-810), "engineer jobs" (D-783), "remote in india" (D-798) and every filter, sort,
  page and facet stay as today.
- **Failure stays honest:** a failed gazetteer or catalog read keeps the existing error answer; no
  invented job.
- **No new cost or risk:** reuses the existing gazetteer and the existing Location filter; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; affected location, search and
  job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check
  and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=social%20media` answers the
  then-current count (38 with `loc=India` on 20 Dec 2026) with no `splitQuery`/`splitLocation`;
  `?q=data%20center` 99; `?q=dev%20ops` 81; `?q=fine%20art` 32; `?q=paid%20media` 14;
  `?q=digital%20media` 3; `?q=contact%20center` 8; `?q=ml%20ops` 9; `?q=people%20ops` 6;
  `?q=it%20ops` 17; `?q=corporate%20law` 1; `?q=react%20mobile` 4; `/jobs?q=social%20media`
  lists the Social Media jobs; `/api/search?q=social%20media&locationDetails=1&typos=1` answers
  `kind: "job-title"` with no `locationResult.query` split; "social media in india",
  "data center remote", "Engineer in Bengaluru" and "engineer Raleigh" are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `4260c8921`, API `4834fab27`, web `e2f7ca72c`):
  `GET https://skipwait.me/api/jobs/results?q=social%20media` (0, split "social"/"media"),
  `&loc=India` (38), `&location=United%20States` (17), `&location=India` (3);
  `?q=data%20center` (0, split "data"/"center"), `&loc=India` (99), `&location=United%20States` (87);
  `?q=paid%20media` (0), `&loc=India` (14), `&location=United%20States` (6);
  `?q=digital%20media` (0), `&loc=India` (3), `&location=United%20States` (2);
  `?q=contact%20center` (0), `&loc=India` (8), `&location=United%20States` (1);
  `?q=ml%20ops` (0), `&loc=India` (9), `&location=United%20States` (1);
  `?q=dev%20ops` (0), `&loc=India` (81); `?q=fine%20art` (0), `&loc=India` (32);
  `?q=it%20ops` (0), `&loc=India` (17); `?q=people%20ops` (0), `&loc=India` (6);
  `?q=revenue%20ops` (0), `&loc=India` (6); `?q=react%20mobile` (0), `&loc=India` (4);
  `?q=marketing%20ops` (0), `&loc=India` (3); `?q=business%20ops` (0), `&loc=India` (3);
  `?q=creative%20art` (0), `&loc=India` (2); `?q=corporate%20law` (0), `&loc=India` (1);
  `?q=sec%20ops` (0), `&loc=India` (1); `?q=data%20ops` (0), `&loc=India` (1);
  `?q=call%20center` (0, split "call"/"center"); `?q=call%20centre` (0, split "call"/"centre");
  `?q=graphic%20art` (0, split "graphic"/"art"); `?q=apple%20ios` (0, split "apple"/"ios");
  `GET https://skipwait.me/api/search?q=social%20media&locationDetails=1&typos=1&offset=0`
  (`kind: "company-name"`, `total` 151, `locationResult: {"location":"media","state":"none","query":"social"}`),
  `&loc=India` (`kind: "job-title"`, `total` 38, `locationTotal` 3); `?q=data%20center` (1291,
  split "data"/"center") vs `&loc=India` (99); `?q=dev%20ops` (11868, split "dev"/"ops") vs
  `&loc=India` (81); `?q=fine%20art` (11, split "fine"/"art") vs `&loc=India` (32);
  `?q=it%20ops` (286, split "it"/"ops") vs `&loc=India` (1); `?q=people%20ops` (212, split
  "people"/"ops") vs `&loc=India` (6); `?q=corporate%20law` (214, split "corporate"/"law") vs
  `&loc=India` (1); `?q=react%20mobile` (27, split "react"/"mobile") vs `&loc=India` (4);
  `/jobs?q=social%20media`, `/jobs?q=data%20center`, `/jobs?q=paid%20media`, `/jobs?q=ml%20ops`
  ("0 jobs match this search.").
- `server/locationSearch.ts:195-226`; `server/data/gazetteer.json`; `server/jobExplorerStore.ts:713-715`;
  `server/search.ts:748`.
- D-503, D-758, D-770, D-783, D-789, D-795, D-796, D-798, D-804, D-810, D-153, D-437, D-434,
  D-200, D-085.

## Status

- SEARCH-common-word-place-split: done — 7cd47ce0a — new-provider-19/deepseekv4.1-flash-1214 · 5465 — 2026-12-20 — branch agent/queue/search-common-word-place-split. `server/locationSearch.ts` adds `COMMON_WORD_PLACE_ALIASES` (`media`, `center`, `centre`, `art`, `ops`, `law`, `mobile`, `ios`, plus `ml` and `it` for the leading-place splitter) and skips those words as a trailing or leading place, so "social media", "data center", "dev ops", "fine art", "ml ops" and "it ops" are searched as typed; real splits ("social media in india", "data center remote", "Engineer in Bengaluru", "engineer Raleigh") and the D-758/D-789/D-810 guards are unchanged. Red-first tests in `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/search.test.ts` (24 failed before the fix, 781 passed after across the four files); `pnpm check`, design-token audit, migration lint, deploy triggers, scope check and `pnpm build` pass; full vitest 26,583 passed / 70 skipped with 9 failures (6 load flakes passing alone, 3 pre-existing macOS script tests failing on main too). Live readback pending the merge and deploy.
