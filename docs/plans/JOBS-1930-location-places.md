# JOBS-1930-location-places: normalize the remaining non-place Location filter labels (issue #1930)

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-places` / Tier 2 |
| Lane / branch | `jobs-1930-location-places` / `agent/queue/jobs-1930-location-places` |
| Depends on | none (uses the existing Greenhouse location parser) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) |
| Checked | main `4762254d5`, D-624 |

## Why

Issue #1930 (open) expects "Every location label is a whole place name". `JOBS-1930-location-labels`
(D-583) fixed the `in`/`from` qualifier, `JOBS-1930-location-fragments` (D-594) fixed `|` lists,
`Remote-Friendly` and bracket splitting, and `JOBS-1930-location-reparse` (D-595) re-parsed stored rows on a
304. The shared parser (`parseGreenhouseLocation`, reused by Ashby and Lever) still keeps a class of
non-place labels as-is.

Measured on 2026-12-19 against `https://skipwait.me/api/jobs/results` (36,702 jobs, 2,193 location labels):
**96 labels covering 1,790 jobs** are not whole place names, including:

| Live label | Jobs |
|---|---:|
| `Ontario, Canada (DNU)` | 666 |
| `US > Arizona > Phoenix` | 164 |
| `UK: London` | 120 |
| `San Francisco (HQ)` | 82 |
| `(North America)` | 57 |
| `South Korea > Hwaseong` | 43 |
| `Cardiff, London (UK)` | 32 |
| `US > Oregon > Hillsboro` | 28 |
| `US: Select locations` | 28 |
| `CAN: Vancouver (333 Seymour St)` | 25 |
| `Taiwan > Hsinchu` | 25 |
| `US > Texas >…` | 25 |
| `New York (NY)` | 23 |
| `Japan > Tokyo (Tama-shi)` | 22 |
| `AU: Melbourne: (260 Burwood Rd)` | 21 |
| `Bangalore (EcoWorld)` | 17 |
| `Netherlands > Almere` | 16 |

