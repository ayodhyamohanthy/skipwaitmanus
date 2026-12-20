# SEARCH-remote-in-place-query proof (D-813)

Session: `new-provider-18/deepseekv4.1-flash-1214 · c8dc`
Branch: `agent/queue/search-remote-in-place-query`
Packet: `docs/plans/SEARCH-remote-in-place-query.md`

## What was captured

Synthetic 1280 and 390 captures of `/explore` for the two remote-in-place readings:

- `explore-remote-in-india-{1280,390}.png` — `/explore?q=remote+in+india`: the Remote work mode in India
  (`splitWorkMode: "remote"`, `splitLocation: "india"`), the place's jobs under "Matching jobs in india",
  "See all jobs" opening `/jobs?workMode=remote&location=india`, and no saved-alert offer.
- `explore-remote-engineer-in-india-{1280,390}.png` — `/explore?q=remote+engineer+in+india`: the same
  Remote work mode in India with the role words kept, "See all jobs" opening
  `/jobs?workMode=remote&location=india&q=engineer`, and no saved-alert offer.

Every API response is intercepted in `capture.mjs` with fictional fixtures (20 remote India jobs, two
fixture companies); no live provider, account, database or product flag is used. The script asserts the
DOM facts before each screenshot: the "Matching jobs in india" list, the first job title, the exact
"See all jobs" href, zero "Alert me to new matching jobs" buttons, zero horizontal overflow, zero page
errors, zero unexpected console errors and zero unmocked API calls.

## Reproduce

```bash
env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 \
  pnpm exec tsx design/goal-ui/captures/search-remote-in-place-query/capture.mjs
```

Result: `status: "passed"`, 4 scenarios, 4 screenshots; `manifest.json` records each viewport, overflow
(`document === viewport`, `body === viewport`), URL and empty `unmocked` / `pageErrors` /
`unexpectedConsoleErrors` lists.

## Focused tests (red first, then green)

- `shared/search.test.ts` — `searchResponseSchema` accepts `splitWorkMode: "remote"` + trimmed
  `splitLocation`, leaves both absent when no split, refuses other work modes, empty/over-long/non-string
  places and unknown fields, and keeps the existing `splitPlaceOnly` / `splitQuery` refinements.
- `server/search.test.ts` — `SEARCH-remote-in-place-query (D-813)` (17 tests): the live queries
  (`remote in india`, `remote in bengaluru`, `remote jobs in india`, `remote roles in india`,
  `remote india`, `remote jobs india`, `remote work in india`, `remote in usa`, `remote in london`) read
  `workMode: "remote"` with the place and no title words; role queries (`remote engineer in india`,
  `remote data analyst in india`, `remote jobs engineer in india`) keep the role words; offset paging
  counts the remote-in-place total; an explicit location wins; the connection default does not; a company
  named Remote stays whole for "remote" alone; `remote data analyst`, `remote jobs`,
  `engineer in bengaluru`, `jobs in bengaluru` and `remote in sales` stay unchanged.
- `client/src/pages/explore/universalSearch.test.tsx` — `useUniversalSearch` exposes `splitWorkMode` and
  `splitLocation`; `UniversalSearchResults` shows the place's jobs, hides the alert offer and links
  "See all jobs" to `/jobs?workMode=remote&location=india` (and keeps `q=engineer` for role words).

## Unverified

- Canonical live readback after deploy (`GET https://skipwait.me/api/search?q=remote%20in%20india&locationDetails=1&offset=0`
  and `/explore?q=remote%20in%20india` at 1280/390) — pending landing and deploy.
- Screen-reader/axe audit and real-device journeys; the captures are synthetic fixtures, not production data.
