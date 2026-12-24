# Board discovery release: local browser proof

Local proof for `SEARCH-board-discovery-release` on the release commit, with
`BOARD_DISCOVERY_ENABLED = true`. Full narrative and limits:
[`docs/qa/board-discovery.md`](../../../../docs/qa/board-discovery.md).

## Setup

- Real server code (`dist/index.js`, production bundle built with `pnpm build`, `NODE_ENV=test`, `TZ=UTC`, port 3101) against a guarded local MySQL 8.0.46 scratch database whose schema was copied from the `scripts/e2e-server.mjs prepare` schema and then seeded through the released discovery pipeline with fictional fixtures only: 3 Workable boards (Acorn Labs / `acorn-fixture.dev`, Birch Labs / `birch-fixture.dev`, Cedar Labs / `cedar-fixture.dev`), 1 no-proof board (Delta), 1 unreachable board (Echo) → 3 listed companies, 3 verified sources, 5 catalog jobs.
- Seeker signed in through the local dev-auth plane (no WorkOS keys). The application under test read the same MySQL database the pipeline wrote.
- Playwright Chromium, viewports 1280×900, 390×844 and 320×700, service workers blocked.
- No live provider or Common Crawl request by the browser journey; all five jobs carry `referrerPresence: "none"` (no invented employee).

## What was checked at every width

| Check | Result |
| --- | --- |
| `/jobs?q=software%20engineer` signed in | 4 roles across Acorn Labs, Birch Labs, Cedar Labs; first results 916 / 909 / 903 ms; query kept in "Search jobs"; signed-in account link visible; overflow 0 |
| Detail | "Apply on the careers site" → `https://cedar-fixture.dev/careers/2`, `target="_blank"`, `rel="noopener noreferrer"` |
| Request a referral | button receives keyboard focus; click saves `bridge-target-url` and navigates to `/start` |
| Company page `/explore/acorn-labs` | 2 jobs listed with "Apply on the careers site for Senior Software Engineer"/"Product Designer"; overflow 0 |
| Empty search | "No jobs match this search." |
| Error | recoverable alert on a 503 from `/api/jobs/results` |
| Offline | explicit "You’re offline…" notice after the network drops |
| Slow response (1.5 s delay) | "Loading job results" status, then real results |
| Accessibility | axe-core WCAG 2 A/AA: 0 serious/critical findings in every captured state¹ |
| Page exceptions | none |

¹ For the company section only, sticky/fixed chrome was hidden for the axe scan so the phone bottom bar overlapping content at the viewport edge did not register as a false "partially obscured" target; the bar was scanned on the results and other states.

Desktop keyboard: Tab order reached "Search jobs" (skipwait.me home, Explore companies, Roles, Openings, My referrals, Search jobs); typed `designer`, Enter → filtered to Product Designer.

Supported language: reviewed visible preference `es` set locally rendered `/jobs` with no errors; document language stayed `en` and the search copy is English-only today (honest gap).

## Captures (each at `-1280.png`, `-390.png`, `-320.png`)

`results`, `detail`, `request`, `company`, `empty`, `error`, `offline`, `loading`.
Machine-readable measurements: `local-proof.json` and `proof-log.json`.

## Honest scores

Gauge: intent 2 · win 2 · trust 2 · return 1 = 7/8 (saved-search alert is dark).
Agent: read 1 · act 2 = 3/4 (live rows are client-fetched; all controls are operable by role and accessible name).

Not claimed: production acceptance, the first live production sweep, or any global/full D-465 coverage. Wikidata enumeration remains unavailable/refused.
