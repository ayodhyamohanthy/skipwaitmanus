# PERF-job-page-description-lcp: the job page's mobile LCP is 12.75s because the description is fetched client-side

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P0.** [D-1214](../decisions/D-1214.md) · `agent/queue/perf-job-page-description-lcp` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens a job page on a phone and the page stays blank or shows only the shell while the description is fetched after the app mounts, so the largest text they came to read paints at 7-12.75s. The page must show the description from the served HTML and paint within the 2.5s bar (best in class 2.77s, LinkedIn).

## Evidence (23-24 Dec 2026)

Issue [#5050](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5050): measured on production sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`, 23 Dec 2026 20:33-20:34 IST. Lighthouse 12.8.2, mobile form factor, simulated 4G (150ms RTT, 1.64Mbps), 4x CPU, fresh Chrome profile, random cache-bust query param, three runs of `https://skipwait.me/jobs/452421-senior-full-stack-engineer`:

- LCP **12.27s, 12.75s, 7.10s** (worst 12.75s) against the 2.5s bar and best in class **2.77s (LinkedIn)**.
- LCP element: the description body `p.mt-2.whitespace-pre-wrap`, TTFB 752ms, render delay 6278ms.
- It is not in the served HTML: it arrives from `/api/jobs/452421/description` (3.5KiB, finished at 4.7s), on the same load as `/api/jobs/results` (41KiB, 4.2-6.6s) and `/api/wall/job-markers` (861 bytes, 4.6s).
- Two of the three worst runs land at 12.27s and 12.75s, where the `html.sw-boot #root{visibility:hidden}` gate gives up and the 12s `window.__swReveal` fallback fires.

Code read main `963b654d7`:

- `functions/jobs/[id].ts` `jobPageMarkup` renders the snapshot with only the stored snippet (`jobPageSnippet`, ≤400 chars) inside `<section aria-labelledby="job-description">`; `renderJobPage` injects it into `<div id="root">` and serves `cache-control: public, max-age=300`.
- `client/src/pages/jobs/JobsResultsDetail.tsx:33` renders the summary paragraph (`job.snippet`) and `JobDescription` below it.
- `client/src/pages/jobs/JobDescription.tsx:16` fetches `/api/jobs/:id/description` client-side and shows "Loading the full description from …" until it answers.
- `client/index.html:66,142` hides `#root` until reveal and falls back at 12s.
- `server/jobDescriptionRoutes.ts` serves `GET /api/jobs/:id/description` (`JOB_FULL_DESCRIPTION_ENABLED = true`), with the strict `jobDescriptionResponseSchema` in `shared/jobDescription.ts`.

Open PR #5092 covers only the `/api/wall/job-markers` read (#5054); open PR #4909 covers only the `/jobs` list LCP (#4817); D-1213 (`JOBS-page-cls`) covers the job page's CLS (#5275), not its LCP. No row or PR covers the description's client-side fetch.

## What to build (`owns`)

- **`functions/jobs/[id].ts`**: server-render the full description into the served job page HTML alongside the job read (the same `/api/jobs/:id/description` answer, bounded and escaped as text nodes, never raw HTML), so the description paragraph is in the initial HTML and is the LCP element. Keep the snippet as the fallback when the description is unavailable, switched off, over cap or the read fails; a description failure must never break the page or invent text. Keep the existing title, canonical, share tags, JobPosting data and cache headers.
- **`client/src/pages/jobs/JobDescription.tsx`** and **`client/src/pages/jobs/JobsResultsDetail.tsx`**: render the description from the server-provided data on first paint (for example a preloaded JSON block or the snapshot text) instead of showing a loading line while `/api/jobs/:id/description` is fetched; keep the unavailable/error/retry states and the "From <company>'s careers site · updated <time>" line. The React mount must not remove the description text from the page.
- **`client/src/pages/jobs/JobsResultsPage.tsx`** (only if the preload needs to reach the detail panel): pass the preloaded description to the selected job without changing the list query or filters.
- **`shared/jobDescription.ts`** (only if a preload schema is needed): keep the existing response schema and switch unchanged.
- **`scripts/jobPageFunction.test.ts`** (red first): the served HTML for a job with an available description contains the description blocks as escaped text inside the description section; an unavailable/absent/failed description keeps the snippet and no invented text; a hostile description string never becomes markup.
- **`client/src/pages/jobs/jobDescription.test.tsx`** (red first): the detail renders the description on first paint from the preloaded data with no loading line; unavailable, error and retry states still work; the previous job's description never shows after a selection change.
- **This packet**, **`docs/plans/tasks/1445-PERF-job-page-description-lcp.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: the `/api/wall/job-markers` read (open PR #5092, #5054), the `/jobs` list LCP (open PR #4909, #4817), the job page CLS (D-1213, #5275), the 12s reveal gate itself, and any change to stored description content, switches, prices, money, login, identity, privacy, legal text or routes.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** the job page shows the description from the served HTML and paints within the 2.5s bar; the loading line is gone on first paint; unavailable and error states stay honest.
- **Truth (D-153):** the description is the same stored posting text the route already serves, escaped as text; no invented content and no claim that the posting is still open.
- **Privacy and safety:** provider text is drawn as text nodes only; no raw HTML from the posting enters the page; no new data, cookie, switch or dependency.
- **Failures stay honest:** a description read failure keeps the snippet and the posting link; the page never breaks.

## Acceptance

- Red-first `scripts/jobPageFunction.test.ts` and `client/src/pages/jobs/jobDescription.test.tsx` fail before the change and pass after; affected job-page and description suites pass.
- Local built server + seeded MySQL, Lighthouse mobile Slow 4G, three cache-busted runs of a seeded job page: worst LCP ≤ 2.5s (target: the 2.77s best in class or better), the LCP element is in the served HTML, and the 12s `__swReveal` fallback is not what paints the page.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue [#5050](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5050) (measured 23 Dec 2026, production sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`).
- `functions/jobs/[id].ts` (`jobPageMarkup`, `renderJobPage`); `client/src/pages/jobs/JobsResultsDetail.tsx:33`; `client/src/pages/jobs/JobDescription.tsx:16,92`; `client/src/pages/jobs/JobsResultsPage.tsx:316`; `client/index.html:66,142`; `server/jobDescriptionRoutes.ts:20-80`; `shared/jobDescription.ts:6,61`; `scripts/jobPageFunction.test.ts`; `client/src/pages/jobs/jobDescription.test.tsx`.
- D-1214, D-1213, D-437, D-153, D-434, D-200, D-085.

