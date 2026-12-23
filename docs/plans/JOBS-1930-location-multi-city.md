# JOBS-1930-location-multi-city: multi-city lists and country abbreviations stay as raw Location labels

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-multi-city` / Tier 2 |
| Lane / branch | `jobs-1930-location-multi-city` / `agent/queue/jobs-1930-location-multi-city` |
| Depends on | `JOBS-1930-location-country-region` (D-743) and `JOBS-1930-location-apac-uganda` (D-741) — same parser files; land after them |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) (closed; follow-up) |
| Checked | main `c006ad7b2`, D-747 |

## Why

Issue #1930 expects "Every location label is a whole place name". `JOBS-1930-location-places` (D-625),
`JOBS-1930-location-in-office` (D-632), `JOBS-1930-location-office-suffix` (D-726), the in-progress
`JOBS-1930-location-apac-uganda` (D-741) and `JOBS-1930-location-country-region` (D-743) normalize
several families. Live `GET https://skipwait.me/api/jobs/results` (36,905 jobs, 2,093 location labels)
still shows multi-city lists and country abbreviations as raw labels:

| Live label | Jobs | Live label | Jobs |
|---|---:|---|---:|
| `Cardiff, London` (Monzo) | 32 | `Dublin, London` | 4 |
| `U.S.` (Lattice, Flexport) | 51 | `Dublin/London` | 4 |
| `San Francisco, New York City` (Vercel) | 16 | `London, Berlin` (Vercel) | 4 |
| `EU` | 11 | `NYC, Oakland` (Recidiviz) | 4 |
| `Denver (CO), New York` (Candid Health) | 8 | `SF, NY` (OpenRouter, Stripe) | 4 |
| `MX- Mexico City` | 7 | `SEA, NY` (Stripe) | 2 |
| `Berlin, Munich` | 1 | `Madrid, Barcelona` | 2 |
| `Berlin and Munich` | 1 | `Washington DC metro area` / `Washington DC-metro area` | 2 / 2 |
| `London, Dublin` | 1 | `Sydney, Melbourne` | 1 |
| `U.S.A` | 1 | `U.S. Anywhere` | 1 |
| `Multiple` | 8 | `available` (Recidiviz) | 1 |

`parseGreenhouseLocation` on main `c006ad7b2` keeps these unchanged (reproduced with the live strings):
`SF, NY` and `SEA, NY` are grouped as a city plus a USPS state suffix (`NY`), `Dublin, London`,
`Berlin, Munich`, `Madrid, Barcelona`, `London, Dublin`, `Sydney, Melbourne`, `London, Berlin`,
`NYC, Oakland`, `Cardiff, London` and `Denver (CO), New York` stay as one label because the second city
is not in the small `LOCATION_CITIES` table, `Berlin and Munich` and `Dublin/London` are not split,
`U.S.`/`U.S.A`/`U.S. Anywhere` are not mapped to `United States`, `EU` stays as a region code,
`MX- Mexico City` keeps the country-code prefix, `Washington DC metro area` keeps the metro suffix,
and `Multiple`/`available` are kept as labels. `San Francisco, New York City` already splits to
`["San Francisco","New York"]` and stays unchanged.

Live evidence, 19 Dec 2026:

- `GET /api/jobs/results?location=Cardiff%2C%20London` answers 32 Monzo jobs with stored
  `locations: ["Cardiff, London"]`; `?location=San%20Francisco%2C%20New%20York%20City` answers 16
  Vercel jobs; `?location=London%2C%20Berlin` answers 4 Vercel jobs; `?location=NYC%2C%20Oakland`
  answers 4 Recidiviz jobs; `?location=Denver%20(CO)%2C%20New%20York` answers 8 Candid Health jobs;
  `?location=U.S.` answers 51 jobs (Lattice, Lyft, Flexport).
