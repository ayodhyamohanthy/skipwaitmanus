# JOBS-1930-location-leftovers: 28 raw office, metro and placeholder labels stay in the Location filter

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-leftovers` / Tier 2 |
| Lane / branch | `jobs-1930-location-leftovers` / `agent/queue/jobs-1930-location-leftovers` |
| Depends on | none (the earlier location rows `JOBS-1930-location-country-region` (D-743) and `JOBS-1930-location-multi-city` (D-747) are done; whoever lands second merges current main and keeps both changes) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) (closed; follow-up) |
| Checked | live API `7a3c6408f`, main `64ece4cee`, D-769 |

## Why

Issue #1930 expects "Every location label is a whole place name". Live `GET https://skipwait.me/api/jobs/results?offset=0`
(38,227 jobs, 2,127 location labels) still shows 28 raw labels covering 77 jobs:

| Live label | Jobs | Live label | Jobs |
|---|---:|---|---:|
| `Berlin-Trion Building` (Snowflake, Ashby) | 9 | `NYC-Privy` (Stripe) | 5 |
| `Ontario-Toronto` (Snowflake) | 7 | `Toro` (Stripe) | 5 |
| `East Coast` | 6 | `Munich-MSO` (Snowflake) | 4 |
| `NJ Metro` (Snowflake) | 6 | `Tel Aviv-MSO` (Snowflake) | 4 |
| `Bangalore-MSO` (Snowflake) | 5 | `VA Metro` | 3 |
| `Berlin-Das Center` (Snowflake) | 2 | `FL-Jacksonville` | 2 |
| `Fins Only-AU-Sydney` (Snowflake) | 2 | `FutureSite-DE-Berlin` (Snowflake) | 2 |
| `Mumbai-MSO` (Snowflake) | 2 | `Fins Only-DE-Munich-MSO` (Snowflake) | 1 |
| `IL & New York` (Stripe) | 1 | `National` (Stripe) | 1 |
| `New York Privy` (Stripe) | 1 | `PA Metro` | 1 |
| `Premium` (Stripe) | 1 | `REM` (Stripe) | 1 |
| `San Francsico` (Stripe, typo) | 1 | `US East Coast` | 1 |
| `WV Metro` | 1 | `Berlin, Sweden` (Stripe) | 1 |
| `UT-Cottonwood Heights` | 1 | `SF-San Francisco. TX-Frisco` | 1 |

Live evidence, 19 Dec 2026:

- `GET /api/jobs/results?offset=0` facets include every label and count in the table (77 jobs).
- `GET /api/companies/snowflake/jobs` (Ashby board `snowflake`, verified) shows the stored locations
  behind them: `IN-Bangalore-MSO` → `["Bangalore-MSO"]`, `DE-Berlin-Das Center` → `["Berlin-Das Center"]`,
  `PL-Warsaw-Lixa C` → `["PL-Warsaw-Lixa C"]`, `SE-Stockholm-MSO` → `["SE-Stockholm-MSO"]`,
  `CN-Beijing-MSO` → `["CN-Beijing-MSO"]`, `US-NY-New York` → `["US-NY-New York"]`,
  `US-VA-McLean` → `["US-VA-McLean"]`, and its facets show `Berlin-Trion Building` 9, `Ontario-Toronto` 7,
  `Bangalore-MSO` 5, `Munich-MSO` 4, `Tel Aviv-MSO` 4, `NJ Metro` 3, `Berlin-Das Center` 2,
  `Fins Only-AU-Sydney` 2, `FutureSite-DE-Berlin` 2, `Mumbai-MSO` 2, `Fins Only-DE-Munich-MSO` 1.
- `GET /api/companies/stripe/jobs` (Greenhouse board `stripe`, verified) facets show `NYC-Privy` 5,
  `Toro` 5, `East Coast` 1, `Premium` 1, `National` 1, `REM` 1, `Berlin, Sweden` 1, `IL & New York` 1,
  `New York Privy` 1, `San Francsico` 1.
- `parseGreenhouseLocation` on main `64ece4cee` keeps these live strings unchanged (reproduced):
  the Ashby dash shapes (`Berlin-Trion Building`, `Berlin-Das Center`, `Bangalore-MSO`, `Munich-MSO`,
  `Tel Aviv-MSO`, `Mumbai-MSO`, `PL-Warsaw-Lixa C`, `SE-Stockholm-MSO`, `CN-Beijing-MSO`,
  `Fins Only-AU-Sydney`, `FutureSite-DE-Berlin`, `Fins Only-DE-Munich-MSO`), the region-prefixed
  `Ontario-Toronto` and `US-NY-New York`, the hyphen-coded `FL-Jacksonville`,
  `UT-Cottonwood Heights` and `SF-San Francisco. TX-Frisco`, and the region, company and placeholder
  words `East Coast`, `US East Coast`, `NJ Metro`, `VA Metro`, `PA Metro`, `WV Metro`, `Toro`,
  `NYC-Privy`, `New York Privy`, `IL & New York`, `Premium`, `National`, `REM`, `Berlin, Sweden`
  and `San Francsico`.