## Status

- PERF-job-page-description-lcp: todo — registered by the D-1214 CEO review (docs only); no build yet.
- PERF-job-page-description-lcp: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — branch agent/queue/perf-job-page-description-lcp
- PERF-job-page-description-lcp: built — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — branch `agent/queue/perf-job-page-description-lcp` — `functions/jobs/[id].ts` reads the description in parallel with the job (2 s bounded, best-effort; a failure keeps the snippet and never breaks the page) and renders the blocks as escaped text nodes with the React goal classes into the served snapshot, plus `data-skipwait-job-page` / `data-skipwait-job-description` JSON preloads; `client/src/pages/jobs/jobPagePreload.ts` validates them with the shared schemas; `JobDescription.tsx` uses the preloaded description as `initialData` (no loading line, no fetch); `JobsResultsPage.tsx` uses the preloaded job for the selected role and renders the detail before the list read answers. Red-first: 6 tests failed before (3 server, 3 client), then 123/123 pass across `scripts/jobPageFunction.test.ts`, `jobDescription.test.tsx`, `JobsResultsPage.test.tsx`; 274/274 across 6 job suites; `pnpm check` and `pnpm build` pass. Local built harness (Pages Function + built assets + local API/MySQL, seeded Stripe Greenhouse job 214): served HTML contains the description blocks and both preloads; CDP Slow 4G + 4x CPU at 390, three cache-busted runs: LCP 3640/3528/3544 ms with the LCP element the description paragraph (was 12.75 s client-fetched); Lighthouse re-measure and deploy pending.

## Measurement protocol (owner, 26 Dec 2026)

This row's numbers are only comparable when they come as a distribution. Five Lighthouse 12.8.2 mobile runs on one unchanged build, same URL cache-busted per run, gave LCP 3,952-6,054 ms and performance 54-71 on identical bytes - a spread wide enough that a best and a worst cannot tell a fix from noise.

So, for every change on this row:

- **N runs per build, same preset, same URL pattern, one build.** Five is the minimum that showed the spread.
- **Report the median, not a best and a worst.** Beside it, report the observed LCP minus observed FCP gap and the total blocking time for the same runs.
- **A fix counts only if it moves the median and the gap together.** A better worst run alone is noise.

Why the gap: on that build the LCP element is the description paragraph in every run, observed FCP stays 658-1,123 ms while observed LCP swings 809-3,687 ms, and the runs with the later LCP are the ones with the highest style/layout (962-1,011 ms against 698-792) and the highest TBT. The paragraph's paint waits behind style and script work, so the gap is the number that moves when main-thread work falls.

Baseline on the build served at 16:48 IST, 26 Dec 2026, five runs of /jobs/452421-senior-full-stack-engineer:

| run | perf | LCP (sim) | observed FCP | observed LCP | TBT | styleLayout |
|---|---|---|---|---|---|---|
| 1 | 61 | 4,343 | 696 | 809 | 716 | 774 |
| 2 | 68 | 4,181 | 1,123 | 1,123 | 401 | 792 |
| 3 | 71 | 3,952 | 658 | 809 | 541 | 698 |
| 5 | 54 | 6,054 | 757 | 1,679 | 823 | 1,011 |
| 6 | 56 | 5,921 | 669 | 3,687 | 839 | 962 |

Two levers the numbers point at, in this order: the inline @property prelude (25,401 of the page's 26,792 inline CSS bytes, in the style bucket that scales with the gap) and script evaluation (~2.2 s in every run). The request count (~120 requests, ~690 KB) is a third, separate change.