- `GET /api/companies/stripe/jobs` facets show `SF, NY` 4, `SEA, NY` 2, `Berlin, Munich` 1,
  `Berlin and Munich` 1, `Madrid, Barcelona` 1, `London, Dublin` 1, `Sydney, Melbourne` 1,
  `Dublin, London` 1, `MX- Mexico City` 1, `Washington DC metro area` 1, `Washington DC-metro area` 1.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`** (`parseGreenhouseLocation`):
  - do not group a second comma part as a region suffix when it is a known city alias different from
    the first city (`SF, NY` → `San Francisco`, `New York`; `SEA, NY` → `Seattle`, `New York`);
  - split a comma-separated list into separate places when the second part is not a region/country
    suffix of the first (`Dublin, London` → `Dublin`, `London`; `Berlin, Munich` → `Berlin`, `Munich`;
    `Madrid, Barcelona` → `Madrid`, `Barcelona`; `London, Dublin` → `London`, `Dublin`;
    `Sydney, Melbourne` → `Sydney`, `Melbourne`; `London, Berlin` → `London`, `Berlin`;
    `NYC, Oakland` → `New York`, `Oakland`; `Cardiff, London` → `Cardiff`, `London`;
    `Denver (CO), New York` → `Denver`, `New York`);
  - split a `/` or ` and ` list of places (`Dublin/London` → `Dublin`, `London`; `Berlin and Munich` →
    `Berlin`, `Munich`);
  - map the country abbreviations `U.S.`, `U.S.A` and `U.S. Anywhere` to `United States`; drop a bare
    `EU` region code (D-741's rule);
  - strip a leading two-letter country code with a hyphen and space (`MX- Mexico City` →
    `Mexico City`);
  - normalize `Washington DC metro area` / `Washington DC-metro area` to `Washington, DC`;
  - drop `Multiple` and `available` as labels that name no place;
  - keep every current fixture unchanged (notably `Remote from the US` → `["US"]`, `Remote` →
    `["Remote"]`, `Chicago or Remote or Seattle` → the two cities, `Germany (Berlin or Hybrid); Remote`
    → `["Germany (Berlin)"]`, `San Francisco, New York City` → `["San Francisco","New York"]`,
    `Canada (Ontario)` → `["Canada (Ontario)"]`, placeholders unchanged).
- **`server/jobSources/greenhouse.test.ts`** (red first): cases for every live label above; assert no
  output label is a multi-city list, a country abbreviation or `Multiple`/`available`, and the existing
  fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/jobSources/greenhouse.ts` and its test with the
in-progress `JOBS-1930-location-country-region` (D-743) and `JOBS-1930-location-apac-uganda` (D-741)
rows; land after them. No schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal, matching, ranking, filter or API-shape change.

## 10/10 precheck (D-437)

- **Any visitor** on `/jobs`, `/explore` and `/explore/:company` sees whole place names in the Location
  filter; a seeker filtering by a city finds the jobs that list it in a multi-city label.
- **Truth:** every label is a place the posting names; no invented place, no dropped job.
- **Failure stays honest:** a label the parser cannot normalize stays as the board wrote it, never guessed.
- **No new cost or risk:** a pure parser change with tests; no new provider, dependency or data collection.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and the affected job-source/catalog suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy and the affected boards' next sync, live `GET https://skipwait.me/api/jobs/results` facets
  show no multi-city labels, no `U.S.`/`U.S.A`/`U.S. Anywhere`/`EU`/`Multiple`/`available` labels and no
  `MX- Mexico City` or `Washington DC metro area` labels.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching, ranking, filter or API-shape change.

## Sources

- Live read 2026-12-19: `GET https://skipwait.me/api/jobs/results` (36,905 jobs, 2,093 labels; counts in
  the table above); `GET /api/jobs/results?location=...` for `Cardiff, London` (32), `San Francisco, New
  York City` (16), `London, Berlin` (4), `NYC, Oakland` (4), `Denver (CO), New York` (8), `U.S.` (51);
  `GET /api/companies/stripe/jobs` facets.
- `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`, `LOCATION_CITIES`,
  `canonicalOfficeLocation`, `normalizeLocationSegment`), `server/jobSources/greenhouse.test.ts`.
