# EXPLORE-directory-chunk: the Find page directory in chunks, not a 520-row phone list

| Field | Value |
|---|---|
| Task / tier | `EXPLORE-directory-chunk` / Tier 2 |
| Lane / branch | `explore-directory-chunk` / `agent/queue/explore-directory-chunk` |
| Depends on | none |
| Checked | main `9d22b5960`, D-590 |

## Why

`/explore` (the Find page) is the primary discovery surface for a signed-out seeker, and the directory below its
search block renders every company from `GET /api/companies` in one `<ul aria-label="Companies">`. Measured on
live `https://skipwait.me/explore` (web `ed92ea1b242c638a6d62e3f12dfbb850ccecee94`, API ready) on 18 December
2026 with a clean Playwright profile:

- `GET /api/companies` answers 520 companies (74,491 bytes JSON).
- 390×844: document height 34,728 CSS px (41.2 viewport heights); the Companies list holds 520 rows and is
  33,280 px tall; the document has 3,406 DOM nodes; the `How it goes` heading sits at y=34,323 px, around
  forty screens down. First screen (search + location + Try chips) ends around y=1,200.
- 1280×900: document height 28,232 px; `How it goes` sits at y=27,765 px.
- 520 company links are in the tab order before the footer.

Every other long list on the product already chunks: `/jobs` shows 21 rows with a `Load more roles` button
(7,892 px at 390), and `/explore/:slug` company jobs and worldwide boards load 50 at a time with
`Load more jobs`. The Find directory is the one surface that paints all 520 rows at once, so the phone page is
41 screens tall and the informational `How it goes` section after it is effectively unreachable.

