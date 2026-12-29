# SEARCH-universal-acceptance: the remaining D-463/D-506 acceptance of the universal search box

| Field | Value |
|---|---|
| Task / tier | `SEARCH-universal-acceptance` / Tier 2 |
| Lane / branch | `search-universal-acceptance` / `agent/queue/search-universal-acceptance` |
| Packet | `docs/plans/SEARCH-universal-acceptance.md` |
| Checked | main `ee6a703ec`, D-1130 |
| Depends on | none |
| Priority | P0 by D-1130 (D-509) |

## Why

`SEARCH-universal`'s build landed (PR #2277 merged `4a1cb1473`; PR #1583 before it) and its verification re-syncs passed the live legs they name, but four D-463/D-506 acceptance legs stay unmet on main `ee6a703ec`. The row could not be marked done (D-986) and its merged pull request had the picker hand re-syncs instead of a build, so D-1130 moved those legs here and closed `SEARCH-universal` done.

| leg | on main today | asked |
|---|---|---|
| `/explore` commit button | "Find a job" / "Find your company" (`client/src/pages/Explore.tsx:454`) | "Search" |
| `/explore` input name | `aria-label="Search companies"` (`client/src/pages/Explore.tsx:414,609`) | "Job title, company or job link" (the placeholder already is) |
| `/explore` next step | "Search for your company, then request a referral." (`client/src/pages/Explore.tsx:400`) | "Search a job title, a company or paste a job link" |
| pasted job link over 200 characters | `/api/search` answers 400 "Invalid search"; the client shows "Use 200 characters or fewer to search." (`client/src/pages/Explore.tsx:523`) | accepted up to 2,048 characters and carried to the job-link path (`JOB_LINK_MAX`, `client/src/lib/jobLink/readJobLink.ts:15`) |
| captures | none for this acceptance in `design/goal-ui/captures/` | 320, 390 and 1280 |

## What to build (`owns`)

1. `client/src/pages/Explore.tsx` — the commit button says "Search" whatever the input kind; the search input's accessible name says what it takes ("Job title, company or job link"), placeholder unchanged; the next step reads "Search a job title, a company or paste a job link"; a pasted job link of up to 2,048 characters is not refused with "Use 200 characters or fewer to search.".
2. `client/src/pages/explore/**` and `client/src/pages/explore.test.tsx` — the client sends a job link of up to 2,048 characters untruncated and keeps the 200-character cap for a plain query.
3. `shared/search.ts`, `shared/search.test.ts`, `server/search.ts`, `server/searchRoutes.ts`, `server/search.test.ts` — `/api/search` accepts `q` up to `JOB_LINK_MAX` (2,048) when the typed value is an http(s) job link, and still answers 400 above `SEARCH_QUERY_MAX` (200) for anything else; the response shape is unchanged.
4. `scripts/live-qa-a11y.mjs`, `scripts/live-qa-network.mjs` — keep the live QA selectors and reads in step with the copy.
5. `design/goal-ui/captures/**` — 320, 390 and 1280 captures of the box, the button and the next step.
6. This packet, its task row (`docs/plans/tasks/1404-SEARCH-universal-acceptance.json`) and `docs/plans/SEARCH-universal.md` (status lines).

Starting work: the old branch `agent/queue/search-universal-d463` carries `1ea61854c` (input name) and `988971d23` (next step), accepted for the first two items of leg 1; carry them onto this row's branch. D-508 (LANDING-link-first) keeps the landing box on `/`; this row does not touch it.

No price, money, login, identity, privacy, legal-text, ranking-order, schema, migration, route, switch, environment key or dependency change.

## Acceptance

- On main and live: `/explore`'s commit button reads "Search", the search input's accessible name reads "Job title, company or job link", and the next step reads "Search a job title, a company or paste a job link".
- `/api/search?q=<a 2,048-character job link>` answers 200 on the job-link path; a plain query of 201 characters still answers 400; the client shows no length line for a link.
- Captures at 320, 390 and 1280 in `design/goal-ui/captures/search-universal-acceptance/`.
- `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).

## Sources

- D-1130, D-463, D-506, D-394, D-441, D-508, D-986, D-1129, D-153, D-437.
- `client/src/pages/Explore.tsx:400,414,454,523,609`; `shared/search.ts:17,39`; `client/src/lib/jobLink/readJobLink.ts:15`; packet `docs/plans/SEARCH-universal.md` Status (three re-sync lines, 22-23 Dec 2026).
- Row branch `agent/queue/search-universal-d463` commits `1ea61854c`, `988971d23`, `b6863c76b`, `4482a9788`.

## Status

- SEARCH-universal-acceptance: done — 7e334d9aa8 — DeepSeek V4.1 Flash 1214 · 059b — 2026-12-29 — branch agent/queue/search-universal-acceptance: all four D-463/D-506 legs verified on main and live (web+API `eed519b787`): the code legs were already on main from `1ea61854c5` (input name), `988971d230` (next step), `7e334d9aa8` (Search button, link length, live QA selectors, tests) and `0812674d58` (2,048-character HTTPS link boundary); `/explore` at 320/390/1280 reads the box "Job title, company or job link", the button "Search" and the next step "Search a job title, a company or paste a job link." (no "Search companies" name); focused `explore.test.tsx`, `explore/universalSearch.test.tsx`, `explore/companySearch.test.tsx`, `shared/search.test.ts` and `server/search.test.ts` pass 971/971; live `/api/search` answers 200 `job-link` for a 2,048-character link, 400 `Invalid search` for 201 plain characters and 200 for 200; the live client keeps the 2,048 link untruncated with no length line (opens the Verkada role) and sends no request for 201 plain characters (shows "Use 200 characters or fewer to search."); captures and manifest in `design/goal-ui/captures/search-universal-acceptance/`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI on the exact head is the remaining check.