`parseGreenhouseLocation` on main `4762254d5` returns each of these unchanged (reproduced with the live
strings). The patterns are: a leading country-code prefix (`AU:`, `CAN:`, `UK:`, `US:`, `NZ:`), a trailing
parenthesised office/address/region qualifier (`(HQ)`, `(DNU)`, `(260 Burwood Rd)`, `(West Coast/PT)`,
`(US)`, `(NY)`, `(EcoWorld)`, `(Tama-shi)`), a `>` hierarchy (`US > Arizona > Phoenix`), and labels that
name no place at all (`US: Select locations`, `US: All locations`). The Location filter is how seekers
narrow 36,702 jobs, and the same parsed labels appear on job rows and in the public MCP `search_referrals`
answer.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`** (`parseGreenhouseLocation`):
  - strip a leading country-code prefix (`AU:`, `CAN:`, `UK:`, `US:`, `NZ:` and the same two/three-letter
    form) when a place follows (`UK: London` → `London`, `CAN: Vancouver (333 Seymour St)` → `Vancouver`,
    `AU: Melbourne: (260 Burwood Rd)` → `Melbourne`);
  - strip a trailing parenthesised office/address/region qualifier after a place (`San Francisco (HQ)` →
    `San Francisco`, `Ontario, Canada (DNU)` → `Ontario, Canada`, `New York (NY)` → `New York`,
    `Bangalore (EcoWorld)` → `Bangalore`, `Japan > Tokyo (Tama-shi)` → `Tokyo`), while keeping a
    parenthesised place qualifier that is the place itself (`Germany (Berlin)` stays as today);
  - treat a `>` hierarchy as its place (`US > Arizona > Phoenix` → `Phoenix`, `South Korea > Hwaseong` →
    `Hwaseong`, `Netherlands > Almere` → `Almere`, `US > Texas >…` → `Texas` or drop the ellipsis part);
  - drop labels that name no place (`US: Select locations`, `US: All locations`) and a bare region-only
    label (`(North America)` → `North America` or drop; keep the choice explicit in the test);
  - keep every current fixture's output unchanged (notably `Remote from the US` → `["US"]`, `Remote` →
    `["Remote"]`, `Chicago or Remote or Seattle` → the two cities, `Germany (Berlin or Hybrid); Remote` →
    `["Germany (Berlin)"]`, placeholders unchanged). No change to other sources, matching, filters, API
    shapes, facet computation or stored rows.
- **`server/jobSources/greenhouse.test.ts`**: red-first cases using the live strings above; assert no
  output label starts with a country-code prefix, no label ends with an office/address qualifier, no label
  contains `>` or `Select locations`/`All locations`, and the existing fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price, money,
login, identity, privacy, legal, matching, ranking, filter or API-shape change.

## 10/10 precheck (D-437)

- **Any visitor** on `/jobs` and `/explore/:company` sees whole place names in the Location filter, so a
  seeker narrowing by city or country finds the jobs instead of office addresses or internal tags.
- **Truth:** every label is a place the posting names; no invented place, no dropped job.
- **Failure stays honest:** a label the parser cannot normalize stays as the board wrote it, never guessed.
- **No new cost or risk:** a pure parser change with tests; no new provider, dependency or data collection.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts` and the affected job-source/catalog suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head.
- After deploy and the affected boards' next sync, live `GET https://skipwait.me/api/jobs/results` facets
  show no country-code-prefixed, office-address or `Select locations` labels; issue #1930 closes only on
  that matching live readback (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching, ranking, filter or API-shape change.

## Sources

- Issue [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930); live read 2026-12-19:
  `GET https://skipwait.me/api/jobs/results` (36,702 jobs, 2,193 location labels, 96 non-place labels
  covering 1,790 jobs).
- `server/jobSources/greenhouse.ts` (`parseGreenhouseLocation`), `server/jobSources/greenhouse.test.ts`,
  `server/jobSources/ashby.ts`, `server/jobSources/lever.ts`.
- D-583, D-594, D-595, D-547, D-452 (8).

## Status

- JOBS-1930-location-places: done — 336a274be — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 77e7 — 2026-12-19 — branch agent/queue/jobs-1930-location-places (D-625, issue #1930). `parseGreenhouseLocation` now normalizes the remaining non-place labels: strips a leading two/three-letter country-code prefix when a place follows (`UK: London` → `London`), drops an office name after a second colon (`AU: Melbourne: (260 Burwood Rd)` → `Melbourne`), takes the last concrete segment of a `>` hierarchy (`US > Arizona > Phoenix` → `Phoenix`; `US > Texas >…` → `Texas`), strips trailing parenthesised office/address/region qualifiers while keeping a single place-name qualifier after a bare country/region (`Germany (Berlin)` and `Canada (Ontario)` keep their bracket), and drops labels that name no place (`US: Select locations`, `US: All locations`, `Canada: Select locations`, `Australia: Select locations`); an unparenthesised office/HQ word stays as the board wrote it (follow-up `34815a4d2` removed an extra trailing-word strip that would have turned `San Francisco - In Office` into a fragment; a regression test pins `San Francisco - In Office`, `San Francisco HQ`, `Stockholm HQ`, `London - Office`, `New York Privy HQ`, `Singapore - Singapore Office` unchanged); alias mapping still turns `Bangalore (EcoWorld)` into `Bengaluru`. The two prior `UK:`-prefixed fixture expectations (`UK: Manchester (Landmark, St Peter's Square, 1 Oxford St)`, `UK: London Remote Worker`) now assert `Manchester`/`London` per D-625's explicit rule; every other existing fixture is unchanged. Proof: the 50 new/updated assertions in `server/jobSources/greenhouse.test.ts` failed first on the live strings and pass after (125/125, including the follow-up regression test); affected job-source suites `ashby`, `lever`, `sync`, `locationAliases` 144/144 pass; all 2,193 live labels from the 2026-12-19 00:45Z `/api/jobs/results` facets snapshot checked through the parser give 0 country-code-prefixed, `>`-hierarchy, trailing-qualifier, HQ/Office or Select/All locations labels (92 outlier labels / 1,084 jobs normalize, 4 labels / 62 jobs drop, 4 labels / 14 jobs unchanged as intended: `Germany (Berlin)` 11, `Canada (Ontario)` 1, `US (EST), UK` 1, one sentence label 1). Gate on the branch merged with main `1132843ec`: `pnpm check` 0, token audit OK, migration lint 0, deploy triggers OK, `pnpm build` 0; full local vitest 24,554 passed / 59 skipped / 9 failed in 6 files outside this diff (`server/_core/reviewerLogin`, `server/_core/workosAuth`, `server/safetyRoutes` pass alone 77/77; `scripts/branchHygiene`, `syncClone`, `syncTidy` are the known local script-process failures). Unverified until the deploy and the affected boards' next sync: live `/api/jobs/results` facets show no country-code-prefixed, office-address or `Select locations` labels (D-547); issue #1930 is already closed on GitHub and stays tracked in D-625. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal, matching, ranking, filter or API-shape change.