- `server/jobPlaces.ts` `option()` returns `kind: "text"` for all 28 facet labels (reproduced), so each
  is offered as written in the Location filter. `server/jobSources/ashby.ts:64-91` parses every primary
  and secondary Ashby location through `parseGreenhouseLocation`.
- The earlier rows cover other families: `JOBS-1930-location-places` (D-625), `in-office` (D-632),
  `office-suffix` (D-726), `state-codes` (D-628), `apac-uganda` (D-741), `country-region` (D-743) and
  `multi-city` (D-747); none covers an Ashby office, building or site name after or before a city, a
  region-prefixed city, a metro or region word, a hyphen-coded state-city label, a placeholder word or
  the `San Francsico` typo.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`** (`parseGreenhouseLocation`):
  - strip a trailing Ashby office, building or site name after a dash when the part before names a city
    (`Berlin-Trion Building` → `Berlin`, `Berlin-Das Center` → `Berlin`, `Bangalore-MSO` → `Bangalore`,
    `Munich-MSO` → `Munich`, `Tel Aviv-MSO` → `Tel Aviv`, `Mumbai-MSO` → `Mumbai`,
    `PL-Warsaw-Lixa C` → `Warsaw`, `SE-Stockholm-MSO` → `Stockholm`, `CN-Beijing-MSO` → `Beijing`,
    `NZ-Auckland-MSO` → `Auckland`);
  - strip a leading office name before a country code and city (`FutureSite-DE-Berlin` → `Berlin`,
    `Fins Only-AU-Sydney` → `Sydney`, `Fins Only-DE-Munich-MSO` → `Munich`);
  - strip a leading region name before a dash when a city follows (`Ontario-Toronto` → `Toronto`,
    `US-NY-New York` → `New York`, `US-VA-McLean` → `McLean`);
  - normalize hyphen-coded state and city labels (`FL-Jacksonville` → `Jacksonville`,
    `UT-Cottonwood Heights` → `Cottonwood Heights`) and split `SF-San Francisco. TX-Frisco` into
    `San Francisco` and `Frisco`;
  - map the metro words `NJ Metro`, `VA Metro`, `PA Metro`, `WV Metro` to their US state,
    `East Coast` and `US East Coast` to `United States`, and `Berlin, Sweden` to `Berlin`;
  - fix the typo `San Francsico` → `San Francisco`;
  - drop the company and placeholder words `Toro`, `Premium`, `National`, `REM`, `NYC-Privy`,
    `New York Privy` and `IL & New York` (keep `New York` where the label names it);
  - keep every current fixture unchanged.
- **`server/jobPlaces.ts`**: resolve each newly normalized label to its whole place option (no `text`
  option for any label in the table above).
- **`server/jobSources/greenhouse.test.ts`** and **`server/jobPlaces.test.ts`** (red first): a case for
  every live label above; assert no output label is an office, building, metro, placeholder or typo
  label, and the existing fixtures stay unchanged.
- **This packet**: Status line and evidence.

## Acceptance

- Red-first tests pass; `pnpm check` passes; every existing location fixture unchanged.
- After deploy, `GET /api/jobs/results?offset=0` facets show none of the 28 labels in the table above
  and each affected job matches its whole place by the Location filter; the Snowflake and Stripe
  boards' next sync refreshes their stored rows.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching, ranking, filter or API-shape change.

## Status

- 19 Dec 2026: registered by CEO review D-769 (Claude Sonnet 4.5 · b607) under D-200; docs-only carrier.
- JOBS-1930-location-leftovers: done — d8c44b5ff — new-provider-18/deepseekv4.1-flash-1214 · 81f1 — 2026-12-20 — branch agent/queue/jobs-1930-location-leftovers. `parseGreenhouseLocation` normalizes the last 28 raw Location filter labels (D-769, issue #1930): Ashby office/building/site segments around a city (`Berlin-Trion Building` and `Berlin-Das Center` → `Berlin`, `Bangalore-MSO` → `Bengaluru`, `Munich-MSO` → `Munich`, `Tel Aviv-MSO` → `Tel Aviv`, `Mumbai-MSO` → `Mumbai`, `PL-Warsaw-Lixa C` → `Warsaw`, `SE-Stockholm-MSO` → `Stockholm`, `CN-Beijing-MSO` → `Beijing`, `NZ-Auckland-MSO` → `Auckland`, `FutureSite-DE-Berlin` → `Berlin`, `Fins Only-AU-Sydney` → `Sydney`, `Fins Only-DE-Munich-MSO` → `Munich`), region-prefixed cities (`Ontario-Toronto` → `Toronto`, `US-NY-New York` → `New York`, `US-VA-McLean` → `McLean`), hyphen-coded state/city (`FL-Jacksonville` → `Jacksonville`, `UT-Cottonwood Heights` → `Cottonwood Heights`, `SF-San Francisco. TX-Frisco` → `San Francisco`, `Frisco`), metro/region words (`NJ Metro` → `New Jersey`, `VA Metro` → `Virginia`, `PA Metro` → `Pennsylvania`, `WV Metro` → `West Virginia`, `East Coast` and `US East Coast` → `United States`, `Berlin, Sweden` → `Berlin`), the typo `San Francsico` → `San Francisco`, and drops `Toro`, `Premium`, `National`, `REM` while `NYC-Privy`, `New York Privy` and `IL & New York` keep `New York`; `US-CA-San Francisco` and every existing fixture stay unchanged. `server/jobPlaces.ts` needed no change: with the real gazetteer every normalized label resolves to a whole place option (never text), pinned in `server/jobPlaces.test.ts`. Proof: red-first `greenhouse.test.ts` + `jobPlaces.test.ts` failed 27 tests before the change and pass 337/337 after; related suites 1054/1054; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; full local `pnpm vitest run` 25,573 passed/59 skipped with 6 failures none touches the parser (3 pass in isolation, 3 are the known macOS git-hook/tmpdir script tests). Live readback of `/api/jobs/results` facets and the Snowflake/Stripe boards' next sync follow the deploy.
- JOBS-1930-location-leftovers follow-up: done — 73cc8fdc0 — new-provider-18/deepseekv4.1-flash-1214 · 81f1 — 2026-12-20 — branch agent/queue/jobs-1930-location-leftovers (PR #3726). Live check after PR #3714 (API `367d3d4c1`, 20:00Z sync): Snowflake board re-synced at 20:00:25Z with none of its 14 raw labels left and stored locations `Berlin`, `Toronto`, `New York`, `McLean`, `Warsaw`, `Stockholm`, `Beijing`, `Auckland`, `Sydney`, `Munich`, `Tel Aviv`, `Bengaluru`, `Chicago`; Stripe board re-synced at 20:00:25Z with `NYC-Privy` → `New York` and `San Francsico` → `San Francisco`, but the comma-part/dash-prefix labels (`US - National`, `US - Premium`, `US-REM, CHI, ATL`, `US - East Coast, New York, US - Remote`, `Chicago, Atlanta, US-Remote, Toro`, `Dublin, London, Paris, Berlin, Sweden (Remote)`, `San Francisco, CA; Chicago, IL & New York, NY`, `New York Privy HQ`) stayed raw. `exactLocationLabel()` now applies `LOCATION_EXACT_LABELS` to the whole segment, after the dash-prefix strip, to each comma part and to each grouped part; the one existing fixture `New York Privy HQ` now reads `New York` (the live raw behind the `New York Privy` facet). Red-first raw-shape cases fail before and pass after; `greenhouse.test.ts` + `jobPlaces.test.ts` + `locationAliases.test.ts` 399/399; related suites 1082/1082; `pnpm check` clean; full gate and live readback after the next sync follow.
- JOBS-1930-location-leftovers second follow-up: done — d63ff324e + 57b6111b3 — new-provider-18/deepseekv4.1-flash-1214 · 81f1 — 2026-12-20 — branch agent/queue/jobs-1930-location-leftovers (PR #3764 owns + code PR). Live check after PR #3726 (API `d9f819dee`, 22:00:24Z sync): 23 of the 28 labels gone; `Premium` 1 and `National` 1 stayed because `reparseStoredLocations` (D-595) keeps stored places when the parser yields none, and `FL-Jacksonville` 2, `UT-Cottonwood Heights` 1 (SoFi) and `US East Coast` 1 (Okta) stayed because dash-coded comma parts and the collapsed-space `US   East Coast` were not normalized. `isWorkModeOnlyLocation()` keeps the office-derived places only for a work-mode-only label and clears the stale places when the parser drops a company/placeholder label; `exactLocationLabel()` collapses whitespace and `normalizeAshbyDashLabel()` runs on comma parts and grouped parts. Red-first tests in `catalogSyncStore.test.ts` and `greenhouse.test.ts`; focused 488/488; `pnpm check` clean; full gate and live readback after the next sync follow.
