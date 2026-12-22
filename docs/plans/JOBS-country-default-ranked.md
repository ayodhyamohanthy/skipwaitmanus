# JOBS-country-default-ranked: the connection-country default on /jobs ranks in-country roles first instead of filtering the rest out

| Field | Value |
|---|---|
| Task / tier | `JOBS-country-default-ranked` / Tier 2 |
| Lane / branch | `jobs-country-default-ranked` / `agent/queue/jobs-country-default-ranked` |
| Packet | `docs/plans/JOBS-country-default-ranked.md` |
| Checked | main `e623838a9`, D-1122 |
| Depends on | none |
| Priority | P1 by D-1122 (D-509) |

## Why

One address answers two different totals. Measured live on 22 Dec 2026 (web/API `a1ab409da`):

| reader | address | what it states |
|---|---|---|
| crawler / agent (no JavaScript) | `/jobs?company=stripe` | `<p role="status"><strong>716</strong> jobs match this search.`, canonical `https://skipwait.me/jobs` |
| person, phone 393×852, no saved place | `/jobs?company=stripe` → `?company=stripe&location=India` | "Showing jobs in India, from your internet connection's country. Show jobs everywhere" and "**44** jobs match this search." |

- `GET /api/jobs/results?company=stripe` → `total` 716; `&location=India` → 44; `&loc=India` → `total` 716 with `locationTotal` 44.
- The whole catalog: 42,569 roles; `&location=India` 5,998.
- `https://skipwait.me/explore/stripe` says "50 of 716 jobs from the latest source check" and links **See all 716 jobs** to `/jobs?company=stripe`; `client/public/llms.txt` tells an agent that link "lists the same roles with numbered pages".

So the person who taps the count the company page promised gets a list that says 44, and the agent reading the same address is told 716. D-612 says "the same roles, total and page links are in the server-rendered `/jobs` HTML"; D-443 asks the agent and the person to read the same facts; D-153 asks copy to promise only what happens.

Cause, code read on main `e623838a9`:

- `client/src/pages/jobs/JobsResultsPage.tsx:78,86-95` — D-514's place (saved, or the connection country) is written into the **strict** `location` filter: `nav.filter({ ...nav.filters, location: preferred }, true, nav.page)`.
- `/api/jobs/results` applies `location` as a WHERE clause and `loc` as an ordering (`CASE WHEN <place> THEN 0 ELSE 1 END`, D-639/D-1029).
- `shared/jobsListPageHtml.ts:76-80` renders the address with no default at all, so the server page and the app only disagree when the app adds a country the address did not carry.

## What to build (`owns`)

**The rule (D-1122): a guessed place orders the list; a chosen place filters it.**

1. **`client/src/pages/jobs/JobsResultsPage.tsx`**
   - The default effect (`:86-95`): when the place came from the connection (`preferredSource === "network"`, i.e. `skipwait:preferred-location-source` is `network`, or `settling` filled it), write it to `loc` — `nav.filter({ ...nav.filters, loc: preferred }, true, nav.page)` — and record it as the defaulted place. When it came from a person's own choice (`source` `typed`), keep today's strict `location`, unchanged.
   - The defaulted line (`:247-248`): keep the place named and keep which way it was guessed — "Showing jobs in India first, from your internet connection's country." for the ranked default, "Showing jobs in India." for a saved place — with **Show jobs everywhere** clearing whichever field carries it (`loc` or `location`).
   - The count line (`:265`) already renders "`44` in India · `716` across all locations" for the ranked path: use it for the ranked default instead of "44 jobs match this search." Nothing on the page may state a filtered count as though it were the company's or the search's only count.
   - `locationTouched` stays true once either field is set, so a filter change, a `?location=`/`?loc=` link and a typed place all keep winning over the default (D-514, D-1029).
2. **`client/src/pages/jobs/jobsResultsClient.ts:25-33`** — send `loc` for the ranked default and keep `locDefault=1` (the server reads it as "no place chosen" for query splitting, `server/searchRoutes.ts:55`); no API change.
3. **`client/src/lib/useLocationDefault.ts`** — the header comment states the amended rule (a chosen place filters, a guessed place ranks) so the next reader does not restore the filter.
4. **Red-first tests.**
   - `client/src/pages/jobs/jobsLocationDefault.test.tsx`: a visitor with no saved place gets `/api/jobs/results?…&loc=India&locDefault=1` (never `location=India`), the count line reads both numbers, and **Show jobs everywhere** drops `loc` and asks again with no place. A visitor with a saved typed place (`source: "typed"`) still gets `location=Bengaluru`.
   - `client/src/pages/jobs/JobsResultsStates.test.tsx`: the defaulted line says "first" and names the connection country only when that is the source.
   - `shared/jobsListPageHtml.test.ts`: `?company=stripe&loc=India` renders "44 in India · 716 across all locations" plus the two-headed list, and `?company=stripe` (no place) still renders the 716 total — the pair that proves a crawler and a person now read the same total.
