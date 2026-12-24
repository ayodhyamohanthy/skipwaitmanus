# BUG #4987: `/jobs` slow-4G LCP over 4000 ms when the streamed answer has no snapshot (Refs #4987)

## Reported

Signed-in Live QA `network-public` measured `/jobs` at 390px with **LCP 4204 ms** (budget 4000 ms)
on release API `597bd396` / web `9419cc7d` ([run 51295301206](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51295301206)).
Later runs repeated it: 4184 ms (run 51349820955), 4260 ms (run 51372572765) and 4324 ms
(run 51442493831, API `2cd4eca1` / web `ddc46007`). The 4324 ms run's capture shows the React
heading and skeleton rows, with commit usable 4314 ms.

## Reproduction (live, before fix)

Six fresh 390 × 844 contexts on live `https://skipwait.me/jobs` with the live-QA slow-4G throttle
(`scripts/liveQaNetwork.mjs`: 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache off,
service workers blocked) and the live-QA selector
`form[role="search"] button[type="submit"], [data-g-primary="true"]`:

| Run | Document | LCP (ms) | LCP element | Commit (ms) |
| --- | --- | --- | --- | --- |
| 1 | 22,808 B shell only (no snapshot, no seed) | **4540** | React H1 | 4539 |
| 2 | 320,292 B list + 2 seeds | 3068 | server-rendered LI | 4708 |
| 3 | 319,891 B list + 2 seeds | 2824 | server-rendered LI | 4555 |
| 4 | 319,891 B list + 2 seeds | 3376 | server-rendered LI | 4929 |
| 5 | 319,891 B list + 2 seeds | 2876 | server-rendered LI | 4575 |
| 6 | 319,891 B list + 2 seeds | 3124 | server-rendered LI | 4830 |

The live `/jobs` response varies between a full list + two seeds, a shell-only document and a
partial document carrying only the ranked seed (156 KB, no snapshot). The shell-only and partial
documents have an empty `#root`, so the first large paint is the React H1 at ~4.0–4.6 s.

## Cause

- `functions/jobs/index.ts` streams the shell head, then waits at most `STREAMED_LIST_WAIT_MS`
  (2000 ms) for the plain and country-ranked `/api/jobs/results` reads. A cold API read (~2.2 s)
  loses that race, so the stream closes with an empty `#root` (shell-only) or only the ranked seed
  (partial), with no server-rendered snapshot.
- `shared/jobsListPageHtml.ts` `renderJobsListStream` put the 276 KB seed JSON before the shell
  tail's early-reveal script. When the script ran just before the boot 2.5 s failsafe, it set
  `__swSnapshotEarly` (suppressing the failsafe) and waited for fonts up to 1.8 s, revealing at
  ~4.2–4.6 s.
- `scripts/prerender-public-pages.tsx` wrote `jobs-shell.html` from `routeTemplates.get("/jobs")`
  without `withBrandFontPreloads`, so the streamed `/jobs` page lacked the four Instrument Sans
  preloads that `jobs.html` and the route shells carry. The early-reveal script's font wait ran to
  its 1.8 s cap (the 700 weight loads at ~3.9–4.1 s).

## Fix

- `shared/jobsListPageHtml.ts`: added `JOBS_LIST_STATIC_SNAPSHOT` (the static H1/P + links, the same
  copy as the prerendered `/jobs` snapshot, never live data). `renderJobsListStream` and
  `renderJobsListPage` inject it into `#root` when the API answer is missing; `renderJobsListStream`
  inserts the seed before `</body>` (after the early-reveal script), matching `renderJobsListPage`.
- `scripts/prerender-public-pages.tsx`: `jobs-shell.html` now gets `withBrandFontPreloads` (the four
  Instrument Sans latin weights), and the `/jobs` snapshot reuses `JOBS_LIST_STATIC_SNAPSHOT`.
- `client/index.html`: the `/jobs` snapshot's font wait is capped at the 2.5 s navigation deadline
  (`Math.max(0, 2500 - bootNow())`) instead of 1.8 s from script start; other snapshots keep 1.8 s.

## Local A/B (live origin assets, 390 × 844, `throttleSlow4G`)

The live `/jobs` HTML was captured from `https://skipwait.me` and modified in the harness; all
assets (entry, CSS, fonts, route chunks) were fetched from the live origin through the throttle.
Five or six fresh contexts per variant:

| Variant | LCP (ms) | LCP element | Result |
| --- | --- | --- | --- |
| before, shell-only | 4048, 4112, 4172, 4208, 4212 | H1 | 5/5 RED |
| before, full list (old order) | 2616, 2816, 2940, 3004, 3112 | P / LI | 5/5 GREEN |
| after, shell + static + preloads (no cap) | 2600, 2628, 2692, 3012, **4212** | P / H1 | 4/5 GREEN |
| after, partial + static + seed after tail + preloads | 2596, 2716, 2748, 2988, 3252 | P | 5/5 GREEN |
| after, full + seed after tail + preloads | 2688, 2708, 2716, 2880, 2944 | P | 5/5 GREEN |
| after, shell + static + preloads + 2.5 s cap | 2508, 2508, 2632, 2672, 2724, 3064 | P | 6/6 GREEN |
| after, partial + static + seed after tail + preloads + cap | 2512, 2636, 2972, 2996, 3064, 3080 | P | 6/6 GREEN |
| after, full + seed after tail + preloads + cap | 2600, 2608, 2712, 2904, 3012, 3356 | P / LI | 6/6 GREEN |

The production build (`pnpm build`) emits `dist/public/jobs-shell.html` with the four
`instrument-sans-latin-{400,500,600,700}` preload links and no landing font preloads; the built
streamed HTML carries the static snapshot and the seed after the early-reveal script.

## Tests

- Red-first: `shared/jobsListPageHtml.test.ts` (static snapshot in the streamed and full render
  when the answer is missing; ranked-only seed after the early-reveal script),
  `scripts/jobsListPageFunction.test.ts` (stalled plain read closes with the static snapshot and
  the ranked seed after the early-reveal script; D-925 closed stream keeps the snapshot) and
  `scripts/prerenderOutput.test.ts` (`jobs-shell.html` carries the four brand font preloads; the
  `/jobs` snapshot font wait is capped at the 2.5 s navigation deadline) failed before the change.
- Focused: `shared/jobsListPageHtml.test.ts`, `scripts/jobsListPageFunction.test.ts`,
  `scripts/prerenderOutput.test.ts`, `scripts/routePreload.test.ts`,
  `client/src/pages/jobs/jobsPageSeed.test.tsx`, `client/src/pages/jobs/JobsResultsLayout.test.tsx`,
  `client/src/components/goal/firstVisitBoot.test.ts`,
  `client/src/components/goal/firstVisitSpeedA11y.test.tsx` — 8 files, 195 tests passed.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass.

## Unverified

Required CI, merge, deploy and a matching signed-in Live QA `network-public` run at 390 on a web
release containing this change showing `/jobs` LCP at or below 4000 ms. The QA filer closes #4987
on that passing run (D-409).
