# SEARCH-location-total: `/api/search` gives the total across all locations and no count in the location

| Field | Value |
|---|---|
| Task / tier | `SEARCH-location-total` / Tier 2 |
| Lane / branch | `search-location-total` / `agent/queue/search-location-total` |
| Depends on | none (shares the search files with the todo search rows, D-788) |
| Tracked issue | none (measured live on 20 Dec 2026; D-441, D-728, D-748, D-452 (8)) |
| Checked | main `6fe811bbc` (live API read 2026-12-20), D-788 |

## Why

`client/public/llms.txt:52` gives agents `GET /api/search?q=` as the public read and says an `offset`
answer includes `total` and `nextOffset`; line 53 names `loc=<place>` with `locationDetails=1`. With a
location ranked first (D-441), `/api/search` answers `total` across all locations and no count of the
matches in that place. The same choice returns `locationTotal` on `/api/jobs/results` (D-728).

Live on 20 Dec 2026 (main `6fe811bbc`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/search?q=engineer&loc=India&locationDetails=1&offset=0` | 200, `total` 11876, `nextOffset` 20, `locationResult` `{location: "India", state: "matched"}`, 20 jobs all `locationMatch: true`, no `locationTotal` |
| `GET https://skipwait.me/api/search?q=engineer&loc=India&offset=0` | 200, `total` 11876, `nextOffset` 20, no `locationTotal` |
| `GET https://skipwait.me/api/search?q=engineer&loc=India&locationDetails=1` | 200, no `total`, no `locationTotal`, `locationResult` matched |
| `GET https://skipwait.me/api/jobs/results?q=engineer&loc=India&offset=0` | 200, `total` 11876, `locationTotal` 545, `nextOffset` 50, 50 jobs |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=India&offset=0` | 200, `total` 545 |

An agent calling the documented `/api/search` with `loc=India` sees `total` 11876 beside
`locationResult.state: "matched"` and cannot tell 11,876 jobs everywhere from 545 in India; reading it as
the India count states a wrong number.

Source on main `6fe811bbc`:

- `shared/search.ts:101-136` — `searchResponseSchema` has `total` (`:119`) and `nextOffset` (`:121`) but
  no `locationTotal`; the `superRefine` (`:126`) already checks `total`.
- `server/search.ts:178-213` — `rankedSearchPage` returns `localTotal` when a location is set (`:212`);
  `:548,557,721,728` read it as `pageLocalTotal`, used only for `locationResult.state` (`:790-799`), so
  the count is computed and dropped; `:801,813` return `total` and `nextOffset` when `offset` is sent
  with no `locationTotal`.
- `client/public/llms.txt:52,53,55` — `total` and `nextOffset` are documented for `/api/search`
  `offset`; line 53 names `loc=<place>` and `locationDetails=1` without saying `total` is across all
  locations or giving the count in the place; line 55 documents `/api/jobs/results` without
  `locationTotal`.

No open row or pull request covers a count in the location on `/api/search`: `SEARCH-api-paging`
(merged PR #3638) added `offset`, `total` and `nextOffset`; `SEARCH-split-query-handoff` (D-759) added
`locationResult.query`; `SEARCH-company-careers-query`, `SEARCH-website-search-jobs` and
`SEARCH-remote-jobs-query` cover text matching, not the count.

## What to build (`owns`)

- **`shared/search.ts`**:
  - add optional `locationTotal` (a non-negative integer count) to `searchResponseSchema`, present only
    when `offset` is sent with a ranked location, and extend the existing `superRefine` so
    `locationTotal` is never larger than `total`;
  - keep `total` the count across all locations and every other field unchanged.
- **`server/search.ts`**:
  - return `locationTotal: pageLocalTotal` from the text search when `offset` is sent, a location was
    ranked and `pageLocalTotal` is defined (`:548,557,721,728` already read it), beside `total` and
    `nextOffset`; the plain call without `offset` keeps its keys (no `total`, no `locationTotal`), and a
    search without a location has no `locationTotal`;
  - keep `locationResult`, `jobs`, `total`, `nextOffset`, `updatedAt`, the typo fields and every
    non-text (job-link, company-website) answer unchanged.
- **`client/public/llms.txt`**: on line 53 state that `/api/search` `loc=<place>` ranks jobs there first
  without filtering the rest out, and that with `offset` the answer includes `locationTotal`, the number
  of matching jobs in that place, beside the across-all-locations `total`; keep the rest of lines 52,
  53 and 55 unchanged.
- **`server/search.test.ts`** (red first): `offset=0` with `loc` and a page read returning `localTotal`
  545 answers `total` 11876 and `locationTotal` 545; without `loc` or without `offset` there is no
  `locationTotal`; `locationTotal` above `total` is refused by the schema; keep every existing fixture
  and expectation unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `shared/search.ts`, `server/search.ts` and
`server/search.test.ts` with the todo `SEARCH-universal`, `P0-title-search`, `SEARCH-description-words`,
`SEARCH-api-paging`, `SEARCH-board-job-link`, `SEARCH-company-careers-query`,
`SEARCH-website-search-jobs`, `JOBS-url-any` and `LOC-typeahead`, and `client/public/llms.txt` with
`LOC-typeahead`, `AUDIT-status-page`, `OPS-seo-summary`, `COMPANY-reply-signal-sandbox-exclusion`,
`AGENT-ACT-job-alerts` and `AGENT-llms-truth`; whoever lands second merges current `main` and keeps both
changes. No schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any person or agent** calling `/api/search?q=…&loc=…&locationDetails=1&offset=0` reads an honest
  count: `545 in India · 11,876 across all locations` (`locationTotal` 545 beside `total` 11876), and
  every page says the same.
- **Truth:** `locationTotal` is the count in the ranked place from the same eligible snapshot, never
  larger than `total`; no invented count or job.
- **Plain first page unchanged:** a call without `offset` keeps its keys, 20 jobs and order; `/explore`
  and `/jobs` do not change.
- **Failure stays honest:** an unavailable catalog keeps `catalogState: "unavailable"` and no count.
- **No new cost or risk:** the count is already read as `localTotal` in the same page read; no new
  query, provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/search.test.ts`; affected search and job-explorer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on
  the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=engineer&loc=India&locationDetails=1&offset=0`
  answers `total` 11876 and `locationTotal` 545; without `loc` or without `offset` there is no
  `locationTotal`; `llms.txt` line 53 documents the count.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20: `GET https://skipwait.me/api/search?q=engineer&loc=India&locationDetails=1&offset=0`
  (total 11876, nextOffset 20, locationResult matched, 20 jobs locationMatch true, no locationTotal),
  `?q=engineer&loc=India&offset=0`, `?q=engineer&loc=India&locationDetails=1`;
  `GET https://skipwait.me/api/jobs/results?q=engineer&loc=India&offset=0` (total 11876, locationTotal
  545, nextOffset 50) and `?location=India&offset=0` (total 545).
- `shared/search.ts:101-136`; `server/search.ts:178-213,548,557,721,728,790-799,801,813`;
  `client/public/llms.txt:52,53,55`; `server/search.test.ts`.
- D-441, D-728, D-748, D-452 (8), D-443, D-434, D-200, D-085.

## Status

- SEARCH-location-total: done — 2968518b5 — new-provider-18/deepseekv4.1-flash-1214 · a081 — 2026-12-20 — branch agent/queue/search-location-total. `shared/search.ts` adds optional `locationTotal` (non-negative integer, needs `total`, never above it) to `searchResponseSchema`; `server/search.ts` returns `locationTotal: pageLocalTotal` from the text search only when `offset` is sent with a ranked location (plain call and no-location search unchanged; non-text answers unchanged); `client/public/llms.txt` line 53 states `loc` ranks jobs there first without filtering and `offset` adds `locationTotal` beside the across-all-locations `total`. Red-first tests in `server/search.test.ts` (3 new; 186 pass) and `scripts/llmsTxt.test.ts` (25 pass); `pnpm check`, token audit, migration lint, deploy triggers, scope-check (6 owned paths) and `pnpm build` pass; full vitest 25,826 passed / 59 skipped with 5 unrelated flakes (3 pre-existing macOS script tests failing on main too, 2 parallel-load server tests passing alone). Live readback pending the merge and deploys.
