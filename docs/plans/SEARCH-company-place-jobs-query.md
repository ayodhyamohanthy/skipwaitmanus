# SEARCH-company-place-jobs-query: "london stripe jobs" and "stripe london jobs" answer 0 while "stripe london" answers 43

| Field | Value |
|---|---|
| Task / tier | `SEARCH-company-place-jobs-query` / Tier 2 |
| Lane / branch | `search-company-place-jobs-query` / `agent/queue/search-company-place-jobs-query` |
| Packet | `docs/plans/SEARCH-company-place-jobs-query.md` |
| Depends on | none (shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/search.ts`, `server/search.test.ts` with the open search rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-783, D-795, D-815, D-862, D-870, D-153, D-437) |
| Checked | main `5af6d55a5` (live API `0b1be7b9c`, web `0b1be7b9c`, 20 Dec 2026), D-966 |

## Why

A seeker who types a company and a place with a job-search word — "stripe london jobs", "london stripe jobs",
"openai london jobs", "london google jobs" — gets 0 jobs on `/jobs`, while "stripe london" answers 43 and the
one search box answers "stripe london jobs" with 725 (43 in London). The place-first order ("london stripe
jobs", "london stripe") answers 0 on both surfaces, and when the company name is also a gazetteer alias
("google", "meta") the splitter reads the company as the place:

| Query (live 20 Dec 2026, API `0b1be7b9c`) | `/api/jobs/results` | Split | Control |
|---|---|---|---|
| `q=stripe london jobs` | `total` 0 | `splitQuery: "stripe london"` | `q=stripe london` 43; `q=stripe jobs london` 43 |
| `q=stripe london careers` | 0 | `splitQuery: "stripe london"` | `q=stripe london` 43 |
| `q=stripe london roles` | 0 | `splitQuery: "stripe london"` | `q=stripe london` 43 |
| `q=london stripe jobs` | 0 | `splitQuery: "london stripe"` | `q=stripe london` 43 |
| `q=london stripe` | 0 | no split | `q=stripe london` 43 |
| `q=london stripe careers` | 0 | `splitQuery: "london stripe"` | `q=stripe london` 43 |
| `q=openai london jobs` | 0 | `splitQuery: "openai london"` | `q=openai london` 46 |
| `q=london openai jobs` | 0 | `splitQuery: "london openai"` | `q=openai london` 46 |
| `q=london google jobs` | 0 | `splitQuery: "london"`, `splitLocation: "google"` | `q=google london` 0 (Google has 0 catalog jobs); `q=stripe london` 43 |
| `q=london meta jobs` | 0 | `splitQuery: "london"`, `splitLocation: "meta"` | `q=meta london` 1 |
| `q=london amazon jobs` | 0 | `splitQuery: "london amazon"` | `q=amazon london` 1 |

The one search box (`/api/search`) mirrors it: `q=london stripe` → `total` 0; `q=london stripe jobs` → 0
with `splitQuery: "london stripe"`; `q=london google jobs` → 1,587 with `splitQuery: "london"`,
`locationResult: {"location":"google","query":"london"}`; `q=london meta jobs` → 1,587 with
`locationResult: {"location":"meta","query":"london"}`; `q=london openai jobs` → 10 with
`splitQuery: "london openai"`; `q=london amazon jobs` → 0 with `splitQuery: "london amazon"` — while
`q=stripe london jobs` answers `kind: "company-name"`, `total` 725, `locationTotal` 43,
`locationResult: {"location":"london","query":"stripe"}`.

Source on main `5af6d55a5`:

- `server/jobExplorerStore.ts:918-965` — the D-783 strip block: `stripJobSearchWord("stripe london jobs")` →
  `{ query: "stripe london", words: ["jobs"] }`; `keptPlace = splitTrailingLocation("stripe london")` →
  `{ query: "stripe", location: "london" }`; the condition at `:958`
  `keptPlace && listed.length > 0 && !namesListedCompany(listed, keptPlace.query)` is false because "stripe"
  names a listed company (`namesListedCompany`, `:470-483`), so the split is skipped and `query.q` becomes
  "stripe london" → 0. The guard exists to keep "google careers"/"stripe careers" whole, but here the kept
  words are a company plus a separate trailing place.
- `server/locationSearch.ts:380-401` — `splitLeadingLocation` requires `queryHasJobTitleWords(query)` after
  the place (`:396`), so "london stripe jobs" (rest "stripe jobs") and "london stripe" (rest "stripe") never
  split; `splitTrailingLocation` (`:331-374`) rejects a tail containing a job-search word ("jobs") and finds
  no place in "london stripe" (stripe is not a gazetteer name), so the D-783 strip leaves "london stripe" as
  the title query → 0. For "london google jobs"/"london meta jobs", `splitTrailingLocation("london google")`
  finds "google"/"meta" as a gazetteer alias and splits the company as the location (`splitLocation:
  "google"`/`"meta"`), leaving "london" as the query.
- `server/search.ts:1104-1140` — the same D-783 strip path in the one search box: `keptSplit =
  splitTrailingLocation(keptQuery)` and `if (keptSplit && matchedFor(keptSplit.query).length === 0)` (`:1131`)
  — for "london stripe jobs" the kept words "london stripe" have no trailing place; for "london google jobs"
  the kept words "london google" split "google" as the place.
- `shared/jobsResults.ts:351-368` `stripJobSearchWord`; `shared/jobTitleTerms.ts:558-561`
  `queryHasJobTitleWords`.

## What to build (`owns`)

- **`server/jobExplorerStore.ts`**: in the D-783 strip block, when the kept words are `<company> <place>` (a
  listed company's exact name or alias followed by a known place) or `<place> <company>`, answer the
  company's jobs in that place: `query.q = company`, `query.location = place`, `splitQuery = company`,
  `splitLocation = place`. Allow the trailing-place split when `keptPlace.query` names a listed company
  exactly (the company stays the query, the place becomes the location) instead of skipping it because
  `namesListedCompany` is true; and when `splitTrailingLocation(kept)` finds no place, try
  `splitLeadingLocation(kept)` (or a leading-place probe) and accept it when the rest names a listed company
  exactly. Keep "google careers", "stripe careers", "stripe jobs", "jobs at stripe", "stripe london" (43),
  "stripe jobs london" (43), "stripe london engineer" (6) and every existing split unchanged.
- **`server/search.ts`**: the same in the one search box's D-783 strip path (`:1104-1140`), so
  `q=london stripe jobs`, `q=london stripe`, `q=london google jobs`, `q=london meta jobs`,
  `q=london openai jobs` and `q=london amazon jobs` answer the company's jobs in that place with
  `locationResult: {"location": place, "state": "matched", "query": company}`; keep `q=stripe london jobs`
  (725, 43 in London) and every existing answer unchanged.
- **Tests (red first):** `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`
  (`q=stripe london jobs` answers the same catalog jobs as `q=stripe&location=london` with
  `splitQuery: "stripe"`, `splitLocation: "london"`; `q=london stripe jobs` and `q=london stripe` likewise;
  `q=london google jobs` answers `splitQuery: "google"`, `splitLocation: "london"`; `q=london meta jobs`
  likewise; `q=google careers` and `q=stripe careers` stay company queries), `server/search.test.ts`
  (`q=london stripe jobs` has `locationResult: {"location":"london","state":"matched","query":"stripe"}` and
  the same jobs as `q=stripe&loc=london`; `q=london google jobs` has
  `locationResult: {"location":"london","query":"google"}`). Keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "stripe london jobs", "london stripe jobs", "london stripe", "openai london jobs",
  "london google jobs" or "london meta jobs" in the `/jobs` search box or the one search box gets the
  company's jobs in that place, the same as choosing the company and the Location filter.
- **Truth:** the company is the listed company's own name or alias and the place is the gazetteer's own
  match; no company or place is invented and no job is added.
- **First page and other inputs unchanged:** "stripe london" (43), "stripe jobs london" (43),
  "stripe london engineer" (6), "google careers", "stripe careers", "jobs at stripe", "stripe jobs",
  "engineer in london", "london engineer" and every existing split stay as today; every filter, sort, page
  and facet unchanged.
- **Failure stays honest:** a failed gazetteer read keeps today's literal search; no invented place.
- **No new cost or risk:** reuses the existing listed-company read and splitters; no provider call, schema,
  migration, switch, dependency or environment key.

## Acceptance

- Red-first `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and
  `server/search.test.ts`; affected job-explorer, search and `/jobs` suites pass; `pnpm check`,
  `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI green on the exact head
  (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=stripe%20london%20jobs` answers the
  then-current Stripe London count (43 on 20 Dec 2026) with `splitQuery: "stripe"` and
  `splitLocation: "london"`; `q=london%20stripe%20jobs` and `q=london%20stripe` answer the same count;
  `q=london%20google%20jobs` answers `splitQuery: "google"`, `splitLocation: "london"`;
  `/jobs?q=stripe%20london%20jobs` shows the same count and list; `q=stripe%20london` and a query with no
  company-and-place pair are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `0b1be7b9c`, web `0b1be7b9c`):
  `GET https://skipwait.me/api/jobs/results?q=stripe%20london%20jobs` (0, splitQuery "stripe london"),
  `?q=stripe%20london%20careers` (0), `?q=stripe%20london%20roles` (0), `?q=london%20stripe%20jobs` (0,
  splitQuery "london stripe"), `?q=london%20stripe` (0), `?q=london%20stripe%20careers` (0),
  `?q=openai%20london%20jobs` (0), `?q=london%20openai%20jobs` (0), `?q=london%20google%20jobs` (0,
  splitQuery "london", splitLocation "google"), `?q=london%20meta%20jobs` (0, splitQuery "london",
  splitLocation "meta"), `?q=london%20amazon%20jobs` (0); controls `?q=stripe%20london` (43),
  `?q=stripe%20jobs%20london` (43), `?q=stripe%20london%20engineer` (6), `?q=openai%20london` (46),
  `?q=amazon%20london` (1), `?q=meta%20london` (1), `?q=google%20london` (0);
  `/api/search?q=london%20stripe&offset=0&locationDetails=1` (0), `?q=london%20stripe%20jobs` (0, splitQuery
  "london stripe"), `?q=london%20google%20jobs` (1587, splitQuery "london", locationResult google),
  `?q=london%20meta%20jobs` (1587, locationResult meta), `?q=london%20openai%20jobs` (10, splitQuery
  "london openai"), `?q=london%20amazon%20jobs` (0), `?q=stripe%20london%20jobs` (company-name 725,
  locationTotal 43, locationResult london, query stripe).
