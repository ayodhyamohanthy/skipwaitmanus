# JOBS-1930-location-country-region: country-prefix and multi-country Location labels stay as raw strings

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-country-region` / Tier 2 |
| Lane / branch | `jobs-1930-location-country-region` / `agent/queue/jobs-1930-location-country-region` |
| Depends on | none (shares `server/jobSources/greenhouse.ts` and `server/jobPlaces.ts` with the todo `JOBS-1930-location-apac-uganda`, D-741) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) (closed; follow-up) |
| Checked | main `79eef5e6a` (live API `f13d1ede8`, 2026-12-19), D-743 |

## Why

Issue #1930 expects "Every location label is a whole place name". `JOBS-1930-location-places` (D-625),
`JOBS-1930-location-in-office` (D-632), `JOBS-1930-location-office-suffix` (D-726) and the todo
`JOBS-1930-location-apac-uganda` (D-741, bare region codes) normalized several families. Live
`GET https://skipwait.me/api/jobs/results` (2,131 location labels) still shows country-prefix and
multi-country labels as raw strings:

| Live label | Jobs | Live label | Jobs |
|---|---:|---|---:|
| `Americas` | 59 | `Canada, United States` | 4 |
| `Canada-Toronto` (stored `Canada - Toronto`) | 44 | `US, Canada` | 4 |
| `USA/Canada` | 8 | `US/Canada` | 4 |
| `Canada Locations` | 4 | `US/LATAM` | 4 |
| `Europe, Americas` | 3 | `Europe/ Americas` | 3 |
| `Mapbox Japan` | 3 | `Americas, Europe` | 2 |
| `United States & Canada` | 2 | `Americas, EU` | 1 |
| `APAC - Australia` | 1 | `Australia, Singapore, Malaysia, Hong Kong` | 1 |
| `Canada (EST)` | 1 | `Canada (Ontario)` | 1 |
| `Canada, - India` | 1 | `Canada, UK` | 1 |
| `Japan - APAC` | 1 | `Korea, Japan` | 1 |
| `New York, US, Canada` | 1 | `Singapore, - APAC` | 1 |
| `Singapore, Australia` | 1 | `US and Canada time zones` | 1 |
| `USA - Boston, MA` | 1 | `Any, United States` (in `/api/search` hits) | — |

Live evidence, 19 Dec 2026 (API `f13d1ede8`):

- `GET https://skipwait.me/api/jobs/results?location=Canada-Toronto` answers 44 jobs whose stored
  `locations` are `["Canada - Toronto"]` (Greenhouse `capco`), and the facet key is `Canada-Toronto`.
- `GET https://skipwait.me/api/jobs/results?location=Americas` answers 59 jobs whose stored `locations`
  are `["Americas"]` (Ashby `revenuecat`, Greenhouse `alpaca`).
- `GET https://skipwait.me/api/search?q=dev` returns job hits with `locations: ["Canada - Toronto"]`,
  `["Any, United States", "AMER"]`, `["Americas"]`, `["APAC"]` and `["Boston, United States"]`.
- `parseGreenhouseLocation` on main `79eef5e6a` keeps `Canada - Toronto`, `Canada-Toronto`,
  `Any, United States`, `Americas`, `US/LATAM`, `APAC - Australia`, `Japan - APAC` and
  `Singapore, - APAC` unchanged (reproduced with the live strings).
- `server/jobPlaces.ts` `option("Canada - Toronto")` resolves to `Toronto, Ontario, Canada`, but
  `option("Canada-Toronto")`, `option("Americas")`, `option("USA/Canada")`, `option("Canada Locations")`,
  `option("Canada, United States")`, `option("US, Canada")`, `option("US/Canada")`, `option("US/LATAM")`,
  `option("Europe, Americas")`, `option("APAC - Australia")`, `option("Japan - APAC")`,
  `option("Singapore, - APAC")`, `option("Canada (EST)")`, `option("Canada, - India")`,
  `option("Canada, UK")`, `option("Korea, Japan")`, `option("New York, US, Canada")`,
  `option("Singapore, Australia")`, `option("US and Canada time zones")`, `option("USA - Boston, MA")`
  and `option("Mapbox Japan")` all return `kind: "text"` (raw label), so the Location filter shows them
  as places.

