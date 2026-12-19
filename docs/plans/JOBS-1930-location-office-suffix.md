# JOBS-1930-location-office-suffix: trailing Office/HQ words in the Location filter

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-office-suffix` / Tier 2 |
| Lane / branch | `jobs-1930-location-office-suffix` / `agent/queue/jobs-1930-location-office-suffix` |
| Depends on | none (shares the parser files with the completed location rows) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) (closed; follow-up) |
| Checked | main `ac99955ca`, D-726 |

## Why

Issue #1930 expects "Every location label is a whole place name". `JOBS-1930-location-places`
(D-625) and `JOBS-1930-location-in-office` (D-632) normalized country-code prefixes, `>` hierarchies,
parenthesised qualifiers, trailing `- In Office` phrases and work-mode-only labels in
`parseGreenhouseLocation`. Live `GET https://skipwait.me/api/jobs/results` (36,905 jobs, 2,093 location
labels) still shows **38 labels covering 653 jobs** with a trailing office/HQ word:

| Live label | Jobs | Live label | Jobs |
|---|---:|---|---:|
| `Stockholm HQ` | 88 | `SF Headquarters` | 13 |
| `San Francisco Office` | 81 | `San Leandro HQ` | 12 |
| `New York Office` | 75 | `Los Angeles Office` | 10 |
| `San Francisco HQ` | 75 | `Seattle Office` | 10 |
| `New York City Office` | 71 | `Toronto office` / `Toronto Office` | 6 / 6 |
| `NYC Office` | 40 | `Amsterdam office` | 5 |
| `Berlin Office` | 31 | `São Paulo Office` | 5 |
| `London - Office` | 21 | `India Office` | 4 |
| `London Office` | 21 | `New York HQ` | 4 |
| `Chariot HQ` | 16 | `NYC HQ` | 3 |
| `Weave HQ` | 16 | `Boulder Office` | 3 |

The rest are 1–3-job labels (`Raleigh Office`, `South San Francisco HQ`, `DC Office`, `Singapore Office`,
`Warsaw Office`, `Happl HQ`, `Iasi Office`, `Los Angeles HQ`, `Nashville Office`, `New York Privy HQ`,
`Salt Lake City Office`, `Singapore - Singapore Office`, `Cosmic HQ`, `Credal HQ`, `Santa Monica HQ`).
`Multiple Locations` (7 jobs) also names no place.

`parseGreenhouseLocation` on main `ac99955ca` keeps each unchanged (reproduced with the live strings):
`canonicalOfficeLocation` strips only a `-hq` suffix and resolves exact city aliases, and
`normalizeLocationSegment` strips parenthesised qualifiers and `- In Office` phrases, but neither strips
a trailing ` Office` / ` HQ` / ` Headquarters` word. The Location filter is how seekers narrow 36,905
jobs, and the same parsed labels appear on job rows and in the public MCP `search_referrals` answer.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`** (`parseGreenhouseLocation`):
  - strip a trailing ` Office` / ` HQ` / ` Headquarters` word (case-insensitive, with an optional
    preceding `-`/`–`/`—` separator) from a place when a place name precedes it (`Stockholm HQ` →
    `Stockholm`, `San Francisco Office` → `San Francisco`, `New York City Office` → `New York City`,
    `London - Office` → `London`, `SF Headquarters` → `SF`), letting `canonicalOfficeLocation` resolve
    known aliases;
  - drop a label that is only a work-mode/office word or `Multiple Locations` (names no place);
  - keep every current fixture's output unchanged (notably `Remote from the US` → `["US"]`, `Remote` →
    `["Remote"]`, `Chicago or Remote or Seattle` → the two cities, `Germany (Berlin or Hybrid); Remote` →
    `["Germany (Berlin)"]`, placeholders unchanged). No change to other sources, matching, filters, API
    shapes, facet computation or stored rows.
- **`server/jobSources/greenhouse.test.ts`**: red-first cases using the live strings above; assert no
  output label ends with `Office`, `HQ` or `Headquarters` (case-insensitive) and `Multiple Locations` is
  dropped, and the existing fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/jobSources/greenhouse.ts` and its test with the completed