5. **This packet**: Status line and the measured before/after.
6. **`docs/plans/tasks/1384-JOBS-country-default-ranked.json`** and **`docs/plans/assignments.json`** via `node scripts/taskRows.mjs --write`.

No API shape, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change: `loc`, `locationTotal` and `locDefault` already ship.

## Measure, do not assume

The ranked path adds a place predicate to the page query. Record `/api/jobs/results?loc=India` and `?loc=India&company=stripe` p50 and max against the strict equivalents on the same catalog, on the live API and in production after deploy, and put both numbers in the packet's Status line. A chosen place keeps the strict filter, so a seeker who typed a city never pays for this.

## 10/10 precheck (D-437)

- **Any seeker, any country, desktop or phone, arriving from a company page, a search, a link or a bookmark:** the count a company page promises is the count the list states; the list leads with work in their country and does not delete the rest.
- **Any agent or crawler with no JavaScript:** the same address states the same total, the same split and the same page links as the app (D-443, D-612).
- **Any seeker with a saved place:** unchanged — their place still filters, and it is still named.
- **Empty, error and offline states:** a ranked place with no local match keeps the existing sentence (`locatedJobsNoMatchSentence`, `shared/jobsListPageHtml.ts:96`) and lists the roles elsewhere; a failed place lookup still leaves the list unfiltered and never an error.
- **Truth:** the place is named, its source is named, and one tap removes it.
- **Cost:** no new provider, key or plan; one predicate on an existing query, measured.

## Acceptance

- Red-first tests fail on today's code and pass after: no `location=` on a guessed default, `loc=` instead; both numbers in the count line; **Show jobs everywhere** clears it; a saved place still filters; the server-rendered `?loc=` page and the `?company=` page state the same totals as the app.
- `pnpm check`, design-token audit, migration lint, deploy-trigger check, queue canonical and task-row checks and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy: at 393×852 with no saved place, `/jobs?company=stripe` shows "716" with "44 in India" leading, the split list, and page links; a fresh `curl` of the same address states 716; `/explore/stripe`'s **See all 716 jobs** arrives at a page that still says 716.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 22 Dec 2026 (`a1ab409da`): `/jobs?company=stripe` server HTML 716 and browser 44 at 393×852; `/api/jobs/results` totals 716 / 44 / 716 + `locationTotal` 44; catalog 42,569 and 5,998 in India; `/explore/stripe` "50 of 716" + "See all 716 jobs"; `client/public/llms.txt`; `/jobs?company=stripe&location=India` server HTML 44.
- Code read main `e623838a9`: `client/src/pages/jobs/JobsResultsPage.tsx:78,86-95,247-248,265,271`; `client/src/pages/jobs/jobsResultsClient.ts:25-33`; `client/src/lib/useLocationDefault.ts:1-12`; `shared/jobsListPageHtml.ts:30,76-98`; `server/searchRoutes.ts:55`.
- D-1122, D-514, D-441, D-612, D-639, D-1029, D-443, D-153, D-434, D-437, D-447.

## Status

- JOBS-country-default-ranked: landed on main `c4951cbfa` — 23 Dec 2026 — pushed to main directly under the owner's direct-push rule (no pull request; the required status checks are unticked). Merging current main into the row branch was conflict-free; on the merged tree the jobs suite plus `shared/jobsListPageHtml.test.ts` and `client/src/lib` is 674/674, and the design-token audit, task-rows, queue-json canonical and deploy-trigger checks pass. The post-deploy 393×852 `/jobs?company=stripe` readback and the production re-measure still follow.
- JOBS-country-default-ranked: done — 4762ab3a5 — Kimi k3.1 pro · 50ee — 2026-12-22 — branch agent/queue/jobs-country-default-ranked. `JobsResultsPage.tsx` now writes the connection-country default to `loc` (ranked) and keeps a saved typed place as the strict `location` filter; the defaulted line says "Showing jobs in India first, from your internet connection's country." for the ranked default and "Showing jobs in India." for a saved place, with Show jobs everywhere clearing `loc` or `location`; the ranked count line "44 in India · 716 across all locations" and the split list render, `locDefault=1` stays on the API query, and `useLocationDefault.ts` states the rule. Red-first tests failed before the change and pass after (115 tests in the focused jobs files); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 31,083 passed / 70 skipped (run on `9adfb3c5c`) with only the 3 known macOS script-host process failures and 3 parallel flakes that pass alone; merged origin/main (`4762ab3a5`, docs and assignment only) with the focused jobs files (115 tests) and `pnpm check` green. Measured live API 22 Dec 2026 17:35 UTC, 10 sequential reads each, current catalog (42,606 roles): `/api/jobs/results?loc=India` p50 1,815 ms, max 4,717 ms (total 42,606, locationTotal 6,036) against `?location=India` p50 844 ms, max 2,710 ms (total 6,036); `?loc=India&company=stripe` p50 1,086 ms, max 1,742 ms (total 715, locationTotal 45) against `?location=India&company=stripe` p50 1,036 ms, max 5,656 ms (total 45). Pull request, required CI, the post-deploy 393×852 `/jobs?company=stripe` check and the production re-measure follow.
