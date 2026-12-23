# `/jobs` on slow 4G — 23 Dec 2026 (Refs #4817)

[Live QA run 51195332064](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51195332064)
reported `network-public` `/jobs` at 390 px: HTTP 200, LCP **4092 ms** on web `a4f3ebfaa`, API `c5538972f`.
Two cold loads in local Chromium at 390×844 against `https://skipwait.me/jobs` on live web
`a4f3ebfaa` reproduced the miss: LCP / Search usable **4236 / 4243 ms** and **4528 / 4520 ms**.
The unchanged budgets are LCP ≤ 4000 ms and Search usable ≤ 5000 ms.

## What changed

- `DiscoveryFrame` and `JobsResultsPage` defer the referrer nudge and Best Bets until sign-in.
  The mounted nudge still sees sign-out. `ReferrerVerifyLink` loads work-email verification only
  for `code_required`. `QuietBoundary` isolates failed panels and offers reload for required verification.
- Read consent directly from the library and parse the jobs seed once per mount.
  The trial font preloads queued the reveal fonts behind scripts and delayed warm server-rendered
  results, so they were removed. Baseline cold 390 fonts finished by 2774 ms, before the last
  preloaded scripts at 4234–4256 ms.
- `jobs-shell.html` module preloads fell from 82 to 68. Including the entry, the initial JS went
  from 83 files / 272223 Brotli bytes to 69 / 250460, a reduction of 21763 bytes.

## Local production builds: `1101e7f27` → integrated `445cf63d9`

For each revision, run `pnpm build` and serve `functions/jobs/index.ts` locally with the built
`jobs-shell.html`, production assets and signed-out public API GETs. Use Brotli quality 5 for JS,
CSS, JSON and HTML (flush each streamed chunk); serve fonts raw. Cold adds 600 ms before `/jobs`
and 5000 ms before each `/api/jobs/results` GET; warm adds neither delay. The live upstream API
reported the same SHA before and after each batch: `ae88c1517` for the baseline and `b0c1d9476`
for the integrated build. API response times and job data can vary between builds.

Use fresh Playwright 1.62.1 Chromium 151 contexts, service workers blocked, cache off, and
`scripts/liveQaNetwork.mjs` slow 4G (150 ms, 200000 B/s down, 93750 B/s up, 4× CPU).
Follow `scripts/live-qa-network.mjs`: poll the `/jobs` primary action every 50 ms after DOM ready,
then sample buffered LCP 1500 ms after Search becomes usable. Separately observe the first visible
job row with `IntersectionObserver`, distinguishing snapshot from app rows. All timings below are
ms from navigation, baseline → integrated build, in run order.

| Profile | Viewport / run | LCP | Search usable | First visible app job |
| --- | --- | ---: | ---: | ---: |
| Cold | 390×844 / 1 | 4408 → 3988 | 4406 → 3985 | 15396 → 14065 |
| Cold | 390×844 / 2 | 4388 → 3944 | 4388 → 3943 | 11837 → 11723 |
| Cold | 390×844 / 3 | 4384 → 3940 | 4402 → 3938 | 11872 → 10920 |
| Cold | 1280×900 / 1 | 4388 → 3916 | 4398 → 3929 | 12041 → 11233 |
| Warm | 390×844 / 1 | 4044 → 3484 | 4044 → 3482 | 6286 → 8958 |
| Warm | 390×844 / 2 | 1976 → 1984 | 3944 → 3587 | 6164 → 5633 |
| Warm | 390×844 / 3 | 2216 → 1988 | 4085 → 3541 | 9691 → 5830 |
| Warm | 1280×900 / 1 | 2016 → 1984 | 3963 → 3547 | 6265 → 5479 |

All eight integrated samples met both budgets. The slowest LCP left **12 ms of headroom**.
At 390 px, cold LCP measured the heading. The first app job appeared at 10920–14065 ms on the
integrated build. Warm 390 runs 2 and 3 showed snapshot rows at 1977 and 1982 ms. Run 1 had
no snapshot and the first app job took 8958 ms. Every run reached 50 app rows after sampling.

Focused local checks on `445cf63d9`: 109 tests passed across five files with
`pnpm vitest run quietBoundary.test referrerVerifyLink.test discoveryContinuity.test jobsPageSeed.test goalPagesBoundary.test`.

**Still open:** after deployment, matching `network-public` Live QA must verify both budgets on
`/jobs` at 390 px on a web release containing the change. Only that QA path can close the issue (D-409).