D-741 covers only bare region codes (`APAC`, `AMER`, `EMEA`, `NAMER`, `S.AMER`, `LATAM`) and the
`APAC` → Apac, Uganda gazetteer match. The country-prefix and multi-country labels above are not covered
by any open row or pull request.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`** (`parseGreenhouseLocation`):
  - strip a leading country/region prefix before ` - ` or `-` when a place follows (`Canada - Toronto` →
    `Toronto`, `USA - Boston, MA` → `Boston, MA`, `APAC - Australia` → `Australia`), and a trailing
    ` - <region code>` / `, - <region code>` (`Japan - APAC` → `Japan`, `Singapore, - APAC` → `Singapore`);
  - drop a trailing timezone qualifier (`Canada (EST)` → `Canada`) while keeping a place qualifier
    (`Canada (Ontario)` stays `Canada (Ontario)` as the existing fixture pins);
  - split multi-country labels on `/`, `&`, ` and ` and on a comma when both sides are countries/regions
    (`USA/Canada` → `US`, `Canada`; `US, Canada` → `US`, `Canada`; `US/Canada` → `US`, `Canada`;
    `Canada, United States` → `Canada`, `United States`; `United States & Canada` → `United States`,
    `Canada`; `US and Canada time zones` → `US`, `Canada`; `Canada, UK` → `Canada`, `UK`;
    `Korea, Japan` → `Korea`, `Japan`; `Singapore, Australia` → `Singapore`, `Australia`;
    `Australia, Singapore, Malaysia, Hong Kong` → the four countries; `New York, US, Canada` →
    `New York`, `US`, `Canada`; `Canada, - India` → `Canada`, `India`); drop a bare region word or
    multi-region label (`Americas`, `Europe, Americas`, `Europe/ Americas`, `Americas, Europe`,
    `Americas, EU`) as naming no single place, matching D-741's region-code rule; drop `US/LATAM`'s
    region-code part (`US`); strip ` Locations` (`Canada Locations` → `Canada`); drop a leading `Any, `
    (`Any, United States` → `United States`); strip a leading company brand before a country name
    (`Mapbox Japan` → `Japan`) only when the remainder is a known country/region name;
  - keep every current fixture unchanged (notably `Remote from the US` → `["US"]`, `Remote` →
    `["Remote"]`, `Chicago or Remote or Seattle` → the two cities, `Germany (Berlin or Hybrid); Remote`
    → `["Germany (Berlin)"]`, `Canada (Ontario)` → `["Canada (Ontario)"]`, placeholders unchanged).
- **`server/jobPlaces.ts`**: if a normalized label still reaches the resolver as a multi-country or
  region-word string, never resolve it to a gazetteer town; keep `Canada - Toronto` resolving to Toronto
  and every existing resolver fixture unchanged.
- **`server/jobSources/greenhouse.test.ts`** (red first): cases for every live label above; assert no
  output label is a bare region word, a multi-country string or a country-prefixed city; the existing
  fixtures stay unchanged.
- **`server/jobPlaces.test.ts`** (red first, if the resolver changes): the multi-country/region labels
  resolve to no town; `Canada - Toronto` still resolves to Toronto; existing fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/jobSources/greenhouse.ts` and `server/jobPlaces.ts` with
the todo `JOBS-1930-location-apac-uganda` (D-741); whoever lands second merges current `main` and keeps
both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal, matching, ranking, filter or API-shape change.

## 10/10 precheck (D-437)

- **Any visitor** on `/jobs`, `/explore` and `/explore/:company` sees whole place names in the Location
  filter: `Toronto` instead of `Canada - Toronto`, `United States` instead of `Any, United States`, and
  no multi-country or region-word labels.
- **Truth:** every label is a place the posting names; no invented place, no dropped job.
- **Failure stays honest:** a label the parser cannot normalize stays as the board wrote it, never guessed.
- **No new cost or risk:** a pure parser/resolver change with tests; no new provider, dependency or data
  collection.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and `server/jobPlaces.test.ts`; affected job-source,
  place-resolver and job-explorer suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head.
