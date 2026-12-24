# PERF-jobs-description-ssr: server-render the job description so the job page paints inside the 2.5 s budget

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L1.** [D-1217](../decisions/D-1217.md) · `agent/queue/perf-jobs-description-ssr` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens a job page on a phone and waits up to 12.75 s for the description to appear; two of three measured runs are blank until the 12 s reveal fallback fires. The job page is where the seeker decides to request a referral (D-438), and the description is the largest paint. Server-rendering the description into the served HTML lets the page paint its real content before React mounts.

## Reproduce the finding

23 Dec 2026, issue [#5050](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5050): Lighthouse 12.8.2, mobile form factor, simulated 4G (150 ms RTT, 1.64 Mbps), 4x CPU slowdown, fresh Chrome profile, random cache-bust query param, three runs on `https://skipwait.me/jobs/452421-senior-full-stack-engineer`, production `21e3717c3`:

| Run | LCP |
|---|---:|
| 1 | 12.27 s |
| 2 | 12.75 s |
| 3 | 7.10 s |

- The LCP element is the description body `p.mt-2.whitespace-pre-wrap`, with TTFB 752 ms and render delay 6,278 ms.
- It is not in the served HTML: it arrives from `GET /api/jobs/452421/description` (3.5 KiB, finished at 4.7 s under simulation), on the same load as `/api/jobs/results` (41 KiB, 4.2–6.6 s) and `/api/wall/job-markers` (861 B, 4.6 s).
- Two of the three worst runs land at 12.27 s and 12.75 s, where the `html.sw-boot #root{visibility:hidden}` gate gives up and the 12 s `window.__swReveal` fallback fires. When React is slow the page is effectively blank until that fallback.
- Do not close this on a JavaScript-off check: with JS off the page shell is already in the served HTML and a noscript rule flips `#root` visible, so that check passes today with no change. The distinguishing check is JS on, where nothing inside `#root` paints until React mounts.

Live 24 Dec 2026 (web `d77799d80`): `GET https://skipwait.me/jobs/452421-senior-full-stack-engineer` still serves the shell with `sw-boot`/`__swReveal` and no description text; `functions/jobs/[id].ts`, `client/src/pages/jobs/JobDescription.tsx` and `client/src/pages/jobs/JobsResultsDetail.tsx` are unchanged since `21e3717c3`. The description route is on (`JOB_FULL_DESCRIPTION_ENABLED = true`) and answers `state: "available"` for that job.

## What

- Measure the Pages Function's added latency before changing code: `functions/jobs/[id].ts` already reads the job facts from the API (`readPublicPageJson`); a second read of `/api/jobs/:id/description` must not push the HTML response past the budget. Record the before/after waterfall in `docs/qa/jobs-description-ssr.md`.
- Server-render the description blocks into the job page's initial HTML in `functions/jobs/[id].ts`, using the same public read the client makes (`/api/jobs/:id/description`, `jobDescriptionResponseSchema`), with the same fallback when it is unavailable (summary only, no error text in the HTML). The existing early-reveal script in `client/index.html` already paints a page's own prerendered snapshot (`__swSnapshotIsThisPage`, `hasContent`), so the description inside `#root` paints before React mounts.
- Keep the client component's loading, error and retry states and the summary unchanged; the client may hydrate over the server-rendered blocks or render the same blocks from the same response. No copy, layout, URL or keyboard/screen-reader change.
- Take `/api/wall/job-markers` off the critical path: PR #5092 (`agent/queue/PERF-jobs-marker-after-paint`, open) covers that part (#5054), so do not duplicate it; note the overlap in the packet.
- No new dependency, environment key, service, price, schema or switch. No copy or visual change.

## Owns

`functions/jobs/[id].ts`, `scripts/jobPageFunction.test.ts`, `client/src/pages/jobs/JobDescription.tsx`, `client/src/pages/jobs/jobDescription.test.tsx`, `client/src/pages/jobs/JobsResultsDetail.tsx`, `shared/jobDescription.ts`, `docs/plans/PERF-jobs-description-ssr.md`, `docs/qa/jobs-description-ssr.md`, `docs/plans/tasks/1444-PERF-jobs-description-ssr.json`, `docs/plans/assignments.json`

## Acceptance

- A before/after Lighthouse measurement on the same job (mobile 390, simulated 4G, 4x CPU, three cache-busted runs) with the LCP element named: worst-run LCP under 2.5 s and the description in the served HTML (JS on, not the JS-off check).
- The Pages Function's added latency measured and recorded; a description read failure falls back to the summary-only markup with no error text and no broken page.
- Red-first tests in `scripts/jobPageFunction.test.ts` (description blocks in the markup, unavailable fallback, escaping) and `client/src/pages/jobs/jobDescription.test.tsx` (loading/error/retry unchanged, no duplicate fetch when the server-rendered description is present).
- No regression on the job page at 1280 and 390: listing, filters, pagination, the ask drawer, the wall markers, keyboard and screen-reader behaviour unchanged.
- Required CI green on the pull request head, merged with the latest main.

**Rollback:** revert the Pages Function and client change; the description returns to the client fetch and the summary stays.

## Status

- PERF-jobs-description-ssr: todo — registered by CEO review (D-1217) — DeepSeek V4.1 Flash 1214 · 9427 — 2026-12-24 — no implementation yet.