`JOBS-1930-location-places` and `JOBS-1930-location-in-office` rows; no open location PR. No schema,
migration, switch, environment key, dependency, price, money, login, identity, privacy, legal, matching,
ranking, filter or API-shape change.

## 10/10 precheck (D-437)

- **Any visitor** on `/jobs` and `/explore/:company` sees whole place names in the Location filter, so a
  seeker narrowing by city or country finds the jobs instead of office/HQ suffixes.
- **Truth:** every label is a place the posting names; no invented place, no dropped job.
- **Failure stays honest:** a label the parser cannot normalize stays as the board wrote it, never guessed.
- **No new cost or risk:** a pure parser change with tests; no new provider, dependency or data collection.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and the affected job-source/catalog suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy and the affected boards' next sync, live `GET https://skipwait.me/api/jobs/results` facets
  show no `Office`, `HQ` or `Headquarters` suffix labels and no `Multiple Locations`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching, ranking, filter or API-shape change.

## Sources

- Live read 2026-12-19: `GET https://skipwait.me/api/jobs/results` (36,905 jobs, 2,093 location labels;
  38 office/HQ labels covering 653 jobs; `Multiple Locations` 7).
- `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`, `canonicalOfficeLocation`,
  `normalizeLocationSegment`), `server/jobSources/greenhouse.test.ts`, `server/jobSources/ashby.ts`,
  `server/jobSources/lever.ts`.
- D-625, D-632, D-583, D-594, D-595, D-547, D-452 (8).

## Status

- JOBS-1930-location-office-suffix: registered — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-19 — row registered by D-726 (CEO review); live facets show 38 office/HQ labels covering 653 jobs and `Multiple Locations` 7; parser normalization, tests and live readback pending.
- JOBS-1930-location-office-suffix: in progress — DeepSeek V4.1 Flash 1214 · 088e — 2026-12-19 — branch agent/queue/jobs-1930-location-office-suffix — claimed from the picker; red-first tests next.
- JOBS-1930-location-office-suffix: done — DeepSeek V4.1 Flash 1214 · 088e — 2026-12-19 — branch agent/queue/jobs-1930-location-office-suffix (D-726). `parseGreenhouseLocation` strips a trailing ` Office` / ` HQ` / ` Headquarters` word (case-insensitive, optional preceding `-`/`–`/`—`, including ` Office Optional`) from a place when a place name precedes it, collapses a repeated `X - X` label left behind (`Singapore - Singapore Office` → `Singapore`), and drops a label that is only an office word (`HQ`, `Office`, `Headquarters`, `Office Location`) or `Multiple Locations`; `canonicalOfficeLocation` still resolves known aliases (`SF Headquarters` → `San Francisco`, `NYC Office` → `New York`, `DC Office` → `Washington, DC`). No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal, matching, ranking, filter or API-shape change. Proof: red-first `server/jobSources/greenhouse.test.ts` failed 45 tests before the parser change and passes 170/170 after; job-source/location/catalog suites 674/674; a script over all 2,093 live `GET /api/jobs/results` location labels shows 0 labels ending in `Office`/`HQ`/`Headquarters` and no `Multiple Locations`, with all 42 office/HQ labels normalized (e.g. `Stockholm HQ` → `Stockholm`, `San Francisco Office` → `San Francisco`, `New York City Office` → `New York`, `London - Office` → `London`, `SF Headquarters` → `San Francisco`, `HQ` → [], `Multiple Locations` → [], `NYC Office Optional` → `New York`, `Singapore - Singapore Office` → `Singapore`); `pnpm check` 0, token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0; scope-check 4 owned paths. Unverified until deploy and the affected boards' next sync: live facets show no office/HQ suffix labels and no `Multiple Locations`.