- After deploy (and the affected boards' next sync for stored rows), live `GET
  https://skipwait.me/api/jobs/results` facets show no `Canada-Toronto`, `Americas`, `USA/Canada`,
  `Canada Locations`, `Canada, United States`, `US, Canada`, `US/Canada`, `US/LATAM`, `Europe, Americas`,
  `Americas, Europe`, `Americas, EU`, `United States & Canada`, `US and Canada time zones`,
  `Canada, UK`, `Korea, Japan`, `New York, US, Canada`, `Singapore, Australia`,
  `Australia, Singapore, Malaysia, Hong Kong`, `Mapbox Japan`, `Canada (EST)`, `Canada, - India`,
  `APAC - Australia`, `Japan - APAC`, `Singapore, - APAC` or `USA - Boston, MA` labels, and `/api/search`
  hits show no `Any, United States` or `Canada - Toronto` labels.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching, ranking, filter or API-shape change.

## Sources

- Live reads 2026-12-19 (API `f13d1ede8`): `GET https://skipwait.me/api/jobs/results` facets (2,131
  labels), `GET /api/jobs/results?location=Canada-Toronto` (44 jobs, stored `Canada - Toronto`),
  `GET /api/jobs/results?location=Americas` (59 jobs), `GET /api/search?q=dev` job hits.
- `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`), `server/jobPlaces.ts` (`option`,
  `resolve`), `server/jobSources/greenhouse.test.ts`, `server/jobPlaces.test.ts`.
- D-625, D-632, D-726, D-741, D-583, D-594, D-595, D-547, D-452 (8).

## Status

- JOBS-1930-location-country-region: todo — registered by CEO review (D-743), 2026-12-19.
- JOBS-1930-location-country-region: takeover — Claude Code · 7b00 — 2026-12-19 — branch `agent/queue/jobs-1930-location-country-region`; took over from DeepSeek V4.1 Flash 1214 · 5712 (claim commit only, no work); merged current `origin/main`; red-first tests next.
- JOBS-1930-location-country-region: done — Claude Code · 7b00 — 2026-12-19 — branch `agent/queue/jobs-1930-location-country-region`, [PR #3627](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3627) (D-743, issue #1930). `parseGreenhouseLocation` now stops a leading country or region word before a dash from becoming a label when a place follows (`Canada - Toronto` and `Canada-Toronto` → `Toronto`, `USA - Boston, MA` → `Boston, MA`, `APAC - Australia` → `Australia`, `US-CA-San Francisco` and `US-Tor` kept), strips a trailing `- <region code>` note (`Japan - APAC` → `Japan`, `Singapore, - APAC` → `Singapore`), splits multi-country labels on `/`, `&`, ` and ` and on a comma when several countries are named (`USA/Canada` → `US`, `Canada`; `United States & Canada` → `United States`, `Canada`; `US and Canada time zones` → `US`, `Canada`; `Canada, United States`; `Canada, UK`; `Korea, Japan`; `Singapore, Australia`; `Australia, Singapore, Malaysia, Hong Kong`; `New York, US, Canada`; `Canada, - India`; `US/LATAM` → `US`), drops region words (`Americas`, `Europe`, `EU`, `Europe, Americas`, `Europe/ Americas`, `Americas, Europe`, `Americas, EU`), a trailing ` Locations` word (`Canada Locations` → `Canada`), a leading `Any, ` (`Any, United States` and `Remote, Any, United States, AMER` → `United States`) and a leading brand before a country (`Mapbox Japan` → `Japan`). `server/jobPlaces.ts` needed no change: with the real gazetteer none of these labels resolves to a town, and `server/jobPlaces.test.ts` pins that while `Canada - Toronto` still resolves to Toronto. The one D-741 fixture `Remote, Any, United States, APAC` now reads `United States` (the live raw for the Fivetran hit is `Remote, Any, United States, AMER`), as `/api/search` hits must show no `Any, United States`. Proof: red-first `greenhouse.test.ts` failed 32 tests before the change and passes 218/218 after; `server/jobSources` + `jobPlaces` + facets + search + explorer 877/877; full local `pnpm vitest run` 25,167 passed/59 skipped with 9 failures that none touches the parser (5 pass in isolation, 1 passes on a rerun, 3 are the known macOS git-hook/tmpdir script tests); `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build` and `scope-check` (6 owned paths) green; merge-tree probe against open PR #3611 prints 0 conflicts. Live readback of `/api/jobs/results` facets and `/api/search` hits follows the deploy and the affected boards' next sync.
