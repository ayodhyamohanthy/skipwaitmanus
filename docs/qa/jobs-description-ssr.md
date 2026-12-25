# PERF-jobs-description-ssr: job page first paint, measured (D-1243, #5050)

25 Dec 2026, Claude Code · db76. Job `https://skipwait.me/jobs/452421-senior-full-stack-engineer` (Thought Machine, Senior Full Stack Engineer), production web `60a531f8b`.

## 1. Where the row started

- Issue #5050 (23 Dec, production `21e3717c3`): Lighthouse 12.8.2 mobile LCP **12.27 / 12.75 / 7.10 s**. The description was fetched client-side and the page stayed blank until the 12 s reveal fallback fired.
- PERF-job-page-description-lcp (D-1214, landed 24 Dec as `eba412404`) already server-renders the description blocks into `#root` and preloads the job and description JSON for first paint. D-1243's live note (web `d77799d80`) predates that landing.

## 2. Live after D-1214 (production `60a531f8b`, JS on)

Lighthouse 12.8.2, `--form-factor=mobile --throttling-method=simulate` (simulated 4G, 150 ms RTT, 1.6 Mbps, 4x CPU), headless Chromium, three cache-busted runs:

| Run | LCP | FCP | TBT | CLS |
|---|---:|---:|---:|---:|
| 1 | 3,509 ms | 3,432 ms | 711 ms | 0 |
| 2 | 3,465 ms | 3,465 ms | 519 ms | 0 |
| 3 | 3,412 ms | 3,412 ms | 552 ms | 0.0048 |

- The served HTML contains the description (`p.mt-2.whitespace-pre-wrap` with the posting's first paragraph) and both JSON preloads. LCP is that paragraph, painted from the served HTML, not from the 12 s fallback.
- Applied throttling instead of simulation (Playwright + CDP: 150 ms latency, 1.6 Mbps, 4x CPU, 390x844, three runs): **LCP 2,792 / 2,368 / 2,420 ms**, same element.
- **Worst-run simulated LCP 3.51 s still misses the 2.5 s bar** (section 4).

## 3. This change: serve the job page in the jobs shell

`functions/jobs/[id].ts` read `/app-shell`, the generic shell. It has two problems on a job page:

- **Wrong module graph.** It preloads the company-page graph (65 module preloads, including `ExploreCompany`). A job page mounts `JobPathRedirect` → `JobExplorer` → `JobsResultsPage`, so those chunks arrived one round trip after another once the entry had run.
- **No font preloads.** It has none of the four Instrument Sans font preloads that every other prerendered page carries (PERF-prerender-remount-lcp, Refs #4987). The job snapshot's reveal waits for those weights, so they were requested only after the render-blocking stylesheet arrived (Lighthouse waterfall: CSS ends at 847 ms, the font requests start at 878–917 ms).

`/jobs-shell` (Refs #3528) is the same pristine template with the `/jobs` graph (JobExplorer, JobsResultsPage) and the four font preloads. The two shells differ only in those `<head>` links.

A/B harness:

- Each variant is rendered by `renderJobPage` from the live job and description JSON.
- It is served over local HTTP/2 with Brotli, like production.
- Every other request is proxied to production, cached after a warm-up, so the shell is the only difference.
- 390x844, three alternating runs per variant.

**Applied throttling** (150 ms, 1.6 Mbps, 4x CPU). "Usable" is when React replaces the server-rendered snapshot with the interactive page.

| Variant | LCP | Usable |
|---|---|---|
| `app-shell` (before) | 2,204 / 2,212 / 2,212 ms | 4,151 / 4,130 / 4,085 ms |
| **`jobs-shell` (after)** | **2,064 / 2,064 / 2,012 ms** | **3,737 / 3,805 / 3,683 ms** |
| `app-shell` + font preloads only | 1,956 / 2,004 / 1,960 ms | 4,181 / 4,206 / 4,130 ms |

The jobs shell paints about 170 ms sooner and is usable about 400 ms sooner. Font preloads alone paint slightly sooner but leave the usable time unchanged, because they keep the wrong graph.

**Lighthouse simulated, same harness:**

| Variant | LCP | FCP |
|---|---|---|
| `app-shell` | 2,858 / 2,852 / 2,904 ms | 2,858 / 2,852 / 2,857 ms |
| `jobs-shell` | 2,876 / 2,942 / 2,870 ms | 2,576 / 2,565 / 2,570 ms |
| `app-shell` + fonts + `fetchpriority="low"` module preloads | 2,701 / 2,858 / 2,857 ms | 2,101 / 1,958 / 1,957 ms |

**No visible change.** Captures after React mounted, at 1280x800 and 390x844, are pixel-identical between `app-shell` and `jobs-shell` (0 differing pixels at both widths), with no page errors. The 390 capture shows the detail sheet with the summary, the description and "Request a referral".

## 4. Why simulated LCP stays near 2.9 s locally and 3.4 s live

- Lighthouse's simulated LCP graph counts every non-image request that ended before the observed LCP, whatever its priority.
- In every variant all module preloads (65–68) and the 239 KB entry finish downloading before the description paints. That is about 520 KB of the 600 KB requested before first paint.
- So the simulated estimate is close to "time to download all of the page's up-front JavaScript at 1.6 Mbps", plus TTFB (live 450–790 ms, local about 15 ms).
- Fonts, preload priority and the description route cannot move it. Only a smaller up-front JavaScript graph for the job page can.
- Real-user paint is what the A/B above measures.

## 5. Pages Function latency

- The function reads `/api/jobs/:id` and `/api/jobs/:id/description` in parallel. The description read is bounded at 2,000 ms and is best-effort: a failure keeps the snippet-only markup and never breaks the page.
- Five cache-busted live samples:

  | Request | Time to first byte |
  |---|---|
  | Job API | 0.46–0.66 s (one 9.9 s outlier) |
  | Description API | 0.24–0.61 s (one 2.28 s outlier) |
  | Job page HTML | 0.49–0.69 s (one 3.0 s outlier) |

- The description therefore adds latency only when it answers after the job read, at most the 2 s bound. It answered first in four of the five samples.
- This change reads a different static asset (`/jobs-shell` instead of `/app-shell`) and adds no request.

## 6. What remains for the 2.5 s simulated bar

- A job-page shell whose module graph starts with `JobPathRedirect`, so the route chunk is not discovered after the entry runs, and a lighter up-front graph or entry for the job route. That work belongs to the build's shell writer (`scripts/prerender-public-pages.tsx`, `scripts/routePreload.ts`) and the phone budget rows (PERF-phone-budget-2500-next, GROWTH-perf-budget), not this row's owned files.
- `/api/wall/job-markers` off the critical path stays with PR #5092 (#5054), as the packet says.
