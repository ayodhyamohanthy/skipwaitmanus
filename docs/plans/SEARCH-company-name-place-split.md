# SEARCH-company-name-place-split: company names whose last word is a place alias are split into a place

| Field | Value |
|---|---|
| Task / tier | `SEARCH-company-name-place-split` / Tier 2 |
| Lane / branch | `search-company-name-place-split` / `agent/queue/search-company-name-place-split` |
| Packet | `docs/plans/SEARCH-company-name-place-split.md` |
| Depends on | none (shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/search.ts`, `server/search.test.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts` with the open search rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 21 Dec 2026; D-503, D-783, D-795, D-815, D-862, D-870, D-966, D-153, D-437) |
| Checked | main `47ef8d2ae` (live API `0b9d70002`, web `baea85aeb`, 21 Dec 2026), D-979 |

## Why

A seeker who types a company name whose last word is also a place alias — "goldman sachs", "morgan
stanley", "wells fargo", "capital one", "bank of america" — gets 0 jobs or unrelated jobs on `/jobs`,
and the one search box shows the wrong company or no company card. The trailing-place splitter reads
the last word as a place:

| Query (live 21 Dec 2026, API `0b9d70002`) | `/api/jobs/results` | Split | `/api/search` |
|---|---|---|---|
| `goldman sachs` | `total` 0 | `splitQuery: "goldman"`, `splitLocation: "sachs"` | `kind: "company-name"`, `total` 0, `locationResult: {"location":"sachs","state":"none","query":"goldman"}`, `companies: []`, `discovered: ["Goldman Sachs"]` |
| `morgan stanley` | 0 | `morgan` / `stanley` | `discovered: ["Morgan Wallen"]`, `locationResult: {"location":"stanley","state":"none","query":"morgan"}` |
| `wells fargo` | 0 | `wells` / `fargo` | `discovered: ["Wells","Wells Fargo"]`, `locationResult: {"location":"fargo","state":"none","query":"wells"}` |
| `capital one` | 0 | `capital` / `one` | `discovered: ["Capital","Capital"]`, `locationResult: {"location":"one","state":"none","query":"capital"}` |
| `bank of america` | 13 (Brex, Adyen, Doit, Robinhood, Affirm, Payoneer, Upstart) | `bank of` / `america` | `discovered: ["Bank of America","Bank of England"]`, `locationResult: {"location":"america","state":"matched","query":"bank of"}` |

Rendered live at 1280 and 390:

- `/jobs?q=goldman%20sachs` rewrites to `/jobs?q=goldman&location=sachs` and shows `0 jobs match this
  search.` with `Sign in to save “goldman” in sachs.`
- `/jobs?q=capital%20one` rewrites to `/jobs?q=capital&location=one` and shows 0 jobs.
- `/jobs?q=bank%20of%20america` rewrites to `/jobs?q=bank+of&location=america` and shows 13 unrelated
  jobs (Brex, Adyen, Doit, Robinhood, Affirm, Payoneer, Upstart).
- `/jobs?q=morgan%20stanley` rewrites to `/jobs?q=morgan&location=stanley` and shows 0 jobs.
- `/jobs?q=wells%20fargo` rewrites to `/jobs?q=wells&location=fargo` and shows 0 jobs at 390.
- `/explore?q=goldman%20sachs` shows `Pick a company from the suggestions.` with the Goldman Sachs
  suggestion (the suggestion opens the discovered company panel, so the company is reachable only
  after a second click).
- `/explore?q=morgan%20stanley` shows `Morgan Wallen` (morganwallen.com) and `No matching jobs in
  stanley right now.`
- `/explore?q=capital%20one` shows `Capital` (capital.de, capital.fr) and `No matching jobs in one
  right now.`
- `/explore?q=wells%20fargo` shows `Pick a company from the suggestions.` with Wells Fargo and Wells.
- `/explore?q=bank%20of%20america` shows `Pick a company from the suggestions.` with Bank of America
  and Bank of England, and `Other jobs that mention “bank of america”` (Payoneer, OakNorth Bank,
  Moniepoint).

The gazetteer explains each split: `Sachs` is an alias of Sachse, Texas; `One` is an alias of Onex,
Switzerland; `Stanley` and `Fargo` are cities; `America` is an everyday country alias of the United
States. `/api/locations?q=sachs` suggests `Sachse, Texas, United States`; `?q=one` suggests `Onex,
Geneva, Switzerland`; `?q=fargo` suggests `Fargo, North Dakota, United States`; `?q=stanley` suggests
`Stanley`; `?q=america` suggests `United States`.

Source on main `47ef8d2ae`:

- `server/locationSearch.ts:346-390` — `splitTrailingLocation` splits any trailing exact gazetteer
  alias (or country alias) when the head is non-empty and the tail is not a guarded job-search,
  employment-type, career-stage, common-word, abbreviation or tech word. It has no company-name
  guard.
- `server/jobExplorerStore.ts:944-945,965-971` — `wholeCompany()` checks only
  `companies.status = 'listed' AND LOWER(TRIM(c.name)) = query.q`; the split is skipped only for a
  listed company whose exact name is the whole query. Goldman Sachs, Morgan Stanley, Wells Fargo,
  Capital One and Bank of America are not listed directory rows (the directory has none of them), so
  the split wins.
- `server/search.ts:844-855,868` — `matchedFor(query)` searches only the listed directory snapshot
  (`snapshot.companies`), and the split runs only when `whole.length === 0`. Discovered companies are
  fetched later (`discoverSafely`, `server/search.ts:493-500,1300`), after the split has already
  rewritten the query, so the discovered company never gets the whole query.
- `server/companyDiscovery.ts:21-23,223` — `COMPANY_DISCOVERY_ENABLED = true`, `discoverCompanies`
  answers the discovered companies for a query; `shared/companies.ts:18` — `companyStatuses` is
  `["listed", "hidden"]`, so discovered companies are not in `companies` at all.

No open row or pull request covers it: `SEARCH-company-place-jobs-query` (D-966) is
`<company> <place>` with a job-search word; `SEARCH-role-company-place-alias` (D-868) is role +
company when the name is a place alias; `SEARCH-jobs-at-company-place-alias` (D-843) is "jobs at
sofi"; `SEARCH-place-alias-group-split` (D-897) is shared alias groups in the splitter;
`SEARCH-bare-place-query` (D-862) is a bare place; `SEARCH-company-role-typos` and
`JOBS-company-typo-query` are misspellings; `SEARCH-tech-word-place-alias` (D-931) and
`SEARCH-abbreviation-place-alias` (D-876) are role/tech words.

## What to build (`owns`)

1. **Keep a whole company name unsplit before a trailing or leading place split** on `/jobs`
   (`server/jobExplorerStore.ts`) and the one search box (`server/search.ts`): when the whole query
   names a known company — a listed directory company (`companies.status = 'listed'`), a discovered
   company (the discovery outcome for the query, e.g. `discoverCompanies`/`discoverSafely`), or a
   catalog company name (`catalogJobs.companyName`/company facet) — do not apply
   `splitTrailingLocation`/`splitLeadingLocation` and do not rewrite the URL or the alert to
   `q=<head>&location=<tail>`. The existing `wholeCompany()` and `matchedFor(query)` guards stay for
   listed companies; extend the guard to discovered and catalog companies.
2. **Keep real place queries unchanged**: "london engineer", "engineer in bengaluru", "new york",
   "software engineer bengaluru", "london stripe jobs" (D-966), "sofi engineer" (D-868), "jobs at
   sofi" (D-843), "san francisco" (D-862) and the D-876/D-931 word guards keep their current
   answers.
3. **Tests (red first)** in `server/locationSearch.test.ts`, `server/search.test.ts` and
   `server/jobExplorerStore.test.ts` with the live strings: `goldman sachs`, `morgan stanley`,
   `wells fargo`, `capital one`, `bank of america` stay whole (no `splitQuery`/`splitLocation`, no
   wrong company card, no unrelated jobs); the existing place-split fixtures still split.
4. **Live readback after deploy**: `GET /api/jobs/results` and `GET /api/search` for the five
   queries; rendered `/jobs` and `/explore` at 1280 and 390 show the company (or its suggestion)
   without a `location=sachs`/`stanley`/`fargo`/`one`/`america` rewrite.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal, matching, ranking, filter or API-shape change.

Owns: `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/search.ts`,
`server/search.test.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`,
`docs/plans/SEARCH-company-name-place-split.md`,
`docs/plans/tasks/1297-SEARCH-company-name-place-split.json`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person typing a company name** sees that company (or its suggestion) and its jobs, not a
  different company or unrelated jobs.
- **Any device and entry path:** `/jobs` and `/explore` both keep the whole query; the alert caption
  no longer promises to save a search for a place that is not a place.
- **Truth:** the splitter only splits a trailing place when the whole query does not name a known
  company; no count or availability claim is added (D-176).
- **Reversible:** one company-name guard in the two search callers; no schema or switch.
- **Strongest counterargument:** these companies are discovered rather than listed and have no
  catalog jobs today, so the seeker can still click the suggestion; but the page shows a different
  company (Morgan Wallen, Capital) or 13 unrelated jobs, and the alert promises to save "goldman in
  sachs", which is wrong.

## Acceptance

- Red-first tests fail before the fix and pass after; affected search suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy, live readback of `/api/jobs/results` and
  `/api/search` for the five queries and rendered `/jobs` and `/explore` at 1280 and 390.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal, matching, ranking, filter or API-shape change.

## Sources

- Main `47ef8d2ae`, 21 Dec 2026: `server/locationSearch.ts:346-390,396-418`;
  `server/jobExplorerStore.ts:944-945,965-971`; `server/search.ts:844-855,868,493-500,1300`;
  `server/companyDiscovery.ts:21-23,223`; `shared/companies.ts:18`; D-503, D-783, D-795, D-815,
  D-862, D-870, D-966, D-153, D-437, D-434, D-200, D-085.
- Live reads 21 Dec 2026 (API `0b9d70002`, web `baea85aeb`): `GET
  https://skipwait.me/api/jobs/results?q=goldman%20sachs&offset=0` (0, splitQuery "goldman",
  splitLocation "sachs"); `?q=morgan%20stanley` (0, "morgan"/"stanley"); `?q=wells%20fargo` (0,
  "wells"/"fargo"); `?q=capital%20one` (0, "capital"/"one"); `?q=bank%20of%20america` (13,
  "bank of"/"america"); `GET https://skipwait.me/api/search?q=goldman%20sachs&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0`
  (company-name, 0, locationResult sachs, discovered Goldman Sachs); `?q=morgan%20stanley`
  (discovered Morgan Wallen, locationResult stanley); `?q=capital%20one` (discovered Capital,
  locationResult one); `?q=wells%20fargo` (discovered Wells, Wells Fargo, locationResult fargo);
  `?q=bank%20of%20america` (discovered Bank of America, Bank of England, locationResult america);
  `/api/locations?q=sachs` (Sachse, Texas), `?q=one` (Onex, Geneva), `?q=fargo` (Fargo, North
  Dakota), `?q=stanley` (Stanley), `?q=america` (United States); `GET https://skipwait.me/api/health`
  commitSha `0b9d70002959824b29621f9a4af378a26b4f3911`.

## Status

- SEARCH-company-name-place-split: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-21 — branch
  agent/queue/search-company-name-place-split; row registered by D-979 (CEO review); live evidence
  above; build in progress.
- Evidence — SEARCH-company-name-place-split — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-21
  Branch agent/queue/search-company-name-place-split @ 88d3d924a, merged with origin/main aa9bddfed
  Red first: 20 failing before the fix in server/locationSearch.test.ts, server/search.test.ts, server/jobExplorerStore.test.ts
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1633 files passed / 28649 tests passed / 70 skipped / 9 failed (4 known local script flakes, 1 seekerAgentCircles flake passing alone, 4 server/deployTipOnly.test.ts pre-existing main failure from #4214 with fix PR #4216 open) · build 0
  Live: pending deploy
  Left out / follow-ups: none
