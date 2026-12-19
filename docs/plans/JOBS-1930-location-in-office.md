# JOBS-1930-location-in-office: work-mode labels in the Location filter (issue #1930)

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-in-office` / Tier 2 |
| Lane / branch | `jobs-1930-location-in-office` / `agent/queue/jobs-1930-location-in-office` |
| Depends on | `JOBS-1930-location-places` (same parser files; land after it) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) |
| Checked | main `51bcc2a80`, D-630 |

## Why

Issue #1930 (open) expects "Every location label is a whole place name". `JOBS-1930-location-places`
(D-625, in progress) normalizes country-code prefixes, `>` hierarchies, parenthesised qualifiers and a
trailing `HQ`/`Headquarters`/`Office` word. Live `GET https://skipwait.me/api/jobs/results` (36,702 jobs)
still shows work-mode words as Location places:

| Live label | Jobs | Example |
|---|---:|---|
| `In-Office` | 82 | Cloudflare jobs |
| `San Francisco - In Office` | 82 | Hedge jobs |
| `Onsite` | 11 | — |

`parseGreenhouseLocation` on main `51b2c2a80` keeps each unchanged (reproduced with the live strings):
`In-Office` does not match the trailing-word rule (no space before `Office`), `San Francisco - In Office`
loses only ` Office` and keeps `San Francisco - In`, and `Onsite` is not a place at all. The Location
filter is how seekers narrow 36,702 jobs, and the same parsed labels appear on job rows and in the public
MCP `search_referrals` answer.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`** (`parseGreenhouseLocation`):
  - strip a trailing `- In Office` / `- In-Office` / `In Office` / `In-Office` phrase from a place
    (`San Francisco - In Office` → `San Francisco`), keeping `workMode: "onsite"`;
  - drop a label that is only a work-mode word (`In-Office`, `Onsite`) so it never becomes a Location
    facet, while keeping `workMode: "onsite"`;
  - keep every current fixture's output unchanged (notably `Remote from the US` → `["US"]`, `Remote` →
    `["Remote"]`, `Chicago or Remote or Seattle` → the two cities, `Germany (Berlin or Hybrid); Remote` →
    `["Germany (Berlin)"]`, placeholders unchanged). No change to other sources, matching, filters, API
    shapes, facet computation or stored rows.
- **`server/jobSources/greenhouse.test.ts`**: red-first cases using the live strings above; assert no
  output label is `In-Office`, `Onsite` or ends with `In Office`, and the existing fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/jobSources/greenhouse.ts` and its test with the in-progress
`JOBS-1930-location-places` row (D-625); land after it. No schema, migration, switch, environment key,
dependency, price, money, login, identity, privacy, legal, matching, ranking, filter or API-shape change.

## 10/10 precheck (D-437)

- **Any visitor** on `/jobs` and `/explore/:company` sees whole place names in the Location filter, so a
  seeker narrowing by city or country finds the jobs instead of work-mode words.
- **Truth:** every label is a place the posting names; no invented place, no dropped job.
- **Failure stays honest:** a label the parser cannot normalize stays as the board wrote it, never guessed.
- **No new cost or risk:** a pure parser change with tests; no new provider, dependency or data collection.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and the affected job-source/catalog suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy and the affected boards' next sync, live `GET https://skipwait.me/api/jobs/results` facets
  show no `In-Office`, `Onsite` or `- In Office` labels; issue #1930 closes only on that matching live
  readback (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching, ranking, filter or API-shape change.

## Sources

- Issue [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930); live read 2026-12-19:
  `GET https://skipwait.me/api/jobs/results` (36,702 jobs; `In-Office` 82, `San Francisco - In Office` 82,
  `Onsite` 11).
- `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`), `server/jobSources/greenhouse.test.ts`,
  `server/jobSources/ashby.ts`, `server/jobSources/lever.ts`.
- D-625, D-583, D-594, D-595, D-547, D-452 (8).

## Status

- JOBS-1930-location-in-office: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch agent/queue/jobs-1930-location-in-office.
- Evidence: red-first `server/jobSources/greenhouse.test.ts` failed on the new work-mode pins (`In-Office` stayed a location); `parseGreenhouseLocation` now strips a trailing `- In Office` / `- In-Office` / `In Office` / `In-Office` phrase (`San Francisco - In Office` → `San Francisco`) and drops a label that is only a work-mode word (`In-Office`, `Onsite`, `In Office`, `On-Site`) while keeping `workMode: "onsite"`; every existing fixture is unchanged. Focused `server/jobSources/greenhouse.test.ts` 75/75 and all `server/jobSources/` suites 511/511 pass. Build-ahead draft: waits for `JOBS-1930-location-places` (shared parser files); live facet readback follows the deploy.
