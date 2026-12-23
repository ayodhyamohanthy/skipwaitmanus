# PERF-explore-company-lcp

**Row:** ROADMAP · **Tier:** 2 · **Lane:** perf-explore-company-lcp · **Synced to:** D-925 · **Refs:** #3632 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409)

## Why

Signed-in live QA as the demo `network-public` at 390px slow-4G measured the company door `/explore/wipro` at document 200, LCP 2,752 ms (inside the 4,000 ms budget) and **commit usable 5,613 ms > 5,000 ms** on release API `47fb0d20` / web `cb156940` (run 50625460050, 20 Dec 2026 12:33 UTC; issue #3632). The previous measured run 50448562678 (19 Dec 05:23 UTC, web `cf8a4695`) had `/explore/wipro` green (LCP 2,524 / commit 4,409 ms), and an earlier bug #2879 fixed a 5,204 ms LCP on the same page (lazy ask drawer, boot failsafe).

The page is the company SEO door (`/explore/:slug`, `client/src/pages/ExploreCompany.tsx`), rendered from the container document through `src/companySeoEdge.ts` and `functions/explore/[slug].ts`, with its own preload graph from `scripts/companyPagePreloads.ts`. Its live 390 HTML preloads 30 module chunks (including a 45,895-byte `ExploreCompany-*.js`) on top of the shared 1,173,685-byte (365,275 B brotli) `index-*.js`, 184,010-byte CSS and fonts. No open queue row or pull request covers this surface: `PERF-explore-lcp` changed `/explore` (passing at 2,228 / 4,774 ms), and the `BUG-3632` row only fixed the QA runner's unreadable-release cascade (PR #3643); the budget failure remains open.

## What

- Reproduce at 390 on a production build with the live-QA slow-4G profile (150 ms latency, 200,000 B/s down, 4× CPU, service workers blocked) against a company page with the same shell (e.g. `/explore/wipro` and a company with open jobs), recording the LCP element, the commit-usable primary action and the waterfall (document TTFB, entry JS, CSS, preload chunks, API reads). Keep method and numbers in `docs/qa/perf-explore-company-lcp.md`.
- Make the smallest measured change that brings both budgets inside — LCP at or below 4000 ms and the primary action usable at or below 5000 ms on `/explore/<slug>` — without changing what a seeker or employer sees. Candidate paths only if measured: the company preload graph in `scripts/companyPagePreloads.ts`, the company shell in `functions/explore/[slug].ts` or `src/companySeoEdge.ts`, or the page's first paint in `client/src/pages/ExploreCompany.tsx`. If it needs a new dependency or a paid service, stop and report.
- Keep every read-only company fact, canonical URL, title, meta, JSON-LD, `cache-control`, layout, copy, door entry and keyboard/screen-reader behavior unchanged. Every other route graph stays unchanged.
- Cover the change with red-first tests in `scripts/companyPagePreloads.test.ts`, `scripts/companyPageFunction.test.ts`, `server/companySeoEdge.test.ts` or the existing `client/src/pages/exploreCompany.*.test.tsx` files. No new dependency, environment key, service, price, schema or switch.

## Owns

`scripts/companyPagePreloads.ts`, `scripts/companyPagePreloads.test.ts`, `scripts/companyPageFunction.test.ts`, `functions/explore/[slug].ts`, `src/companySeoEdge.ts`, `server/companySeoEdge.test.ts`, `client/src/pages/ExploreCompany.tsx`, `client/src/pages/exploreCompany.*.test.tsx`, `docs/plans/PERF-explore-company-lcp.md`, `docs/qa/perf-explore-company-lcp.md`, `design/goal-ui/captures/perf-explore-company-lcp/**`, `docs/plans/assignments.json`

## Acceptance

- Local paired slow-4G A/B at 390 on a production build: LCP at or below 4000 ms and commit usable at or below 5000 ms on the company page, with no regression at 1280 and 390 and identical public facts and JSON-LD; method and numbers in `docs/qa/perf-explore-company-lcp.md`.
- Red-first preload/edge/page tests pass; `pnpm check`, design token audit, migration lint and deploy triggers pass; required CI green on the pull request head, merged with the latest main.
- After deploy, a signed-in live QA `network-public` run at 390 on a web release containing the merge shows `/explore/wipro` inside both budgets; the QA filer closes #3632 on that pass (D-409). Only that closure counts as live proof.

## Status

- PERF-explore-company-lcp: todo — GPT-6.3 Astra (Xingchi 2) · f3de — 23 Dec 2026 — [D-986 verification](../qa/perf-explore-company-lcp.md#d-986-verification-23-dec-2026): `/explore/wipro` passed at 15:44 UTC (HTTP 200, LCP 2,604 ms, action ready 4,270 ms). The QA filer closed #3632 6 h 26 min before #4195 merged as `0e4930cdc`. Only #4772 closed after the merge; D-925 acceptance remains unresolved.
- PERF-explore-company-lcp: verification re-sync — DeepSeek V4.1 Flash 1214 Free · 2304 — 23 Dec 2026 — Re-verified live against web/API `ddf5480ba` (both contain merge `0e4930cdc`): `/explore/wipro` HTTP 200, title/H1 “How to get a referral at Wipro”, canonical and two valid JSON-LD blocks unchanged. Latest valid post-merge QA sample remains run 51372572765 (web `21e3717c3` / API `c81901947`): LCP 2,604 ms, action ready 4,270 ms; only `/jobs` failed (#4987). Nine of ten post-merge Wipro samples met both budgets (median 2,964/4,270 ms, slowest 3,552/4,992 ms); the 503 had no usable action. Later workflow runs through 18:25 UTC skipped the `network` job, so no newer sample. #3632 closed pre-merge and #4772 (same D-409 key) closed post-merge; the filer reads only open issues, so the D-925 condition that the filer close #3632 on a post-merge pass remains unmet; row stays `todo`.
- Evidence (21 Dec 2026, merged main `9110c138a`, local production build, 390/1280 slow 4G): live `/explore/wipro` (`1bec87b3`) HTML TTFB 2.18–2.68 s and commit 6,366 ms; the edge fetched the company-seo document then the Pages Function's redundant company/jobs/opportunities render. Change: edge template read carries `x-skipwait-company-shell: 1`, `functions/explore/[slug].ts` answers it from `/app-shell` only (no API reads). Paired A/B 390: commit 5,077/4,081/4,135 → 4,475/3,742/3,746 ms, TTFB 1,464/521/566 → 909/162/162 ms; 1280 commit 4,161/4,105/4,142 → 3,772/3,751/3,755 ms; LCP 1,860–2,624 ms after; screenshots byte-identical; head/JSON-LD facts identical. Red-first tests 2 failed → 80/80 in 3 suites; check/token audit/migration lint/deploy triggers/build pass; full vitest 28,475 passed with 3 macOS-only harness failures (branchHygiene, syncClone, syncTidy; unrelated files). Details: `docs/qa/perf-explore-company-lcp.md`.