- D-625, D-632, D-726, D-741, D-743, D-583, D-594, D-595, D-547, D-452 (8).

## Status

- JOBS-1930-location-multi-city: registered — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-19 — row registered by D-747 (CEO review); live facets show multi-city labels (Cardiff, London 32; San Francisco, New York City 16; Denver (CO), New York 8; Dublin, London 4; Dublin/London 4; London, Berlin 4; NYC, Oakland 4; SF, NY 4; SEA, NY 2; Madrid, Barcelona 2; Berlin, Munich 1; Berlin and Munich 1; London, Dublin 1; Sydney, Melbourne 1), U.S. 51, EU 11, MX- Mexico City 7, Washington DC metro area 2/2, Multiple 8, available 1; parser normalization, tests and live readback pending.
- JOBS-1930-location-multi-city: built ahead of dependencies (D-315) — DeepSeek V4.1 Flash 1214 · 7830 — 2026-12-19 — branch `agent/queue/jobs-1930-location-multi-city`, draft PR #3611 — `parseGreenhouseLocation` now splits comma/`/`/` and ` city lists when the second part is not a region/country suffix (`Cardiff, London` → `Cardiff`, `London`; `Dublin, London`; `Dublin/London`; `Berlin and Munich`; `Madrid, Barcelona`; `Sydney, Melbourne`; `London, Berlin`; `NYC, Oakland` → `New York`, `Oakland`; `SF, NY` → `San Francisco`, `New York`; `SEA, NY` → `Seattle`, `New York`; `Denver (CO), New York` → `Denver`, `New York`), maps `U.S.`/`U.S.A`/`U.S. Anywhere` to `United States`, drops bare `EU`, `Multiple` and `available`, strips a leading two-letter code before `- ` (`MX- Mexico City` → `Mexico City`), normalizes `Washington DC metro area`/`Washington DC-metro area` to `Washington, DC`, and keeps every existing fixture unchanged (including `Chicago, NY`, `Chicago, Queensland`, `Cambridge, Cambridgeshire`, `Cardiff, London (UK)`, `Trinidad and Tobago`, `London, UK`, `Portland, OR`, `Dublin, Ireland`, `Luxembourg, Luxembourg`, `Los Angeles, California, United States`). Red-first `server/jobSources/greenhouse.test.ts` (211 tests) and 15 affected job-source/catalog/place suites (603 tests) pass; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Draft only: never landed or marked done until `JOBS-1930-location-country-region` (D-743) and `JOBS-1930-location-apac-uganda` (D-741) land; live `/api/jobs/results` facet readback follows deploy and the affected boards' next sync.
- JOBS-1930-location-multi-city: done — Claude Code · 7b00 — 2026-12-19 — branch `agent/queue/jobs-1930-location-multi-city`, [PR #3611](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3611) (D-747, D-743, issue #1930) — merged origin/main `2fe073f9d` cleanly and kept both D-747's multi-city changes and D-743's country-prefix/region-word changes in `parseGreenhouseLocation`. One D-743 fixture moved with the merge: `USA/Canada` now reads `USA`, `Canada`, because D-747 splits `/` at the list level before D-743's list normalization and keeps US/USA as written (D-747); every other fixture of both rows is unchanged. Proof: `server/jobSources`, `server/jobPlaces.test.ts`, `server/jobPlaceFacets.test.ts`, `server/search.test.ts`, `server/jobExplorerStore.test.ts` and `server/companySeoService.test.ts` 940/940 pass; full local `pnpm vitest run` 25,351 passed, 59 skipped, 9 failed (6 timing flakes in passkeyLogin, groupPlanDelegationRoutes, reachRoutes (x3), requestShareRoutes and seekerAgentAutoSend, all 201/201 in isolation, plus the 3 known macOS script env tests branchHygiene, syncClone, syncTidy); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green. Live readback of `/api/jobs/results` facets and `/api/search` hits follows the deploy and the affected boards' next sync.
