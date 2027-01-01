# SEARCH-see-all-count — the search box's "See all jobs" link names the set it opens (D-1020)

Packet for row `SEARCH-see-all-count` (Tier 2, lane `search-see-all-count`, branch
`agent/queue/search-see-all-count`), registered by the CEO review recorded as D-1020.

## The moment (D-434)

A seeker types `dev` in the one box on `/explore`, in Bengaluru. Within a few seconds the box
lists their place's jobs and, under the full list, prints a count, a pager and one link:
**"See all jobs for “dev”"**. They click it because they want everything that matched. It opens
a list that says **"324 jobs match this search"** — a seventh of the 11,800 the page they just
left counted, with 7 pages where the pager they left showed 236. Neither page is wrong on its
own; the link's promise is.

## What is live today (verified 21 Dec 2026, signed out, 1280, web + API)

| Read | Answer |
|---|---|
| `/explore?q=dev` (place Bengaluru) | count line "324 in Bengaluru · 11,800 across all locations"; "Updated 47 min ago"; list heading "Matching jobs in Bengaluru"; pager "1 2 3 … 236 Next"; then the link "See all jobs for “dev”" → `/jobs?q=dev&location=Bengaluru` |
| `/jobs?q=dev&location=Bengaluru` (the link's destination) | "324 jobs match this search"; pages 1–7; Location filter Bengaluru; work-mode facets sum to 324 (On-site 275, Hybrid 47, Remote 2) |
| `GET /api/jobs/results?q=dev&loc=Bengaluru&offset=0` | `total` 11,800, `locationTotal` 324 — the rank-only read the box's pager uses |
| `GET /api/jobs/results?q=dev&location=Bengaluru&offset=0` | `total` 324 — the strict filter read the link's destination uses |
| `GET /api/search?q=dev` | 20 jobs, seven keys, no `total` |
| `GET /api/search?q=dev&loc=Bengaluru&locationDetails=1&locDefault=1&offset=0` | `total` 11,800, `locationTotal` 324, `nextOffset` 20 |

Code read (main `34380dbad`):

- `client/src/pages/explore/UniversalSearchResults.tsx:116-158` builds `seeAll` for a job-title
  answer as `/jobs?q=<rankedQuery>&location=<alertLocation>` — an explicit **place filter**;
  `:162` renders the label "See all jobs for “<namedLabel>”", which names no place and no count.
- `client/src/pages/explore/SearchJobsPaged.tsx:63-70` reads `/api/jobs/results` with `loc` only
  (rank, no filter); `:116` prints "N in <place> · M across all locations"; `:125` pages on
  `data.total` (11,800 → 236 pages). So the list above the link is worldwide-ranked and the link
  below it is place-filtered.
- `/jobs` reads no `loc` parameter at all (`client/src/pages/jobs/JobsResultsPage.tsx`), so a link
  cannot ask it to rank rather than filter today.

The board's record of this family: D-728 and D-759 recorded count/place mismatches on `/explore`
answers; `EXPLORE-paged-location-copy` (todo) owns the paged list's no-match sentence;
`SEARCH-api-paging` (D-748, row state tracked by D-986) owns `/api/search` paging. None owns the
link's label.

## The fix (this row)

The link names the set it opens. Nothing else changes — not the href, not the filter, not the
counts:

- With a ranked place (what the box has today whenever a location applies), the label reads
  **"See all 324 jobs for “dev” in Bengaluru"**: `locationTotal` from the same answer the count
  line reads, which is exactly what the destination page prints.
- With no place, **"See all 11,800 jobs for “dev”"** (`total`).
- When the answer carries no `total`/`locationTotal` (older API, offline retry), the label falls
  back to **"See all jobs for “dev”"** — no number, no place, never an invented count and never
  "all" over a filtered destination.
- Singular and plural follow the count ("See all 1 job for “dev” in Bengaluru").
- Every number is printed from a real answer, never estimated, rounded or extrapolated
  (D-086/D-087).

The box's own answer has no `total` today because it sends no `offset`. Two acceptable ways to
get one, and the label must never claim a count it does not have:

1. send `offset=0` with the box's first page — the route already answers `total`,
   `locationTotal` and `nextOffset` opt-in (`shared/search.ts:25-33,136-137`, D-748); or
2. keep the request as it is and read the count the paged list below already loaded
   (`SearchJobsPaged` holds the same answer), falling back to the numberless label until it is
   there.

Whichever the building session picks, the href stays byte-identical and the paged list's own
request is not duplicated.

### Out of scope (row `SEARCH-see-all-same-list`, P3, awaiting its packet)

Making the box's link open the same worldwide-ranked list the pager shows (`/jobs?q=…`, place
ranked first, no place filter) so both surfaces read one number. That needs a ruling first:
D-441 says a place is listed first, while the `/jobs` Location box is a strict filter, so which
one the search box's place is must be decided before `/jobs` reads `loc`.