The static `/explore` HTML contains only 5 `/explore/...` links; the 520-row list is client-rendered from the
API and the company pages are listed in the sitemap, so chunking loses no crawler-discoverable link. No open
row or pull request covers the directory list size. D-414 (1) asks for one goal per screen on phones, and a
plan page with its Buy button almost two screens down was already filed as a 10/10 gap (#1760).

## What to build (`owns`)

- **`client/src/pages/Explore.tsx`**: render the filtered directory (`shown`) in chunks.
  - A pure chunk constant and helper in `findModel.ts` (below) drives the list; the first chunk shows
    24 rows. While `visibleCount(showing) < shown.length`, render one `GoalButton variant="outline"` with
    the label `Show more companies` (and a count-free accessible name) that reveals the next 24 rows; when
    all filtered companies are shown, the button is absent (no dead control, D-153).
  - The summary line (`goal-directory-summary`) stays the full filtered count (`520 companies`), never the
    visible chunk. Changing the query or the function filter resets the visible chunk to 24; clearing it
    returns to the alphabetical first chunk.
  - Keep every existing behaviour: `filterCompanies` order, `GoalCompanyRow` markup and drawer opening,
    `ul aria-label="Companies"`, the empty state, `Request a company`, the phone in-flow cookie notice
    placement, `CompanyDemandList`, `How it goes` and all links unchanged. Every company stays reachable by
    repeated clicks on the same button.
- **`client/src/pages/explore/findModel.ts`**: add `DIRECTORY_CHUNK_SIZE = 24` and a pure
  `visibleDirectoryChunk(companies, visibleCount)` helper (no React, no side effects).
- **`client/src/pages/explore/findModel.test.ts`**: unit cases for the chunk size, slicing, and a count
  smaller/larger than the list.
- **`client/src/pages/explore.test.tsx`**: keep every existing case unchanged (the 5-company stubs still
  show all 5 rows with no button); add red-first cases with a 60-company stub: first render shows 24 rows
  and the summary `60 companies`; clicking `Show more companies` shows 48 then 60 and removes the button;
  a query narrows the list and resets the chunk; a filter with 5 matches shows all 5 with no button;
  every company is reachable through repeated clicks.
- **`design/goal-ui/captures/explore-directory-chunk/`**: before/after 1280 and 390 captures with a
  committed fixture and a receipt measuring document height, row count, DOM nodes, `How it goes` position
  and horizontal overflow.
- **This packet** and **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. Open landed rows share `Explore.tsx`, `findModel.ts` and `explore.test.tsx`
(`PERF-explore-lcp`, `SEARCH-universal`, `LOC-typeahead`, `AUDIT-first-minute-polish`, `REACH-ui`,
`COPY-referral-words`, `FIRSTVISIT-job-link-company`); those are the permitted reported overlaps (D-309/D-314),
and whoever lands second merges main and keeps both changes.

## 10/10 precheck (D-437)

- **Seeker on a phone** opens Find, searches or browses the first 24 alphabetical companies, and reaches the
  rest in one tap per 24 with the real total still named; `How it goes`, `No referral is guaranteed.` and the
  footer are reachable within a few screens instead of forty.
- **Any entry path and audience:** 390×844, 1280×900 and 320×568; keyboard and screen-reader users keep the
  `Companies` list name, every row link name and the button's visible label; loading, error, empty, offline
  and search states are unchanged.
- **Truth and privacy:** the count line is the full filtered total, every row shown is a real API company,
  no sample data, and no new copy is added except the plain `Show more companies` label.
- **Failure stays honest:** a directory read error keeps the existing error state and retry; a short list
  shows no button.

## Acceptance

- Red-first `explore.test.tsx` and `findModel.test.ts` cases pass, plus the existing Explore, login-rule and
  goal-page suites; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build`
  pass; required CI green on the exact head merged with main.
- Captures and receipt show at 390×844 the default `/explore` document height under 5,000 CSS px (from
  34,728), 24 rows plus `Show more companies`, `How it goes` within the first 6,000 px, and zero horizontal
  overflow; at 1280×900 under 5,000 px (from 28,232); after clicks all 520 companies reachable and the
  button gone.
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528); live
  signed-out check on desktop and phone after deploy (D-547); no schema, migration, switch, env key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Sources

- Live `https://skipwait.me/explore` and `GET https://skipwait.me/api/companies` measured 18 Dec 2026 on web
  `ed92ea1b2`: 520 companies, 74,491-byte payload; 390×844 document 34,728 px, `<ul aria-label="Companies">`
  520 rows / 33,280 px, 3,406 DOM nodes, `How it goes` at y=34,323; 1280×900 document 28,232 px,
  `How it goes` at y=27,765; `/jobs` 390×844 7,892 px with 21 rows and `Load more roles`.
- `client/src/pages/Explore.tsx` (directory list in `directoryBody`), `client/src/pages/explore/findModel.ts`
  (`filterCompanies`, `directorySummary`), `client/src/pages/Explore.tsx` search/filter state, `client/src/pages/explore.test.tsx`.
- D-414 (phone app rules), D-437 (10/10 precheck), D-528 (10/10 evidence), D-153 (no dead controls),
  issue #1760 pattern.

## Status

- EXPLORE-directory-chunk: built — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · a69c —
  2026-12-18 — branch `agent/queue/explore-directory-chunk` — [PR #3357](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3357):
  `findModel.ts` `DIRECTORY_CHUNK_SIZE = 24` and pure `visibleDirectoryChunk`; `Explore.tsx` renders 24
  filtered rows at a time with one `Show more companies` outline button (gone when all rows show), the
  summary keeps the full filtered count and a query or function change resets the chunk. Red-first 5
  failed → 66/66 focused pass; captures at 1280/390 in `design/goal-ui/captures/explore-directory-chunk/`
  (390: 34,608 → 2,787 px, 520 → 24 rows, `How it goes` 34,203 → 2,382 px, 21 clicks → 520 rows; zero
  overflow/page errors); `pnpm check`, token audit, migration lint, deploy triggers and build pass; full
  Vitest 23,979 passed with 7 unrelated flakes (3 known macOS script flakes plus 4 load flakes; the two
  post-opportunity cases also fail on unmodified main); required CI and live check pending.