- `server/jobExplorerStore.ts:470-483,918-965`; `server/locationSearch.ts:331-374,380-401`;
  `server/search.ts:1104-1140`; `shared/jobsResults.ts:351-368`; `shared/jobTitleTerms.ts:558-561`.
- D-503, D-783, D-795, D-815, D-862, D-870, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-company-place-jobs-query: done — f56ed1b27 — DeepSeek V4.1 Flash · 690d — 2026-12-21 — branch agent/queue/search-company-place-jobs-query. Built: `server/jobExplorerStore.ts` reads the D-783 kept words as `<company> <place>` (accepting the trailing-place split when the query names a listed company exactly) and `<place> <company>` (leading-place probe with a title word so the gazetteer guards hold, accepted only when the rest names a listed company exactly), and answers a no-job-word leading place plus listed company the same way (`q=london stripe`); `server/search.ts` applies the same readings in its D-783 strip path and adds the no-job-word leading place-plus-company step, setting `matched` so the one search box returns the company's jobs in that place with `locationResult: {"location": <place>, "state": "matched", "query": <company>}`. Red-first tests: `server/jobExplorerStore.test.ts` (`q=stripe london jobs`, `stripe london careers`, `stripe london roles`, `london stripe jobs`, `london stripe`, `london stripe careers`, `openai london jobs`, `london openai jobs`, `london google jobs`, `london meta jobs`, `london amazon jobs` with `splitQuery`/`splitLocation`, same jobs as explicit filters, controls `stripe london`, `google careers`, `stripe careers`), `server/jobExplorerRoutes.test.ts` (route counts/splits and explicit-filter parity), `server/search.test.ts` (`q=london stripe jobs` and `q=london stripe` `locationResult` query stripe and same jobs as `q=stripe&loc=london`, `london google/meta/openai/amazon jobs`, control `stripe london jobs`). Affected suites (`jobExplorerStore`, `jobExplorerRoutes`, `search`, `locationSearch`) 1,596/1,596; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `node scripts/queueJsonCanonical.mjs --check`, `node scripts/taskRows.mjs --check` and `pnpm build` pass on the branch merged with main `47ef8d2ae`; full local vitest 28,293 passed with 4 pre-existing environment failures in script tests on macOS temp paths also seen on main; required CI and the live check after deploy pending.
