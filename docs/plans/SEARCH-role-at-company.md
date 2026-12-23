# SEARCH-role-at-company: "engineer at stripe" and "designer at stripe" answer 2 and 0 jobs while "engineer stripe" answers 157 and "designer stripe" 23

| Field | Value |
|---|---|
| Task / tier | `SEARCH-role-at-company` / Tier 2 |
| Lane / branch | `search-role-at-company` / `agent/queue/search-role-at-company` |
| Depends on | none (shares the search files with the todo `SEARCH-*` and `JOBS-*` rows, D-790) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-500, D-783, D-765) |
| Checked | main `cc5a6471d` (live API read 2026-12-20), D-790 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "engineer at stripe", "designer at stripe" and
"software engineer at google" are among the most natural ways a seeker types a role and a company, and
both search surfaces treat the connector word "at" as a required term, so the query finds almost nothing
or nothing at all.

Live on 20 Dec 2026 (main `cc5a6471d`, API `d9f819dee`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=engineer%20at%20stripe` | `total` 2 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20stripe` | `total` 157 |
| `GET https://skipwait.me/api/jobs/results?q=designer%20at%20stripe` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=designer%20stripe` | `total` 23 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20at%20openai` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20openai` | `total` 407 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20at%20google` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=software%20engineer%20at%20google` | `total` 0 |
| `GET https://skipwait.me/jobs?q=engineer%20at%20stripe` | `2 jobs match this search` |
| `GET https://skipwait.me/jobs?q=designer%20at%20stripe` | `0 jobs match this search` and `No jobs match this search.` |
| `GET https://skipwait.me/api/search?q=engineer%20at%20stripe` | `kind: "job-title"`, `jobs: []` |
| `GET https://skipwait.me/api/search?q=engineer%20stripe` | `kind: "job-title"`, 4 jobs |
| `GET https://skipwait.me/api/search?q=designer%20at%20stripe` | `kind: "job-title"`, `jobs: []` |
| `GET https://skipwait.me/api/search?q=designer%20stripe` | `kind: "job-title"`, 1 job |

Source on main `cc5a6471d`:

- `server/jobExplorerStore.ts:111-128` — `companyNameSearchSql`'s mixed-query branch takes every
  non-title word as a company-name word (`companyWords` = `["at", "stripe"]` for "engineer at stripe")
  and requires `LOWER(c.name) LIKE '%at%' AND LOWER(c.name) LIKE '%stripe%'`; "Stripe" fails "at".
- `server/jobExplorerStore.ts:132-141` — `mixedTitleTermsSql` builds its plans from
  `buildJobTitleTermPlans(rawQuery)`, where "at" is a required term group.
- `shared/jobTitleTerms.ts:142-145` — `tokenizeJobTitleWords` keeps "at" as a word;
  `:373-378` `buildJobTitleTermPlans` and `:446-520` `rankJobTitleWithSynonyms` require every term
  group to match the title or the company name, so "at" fails on `/api/search` too (or matches titles
  that happen to contain "at", e.g. "Data", giving unrelated jobs).
- `server/search.ts:620-660` — the text branch searches the query as typed through
  `rankJobTitleWithSynonyms` / `searchCatalogJobRows`.

No open row or pull request covers this: `SEARCH-company-careers-query` (D-765) strips a trailing
"careers"/"jobs" or a leading "jobs at"/"careers at"; `JOBS-company-careers-query` (D-771) is the same
on `/jobs`; `SEARCH-remote-prefix-query` (D-772) is a leading "remote"; `JOBS-inline-place-query`
(D-770) is a trailing place; `SEARCH-company-typos` (D-498) is a misspelled company name;
`SEARCH-tech-skill-queries` (D-775) is technical skill tokens; `SEARCH-company-jobs-words` (D-783) is
a trailing "jobs"/"roles" word. None covers the connector "at" between a role and a company.

## What to build (`owns`)

- **`shared/jobTitleTerms.ts`**:
  - treat a standalone connector "at" as a separator, not a required term, when it sits between a role
    word and a company name ("engineer at stripe" → terms "engineer" and "stripe"; "software engineer
    at google" → "software engineer" and "google"); keep the whole-query match first (a title that
    literally contains the phrase still ranks first); never strip "at" when it is part of a company's
    own name (e.g. "AT&T" is one token) or when no role word is present; a query with no "at" is
    unchanged;
  - keep "jobs at stripe"/"careers at stripe" (D-765), "engineer in bengaluru" (D-770), "remote data
    analyst" (D-772), "engineer jobs" (D-783) and every existing fixture unchanged.
- **`server/jobExplorerStore.ts`**: `companyNameSearchSql`'s mixed-query branch and
  `mixedTitleTermsSql` drop the connector "at" from the company-name words and term plans, so
  `q=engineer at stripe` answers the 157 Stripe engineer jobs (and `designer at stripe` 23,
  `engineer at openai` 407); the whole-query match still wins when it matches.
- **`server/search.ts`**: the text branch uses the same term reading, so `/api/search?q=engineer at
  stripe` answers the Stripe engineer jobs (4) and `designer at stripe` 1, and the `/explore` page
  shows them instead of "No matching companies yet".
- **Tests (red first):** `shared/jobTitleTerms.test.ts` (`engineer at stripe`, `software engineer at
  google`, `designer at stripe`, a company whose name contains "at", a title that literally contains
  "at", a query with no "at"); `server/jobExplorerStore.test.ts` and `server/search.test.ts` (the
  live queries above and the unchanged cases); keep every existing fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "engineer at stripe" or "designer at stripe" on `/jobs` or `/explore` sees the
  company's matching jobs, the same as typing "engineer stripe".
- **Truth:** the company and jobs come from the catalog; no company or job is invented; a query with
  no "at" is unchanged.
- **First page and other inputs unchanged:** a company whose own name contains "at", a title that
  literally contains "at", and every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed catalog read keeps the existing error answer; no invented job.
- **No new cost or risk:** one connector word in the existing term reading; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `shared/jobTitleTerms.test.ts`, `server/jobExplorerStore.test.ts` and
  `server/search.test.ts`; affected search and job-explorer suites pass; `pnpm check`, design-token
  audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact
  head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=engineer%20at%20stripe` answers the
  then-current Stripe engineer count (157 on 20 Dec 2026), `?q=designer%20at%20stripe` 23 and
  `?q=engineer%20at%20openai` 407; `GET https://skipwait.me/api/search?q=engineer%20at%20stripe`
  answers the Stripe engineer jobs; `/jobs?q=engineer%20at%20stripe` and `/explore?q=engineer%20at%20stripe`
  show them; `q=engineer stripe` and a query with no "at" are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20: `GET https://skipwait.me/api/jobs/results?q=engineer%20at%20stripe` (2),
  `?q=engineer%20stripe` (157), `?q=designer%20at%20stripe` (0), `?q=designer%20stripe` (23),
  `?q=engineer%20at%20openai` (0), `?q=engineer%20openai` (407), `?q=engineer%20at%20google` (0),
  `?q=software%20engineer%20at%20google` (0); `GET https://skipwait.me/jobs?q=engineer%20at%20stripe`
  (2 jobs), `?q=designer%20at%20stripe` (0 jobs); `GET https://skipwait.me/api/search?q=engineer%20at%20stripe`
  (0 jobs), `?q=engineer%20stripe` (4), `?q=designer%20at%20stripe` (0), `?q=designer%20stripe` (1).
- `server/jobExplorerStore.ts:111-128,132-141`; `shared/jobTitleTerms.ts:142-145,373-378,446-520`;
  `server/search.ts:620-660`.
- D-503, D-500, D-783, D-765, D-771, D-770, D-772, D-498, D-775, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-role-at-company: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/search-role-at-company. Built: `stripRoleAtConnector` in `shared/jobTitleTerms.ts` (standalone `at` between a role word and a company is a separator; `AT&T`, `jobs at stripe`, `careers at stripe`, `engineer in bengaluru`, `remote data analyst`, `engineer jobs` and queries without `at` unchanged) used by `buildJobTitleTermGroups`, `collapsedPlan`, `buildJobTitleTermPlans`, `rankJobTitleWithSynonyms` (whole-query phrase still first), `server/jobExplorerStore.ts` `companyNameSearchSql` and `server/search.ts` `searchRankSql`. Focused `shared/jobTitleTerms.test.ts` + `server/jobExplorerStore.test.ts` + `server/search.test.ts` 379/379; related search suites 245/245; `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` green; full local vitest 25,887 passed / 70 skipped with 5 unrelated flakes (4 macOS script tests + 1 timing-sensitive passkey allowance test) passing alone. Live readback after deploy remains.
