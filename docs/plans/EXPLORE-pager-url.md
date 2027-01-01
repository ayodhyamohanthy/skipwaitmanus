# EXPLORE-pager-url: the /explore search pager keeps its page only in component state, not the address

Status: registered by CEO review D-720 (D-085, D-434) from the live signed-out seeker journey review, 2026-12-19.
Focus: the seeker journey (search, request, pay) on desktop and phone, starting at `/explore?q=dev`.

## Finding (live, 19 Dec 2026; live web and API `cf8a469544527ab6d3fef3df1bbf14f4ee3a3342`)

At 1280x800 in a fresh signed-out browser context (connection country India), `/explore?q=dev` loads as
`https://skipwait.me/explore?q=dev&location=India` and shows `11,567 jobs match this search.` with numbered
pages `1 2 3 232`, Previous and Next (D-639). The same happened at 390x844.

- **Page 2** changes the results (first row `DevOps Engineer · JFrog` → `Software Development Engineer 2, IT
  Security · Sarvam AI`) and the pager marks `2` current, but the address stays
  `https://skipwait.me/explore?q=dev&location=India` — no `page=2`. **Next** reaches page 3 (`Lead Forward
  Deployed Engineer · Snowflake`) with the same unchanged address.
- **Reload** at that address returns the pager to page 1 (`aria-current="page"` on `1`, first row `DevOps
  Engineer · JFrog`): the page never reached the URL, and **Back** has no page entry to return to.
- Opening **Ask for a referral** from page 3 changes the address to `/explore?company=snowflake`; closing the
  drawer (Escape) rewrites it to `https://skipwait.me/explore` while the page-3 results (`Lead Forward
  Deployed Engineer · Snowflake`, pager current `3`) stay on screen. The query, location and page are gone
  from the address, and a reload there loses the search.

## Source

- `client/src/pages/explore/SearchJobsPaged.tsx:26` — `const [page, setPage] = useState(1)`; `:68-69` passes
  `onGo={setPage}` and `linkMode="buttons"` to `JobsResultsPagination`, so no page reaches the address.
- `client/src/pages/explore/UniversalSearchResults.tsx:106` renders `<SearchJobsPaged key=… query={…}
  location={…} onOpenJobLink={…} fallback={plainList} />` with no page URL state.
- `client/src/pages/Explore.tsx:201-203` — `closeDrawer` calls `navigate("/explore", { replace: true })` after
  closing; `:209` `another()` does the same, dropping `q`, `location` and the page from the address while the
  results stay in component state.
- `/jobs` already does this right (D-612): `client/src/pages/jobs/useJobsResultsNavigation.ts:25-28,42-44`
  keeps filters, selection and page in the URL (`history.pushState` / `replaceState`);
  `client/src/pages/jobs/JobsResultsPage.tsx:80-84` clamps a page past the end to the last page and replaces the
  address; `client/src/pages/jobs/JobsResultsPagination.tsx:39` renders real anchors via `jobsResultsPageHref`
  (`shared/jobsResults.ts:314`).
- D-612 (owner): "`page=<n>` in the address (bookmarkable, back button works, server-rendered links readable
  without our JavaScript)"; D-639: `/explore` shows "the same numbered pages, Previous and Next as `/jobs`
  (D-612)".

No open row, open pull request or issue covers this at registration (checked `docs/plans/assignments.json` and
open PRs for explore pager / `SearchJobsPaged` / `page=` on 19 Dec 2026; `JOBS-numbered-pages` is done for
`/jobs`; `EXPLORE-location-url` is the separate location-query row and covers neither the page nor the
drawer-close rewrite).

## Fix

- Keep the page in the address on `/explore`: a 1-based `page=<n>` query parameter on `/explore` with the same
  50-role pages and `jobsResultsPageOffset` / `jobsResultsPagination` helpers as `/jobs`; page changes push
  history so Back, reload and a shared link restore the page and results; a page past the end clamps to the
  last page with the address replaced as `/jobs` does; changing the query or location returns to page 1 and
  drops the page parameter.
- Keep the search in the address when the Ask drawer closes: closing (`closeDrawer`) or choosing "Ask another"
  (`another`) must remove only the company from `/explore` and keep the current `q`, `location` and `page`, so
  the address matches the results on screen and a reload keeps the search.
- Keep the first-20 fallback while the full list loads or fails, the alert button, the "See all jobs" link, the
  Ask drawer and all copy and layout unchanged. No API change (same `/api/jobs/results` reads), no schema,
  migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## Owns

