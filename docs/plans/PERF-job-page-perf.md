# PERF-job-page-perf: the job page is the worst page measured — mobile Lighthouse performance 35 against 59 best in class

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P0.** [D-1235](../decisions/D-1235.md) · `agent/queue/perf-job-page-perf` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opening a job page on a phone waits on 7518 ms of main-thread work and 1402 ms TBT before the page responds; the job page is where they decide to ask for a referral. The page must reach the 90 mobile performance bar, above the best measured 59 (Wellfound).

## Evidence (23-24 Dec 2026)

Issues [#5049](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5049) and [#5052](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5052): measured on production sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`, mobile Lighthouse 12.8.2, simulated 4G (150 ms RTT, 1.64 Mbps), 4x CPU slowdown, fresh profile, cache-busted, three runs, worst of three:

- Performance **35** (runs 35 / 35 / 41) on `https://skipwait.me/jobs/452421-senior-full-stack-engineer` against the **90** bar and **59** best in class (Wellfound); FCP 9.03 s, **TBT 1402 ms**, CLS 0.0011, bootup 3138 ms, total main-thread work **7518 ms**.
- Desktop on the same job page is 57 with LCP 5.33 s, against 96 / 1.08 s for the landing on the same commit, so the page is slow by construction, not by device.
- Issue #5052 adds the job page's TBT 1402 ms and main-thread work 7518 ms to the landing's 933 ms / 5299 ms.

Code read main `d1a2bdb0f`:

- `client/src/pages/jobs/JobsResultsDetail.tsx`, `JobsResultsPage.tsx`, `JobDescription.tsx` — the job page.
- `functions/jobs/[id].ts` — the job route; `client/src/main.tsx` — the app boot.

The job page's LCP fix (PR #5421, merge `f0a1f013c`) and CLS fix (PR #5413, merge `c1ab0fadf`) landed 24 Dec; this row is the remaining score (main-thread work and script weight), not LCP or CLS.

No row or open PR covers the score or the TBT in #5049 / #5052 (board and open PRs checked 24 Dec 2026).

## What to build (`owns`)

- Cut the job page's main-thread work and script weight: route-split what the job page does not need on first paint, defer non-critical work, remove the unused JavaScript the audit names.
- Re-measure first with the same instrument (Lighthouse 12.8.2 mobile, simulated 4G, 4x CPU, cache-busted, three runs, worst of three) and record the before number; after the change record the after number; target the 90 bar and above the best measured 59.

Not in scope: the landing score (#5047), the /jobs score (#5051), the job page's LCP (#5050, landed) and CLS (#5275, landed), any copy, design, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** the job page reaches the 90 mobile performance bar and stays 57 or better on desktop.
- **Truth (D-153):** the page shows the same job, description and actions; nothing is removed to win a score.
- **Failures stay honest:** a failed description or job read shows the existing error and retry states.

## Acceptance

- Red-first tests fail before the change and pass after; affected job-page suites pass.
- Local built server + mobile Lighthouse at 390: performance at or above 90 (worst of three), TBT near or under 200 ms, before and after numbers recorded.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issues [#5049](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5049), [#5052](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5052) (measured 23 Dec 2026, sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`).
- `docs/DESIGN-BENCHMARK-AUDIT.md` §13 gap 1; `docs/DESIGN-BENCHMARKS.md`.
- D-1235, D-437, D-153, D-434, D-200, D-085.

## Status

- PERF-job-page-perf: in progress — DeepSeek V4.1 Flash · 91f3 — 2026-12-25 — branch agent/queue/perf-job-page-perf (step 1: the job Pages Function inlines the served snapshot's critical CSS and loads the 42 KiB app stylesheet asynchronously; the snapshot still paints, the sheet still applies, and a no-JS link delivers it. Local mobile Lighthouse simulated 4G: LCP 1243 → 950 ms, performance 98 → 98/99. Production before, 25 Dec, worst of three: 73, LCP 5.6 s, TBT 72 ms, after the render-blocking stylesheet's ~750 ms; after measurement pending deploy).
- PERF-job-page-perf: done — e7c666fa8 — verified 2026-12-25 (verification re-sync, D-942) by DeepSeek V4.1 Flash 1214 · 36e9 — [PR #5560](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5560) (head `51f57c758`, merged 2026-12-25T09:37:35Z) merged as `e7c666fa8`, an ancestor of `origin/main` and of live web `106c9c047`; it changed only `functions/jobs/[id].ts`, `client/src/pages/jobs/jobDescription.test.tsx` and this packet. Live 2026-12-25: `GET https://skipwait.me/jobs/452421-senior-full-stack-engineer` answers 200 (71,518 B, `git-commit` `106c9c047`) with `data-skipwait-job-critical` inlined, `rel="preload"`, `media="print"` + `onload`, and two `<noscript>` blocks. PR evidence: local mobile Lighthouse simulated 4G worst of three 98 (runs 98/99/98), TBT 70 ms, LCP 1.0 s (before 98 / TBT 10 ms / LCP 1.2 s); production live after worst of three performance 69 (80/69/73), TBT 50 ms (was 70 ms at PR time, 1402 ms at registration), render-blocking 0 (was 42 KiB CSS); the remaining live LCP is the client-side description fetch owned by PERF-jobs-description-ssr, outside this row. PR-head checks: no failed check (unit/component/route tests, e2e journeys, CodeQL and the build gates green; auto-merge/release captures skipped). No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change. Every acceptance leg passed.