## 10/10 precheck (D-437)

- **Any seeker, any device, any entry:** the label is one line at 320, 390, 1280 and 1920; its
  accessible name carries the count and the place; the link's target, tap height (`min-h-11`) and
  keyboard path are unchanged; a translated string keeps the place as data, not as glued words.
- **Truth:** the number equals the destination's own count for the same words and place; when it
  is unknown the label says no number; "all" never stands over a filtered list.
- **Empty and error:** a zero-match answer shows no link (today's rule); a failed paged read keeps
  the fallback and the numberless label; offline keeps today's offline line.
- **Agents (D-443):** `llms.txt` already documents `total`/`locationTotal` with `offset`; no new
  endpoint, field or claim.
- **No new cost or risk:** no schema, migration, route, filter, ranking-order, switch, key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first tests in `client/src/pages/explore/universalSearch.test.tsx` (or wherever `seeAll` is
  pinned): the label carries the count and the place with `locationTotal`; the count alone with
  `total`; no number with neither; "1 job" in the singular; the href identical in all four cases.
- `pnpm check`, the design-token audit, migration lint, deploy-trigger check, `pnpm build`, and the
  universal-search, explore and jobs suites pass; required CI green on the exact head (D-082).
- Live after deploy: `/explore?q=dev` (place Bengaluru) prints "See all 324 jobs for “dev” in
  Bengaluru" and the link still opens a page that says "324 jobs match this search".
- `Gauge: intent 2 · win 1 · trust 2 · return 1 = 6/8` at the row's start: the count shows the
  catalog's real scale (win) and stops a promise breaking (trust); it is not itself a new reason
  to return.

## Sources

- Live 21 Dec 2026: `/explore?q=dev` and `/jobs?q=dev&location=Bengaluru` read signed out at
  1280; `GET /api/jobs/results?q=dev&loc=Bengaluru&offset=0` (total 11,800, locationTotal 324) and
  `…&location=Bengaluru&offset=0` (total 324); `GET /api/search?q=dev` (no total) and
  `?q=dev&offset=0` (total 11,800, nextOffset 20).
- `client/src/pages/explore/UniversalSearchResults.tsx:116-162`;
  `client/src/pages/explore/SearchJobsPaged.tsx:63-70,116,125`;
  `client/src/pages/jobs/JobsResultsPage.tsx`; `shared/search.ts:25-33,136-137,146-159`;
  `server/jobExplorerStore.ts:244-262`; `client/public/llms.txt:51-54`.
- D-1020, D-441, D-503, D-153, D-437, D-434, D-200, D-085; related rows
  `EXPLORE-paged-location-copy`, `SEARCH-api-paging` (D-748, D-986), `SEARCH-location-total`
  (D-788).

## Status

- SEARCH-see-all-count: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-21 — branch agent/queue/search-see-all-count — built: `client/src/pages/explore/UniversalSearchResults.tsx` reads the paged list's own cached answer (`SearchJobsPaged` query key via `useQuery` with `enabled: false`, no second request) and labels the link "See all 324 jobs for “dev” in Bengaluru" with `locationTotal` and the ranked place, "See all 11,800 jobs for “dev”" with `total` when there is no place, "See all 1 job …" in the singular, and the numberless "See all jobs for “dev”" when the answer carries no count (never `total` over a place-filtered destination); the href, place filter, counts, pager and paged list request are unchanged; red-first tests in `client/src/pages/explore/universalSearch.test.tsx` (place+locationTotal, total only, neither, singular; existing paged tests updated to the counted labels); universalSearch + SearchJobsPaged + companySearch + explore + discovery suites 295 tests pass, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass.