`client/src/pages/explore/SearchJobsPaged.tsx`, `client/src/pages/explore/UniversalSearchResults.tsx`,
`client/src/pages/Explore.tsx`, `client/src/pages/explore/universalSearch.test.tsx`,
`client/src/pages/explore/SearchJobsPaged.test.tsx` (new), `docs/plans/EXPLORE-pager-url.md`,
`docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **Truth:** the address matches the visible results and pager on `/explore` (D-153);
  `/explore?q=dev&location=India&page=2` opens page 2, and reload/Back stay on it; closing the drawer does not
  erase the search.
- **Any seeker, desktop or phone:** same numbered pages and Previous/Next, 44px targets, keyboard usable; 1280
  and 390 captures.
- **Edge states:** out-of-range page clamps to the last page with the address updated; changing query or
  location returns to page 1; job-link and company searches without a pager keep today's address; offline
  pager stays disabled; the loading and error first-20 fallback is unchanged.
- **No new cost or risk:** no API, table, switch or dependency change; the same `/api/jobs/results` calls.
- **Privacy:** no new data in the URL beyond the existing query, location and page number.

## Acceptance

- Red-first component tests (new `client/src/pages/explore/SearchJobsPaged.test.tsx` and additions in
  `client/src/pages/explore/universalSearch.test.tsx`): the initial page comes from the `page` parameter and
  requests offset 50; clicking Page 2 / Next pushes `page=2` / `page=3` to the address; Back and reload restore
  the page; an out-of-range page shows the last page and replaces the address; changing query or location drops
  the page; closing the drawer keeps `q`, `location` and `page` in the address. Existing Explore and `/jobs`
  pagination tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused Vitest files, `pnpm build`; Gauge 8/8 and Agent
  4/4 with evidence links; required CI green on the exact head.
- Live readback after deploy at 1280 and 390: `/explore?q=dev` → Page 2 → address
  `.../explore?q=dev&location=India&page=2`, reload stays on page 2, Back returns to page 1, and closing the
  Ask drawer keeps `q=dev&location=India&page=…`.

## Sources

- `client/src/pages/explore/SearchJobsPaged.tsx:26,68-69`; `client/src/pages/explore/UniversalSearchResults.tsx:106`;
  `client/src/pages/Explore.tsx:201-203,209`.
- `client/src/pages/jobs/useJobsResultsNavigation.ts:25-28,42-44`; `client/src/pages/jobs/JobsResultsPage.tsx:69-72,80-84,151`;
  `client/src/pages/jobs/JobsResultsPagination.tsx:39`; `shared/jobsResults.ts:216-241,314`.
- D-612, D-639, D-441, D-153, D-437, D-430, D-085.

## Status

- EXPLORE-pager-url: done — PR #3538 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · d9b3 — 2026-12-19 — branch agent/queue/explore-pager-url. `SearchJobsPaged.tsx` reads/writes 1-based `page=<n>` through `jobsResultsPageSchema`/`jobsResultsPageOffset`/`jobsResultsPagination` with `history.pushState` on page changes, `popstate`/reload restore, past-end clamp via `replaceState`, and page drop on query/location change; `Explore.tsx` `exploreHrefWithParams` keeps `q`, `location` and `page` when opening and closing the Ask drawer (removing only `company`). Red-first `SearchJobsPaged.test.tsx` + `universalSearch.test.tsx` additions failed before and pass 41/41; Explore-related suites 156/156 on merged main `9353ef561`; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 24,882 passed with 6 unrelated parallel-load failures (passkeyLogin passes alone 64/64). Live 1280/390 readback follows deploy (unverified until then).
- EXPLORE-pager-url: done — 95b7f3417 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `094a3a66c` — [PR #3538](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3538) (head `461d66164`, merged 2026-12-19T06:23:40Z) is merged as `95b7f3417`, an ancestor of main and of live web `21e3717c3` and live API `51a7c7cfa`. Focused `client/src/pages/explore/SearchJobsPaged.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx` pass 140/140 on main. Live readback at 1280x900 and 390x844 in fresh signed-out contexts: `/explore?q=dev` loads `/explore?q=dev&location=India` (pager current 1, first row DevOps Engineer, 50 rows); Page 2 pushes `...&page=2` (pager current 2, first row Senior DevOps Engineer); reload stays on `...&page=2` with the same page-2 results; Back returns to `...&location=India` (pager current 1, first row DevOps Engineer); Next twice reaches `...&page=3` (pager current 3); opening Ask for a referral adds `&company=deloitte` and closing it with Escape keeps `q=dev&location=India&page=3` with pager current 3; a past-end `page=9999` clamps to the last page `page=251` with the address replaced; no page errors. No API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
