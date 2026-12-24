# PERF-employer-routes-lcp: signed-in employer routes slow-4G A/B (390 and 1280)

## What was reported

The clean slow-4G probe [run 50175794871](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50175794871)
on release `bb4cc39f` measured signed-in employer route LCP over the 4000 ms budget at 390 and 1280:
`/employer/talent` 4312 / 4184 ms, `/employer/billing` 4960 / 4944 ms, `/employer/opportunities` 4348 / 4124 ms,
`/post-opportunity` 5152 / 4960 ms; `/employer`'s LCP is 1268 / 1264 ms but that paint is the loading skeleton and the
account heading/real numbers first paint at 5626 / 5142 ms. Evidence:
`design/goal-ui/captures/quality-employer/a11y-20261218/route-timing.json` and
[`design/goal-ui/captures/quality-employer/PROOF.md`](../../design/goal-ui/captures/quality-employer/PROOF.md).

## Method

- **Build:** production bundle (`VITE_APP_ID=skipwait pnpm build`: Vite, the prerender step and the server bundle) on
  the branch head `cdd281a5a` merged with `origin/main`; Vite manifest SHA-256
  `d1b6fdddc908f02824f09d3f235f258afa8c828803033272d2c9fbd3010f6b82`. Same bundle, fixtures and network for every
  sample. Four routes were measured at `4bbddc0d2` (same manifest hash) and `/employer` was re-measured at `cdd281a5a`
  after the harness kept the served public snapshot as its landing (the harness script is not in the bundle).
- **Harness:** [`design/goal-ui/captures/quality-employer/perf-ab/capture.mjs`](../../design/goal-ui/captures/quality-employer/perf-ab/capture.mjs),
  adapted from `design/goal-ui/captures/perf-referrer-routes-lcp/capture.mjs` with the same `throttleSlow4G`, budgets
  (LCP ≤ 4000 ms, heading usable ≤ 5000 ms), 700 ms API delay, synthetic signed-in employer fixture, fresh browser and
  context per sample, service workers blocked, every non-GET request and every external origin blocked.
- **A/B:** each pair serves the route from the **pre-change HTML** (phase `landing`) and then from the **post-change
  HTML** (phase `shell`) on the same bundle; only the HTML differs. For the three routes that had no HTML of their
  own, the pre-change HTML is the landing fallback `dist/public/index.html` (for `/employer/billing` with this row's
  early-read script removed, so phase A is the exact before state); the post-change HTML is the built route shell
  `dist/public/<route>.html` emitted by the prerender with its page-graph preloads. `/employer` is a prerendered public
  `employer.html` snapshot carries `data-skipwait-snapshot="employer"`), so its landing is that served
  snapshot and its shell is the synthesized preload graph; `/employer/opportunities` has no snapshot, so its landing is
  `index.html` and its shell is the synthesized preload graph. Three pairs at 390 × 844 and two pairs at 1280 × 900 per
  route (`FORCE_LANDING=1` keeps the pair meaningful once the build emits the shell). Committed summaries:
  `design/goal-ui/captures/quality-employer/perf-ab/results-<route>.json`; shell screenshots at 390 and 1280:
  `design/goal-ui/captures/quality-employer/perf-ab/{employer-talent,employer-billing,post-opportunity}-shell-*.png`.

## Results (budgets: LCP ≤ 4000 ms, heading usable ≤ 5000 ms)

### /employer/talent — reproduced, shell added

| Width | Pre-change LCP (ms) | Mean | Post-change LCP (ms) | Mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 4204, 4144, 4128 | **4159** (0/3 GREEN) | 3604, 3644, 3636 | **3628** (3/3 GREEN) |
| 1280 × 900 (2 pairs) | 4072, 4008 | **4040** (0/2 GREEN) | 3676, 3620 | **3648** (2/2 GREEN) |

Heading usable mean falls from 3453 to 2933 ms at 390 and 3332 to 2947 ms at 1280. No writes, page errors or
horizontal overflow in any sample.

### /employer/billing — reproduced, shell added and its two reads start at page load

| Width | Pre-change LCP (ms) | Mean | Post-change LCP (ms) | Mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 4224, 4232, 4332 | **4263** (0/3 GREEN) | 3516, 3540, 3512 | **3523** (3/3 GREEN) |
| 1280 × 900 (2 pairs) | 4112, 4068 | **4090** (0/2 GREEN) | 3404, 3360 | **3382** (2/2 GREEN) |

The LCP element is the spend/empty-state paragraph, painted only after the account and spend-history reads answer. The
earlier pilot on `0c2242ee3` showed the shell preloads alone left this route at 4123 / 4078 ms (still over budget) even
after starting the read at component mount; starting both reads in `index.html` (below) brings it to 3523 / 3382 ms.
Heading usable mean falls from 3458 to 3030 ms at 390 and 3309 to 2922 ms at 1280. No writes, page errors or
horizontal overflow in any sample.

### /post-opportunity — reproduced, shell added

| Width | Pre-change LCP (ms) | Mean | Post-change LCP (ms) | Mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 4640, 4648, 4660 | **4649** (0/3 GREEN) | 3152, 3148, 3112 | **3137** (3/3 GREEN) |
| 1280 × 900 (2 pairs) | 4488, 4492 | **4490** (0/2 GREEN) | 3056, 3104 | **3080** (2/2 GREEN) |

Heading usable mean falls from 3915 to 3148 ms at 390 and 3770 to 3088 ms at 1280. No writes, page errors or
horizontal overflow in any sample.

### /employer — not reproduced, no code change

The served `employer.html` snapshot paints its LCP at 1487 ms (390) and 1470 ms (1280), under the 4000 ms budget; the
preload graph does not help this route (LCP 1523 / 1514 ms; heading usable 4877 → 4996 ms at 390, 4865 → 4982 ms at
1280, with one shell sample at 5011 ms). The pilot on `0c2242ee3` found the same: LCP 1172 / 1152 ms (skeleton) and
heading 4834 / 4822 ms. Recorded only; no change.

| Width | Served snapshot LCP (ms) | Mean | Synthesized-shell LCP (ms) | Mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 1500, 1484, 1476 | **1487** (3/3 GREEN) | 1516, 1532, 1520 | **1523** (2/3 GREEN) |
| 1280 × 900 (2 pairs) | 1472, 1468 | **1470** (2/2 GREEN) | 1520, 1508 | **1514** (2/2 GREEN) |

### /employer/opportunities — not reproduced, no code change

Every sample is GREEN on both phases at both widths; recorded only.

| Width | Pre-change LCP (ms) | Mean | Post-change LCP (ms) | Mean |
|---|---|---|---|---|
| 390 × 844 (3 pairs) | 3384, 3368, 3368 | **3373** (3/3 GREEN) | 3168, 3184, 3184 | **3179** (3/3 GREEN) |
| 1280 × 900 (2 pairs) | 3288, 3284 | **3286** (2/2 GREEN) | 3076, 3088 | **3082** (2/2 GREEN) |

## Change

- `scripts/routePreload.ts`: `ROUTE_SHELL_MODULES` adds `/employer/talent` (`TalentDiscovery.tsx` →
  `GoalEmployerTalent.tsx`), `/employer/billing` (`EmployerBilling.tsx` → `GoalEmployerBilling.tsx`) and
  `/post-opportunity` (`PostOpportunity.tsx` → `GoalPostOpportunity.tsx`), each listing both lazy levels in load
  order. `scripts/prerender-public-pages.tsx` already writes every shell and its nested parent directory, so it needed
  no change; the build now emits `dist/public/employer/talent.html`, `dist/public/employer/billing.html` and
  `dist/public/post-opportunity.html` with their page-graph preloads.
- `client/index.html`: on `/employer/billing` in a browser that signed someone in (`sw-signed-in` = `1`, set by the
  app), the existing in-head early-read script starts `/api/employer/account` and
  `/api/employer/spend-history` with credentials at page load and keeps them on `window.__swEmployerBilling` with a
  timestamp. Signed-out visitors and every other route send nothing; this follows the `/inbox` and `/referrer-home`
  early-read pattern (Refs #2975, BUG-2178).
- `client/src/pages/goal/employer-billing/employerBillingData.ts`: `fetchBillingState` takes those two early answers
  once when fresh (≤ 30 s) and falls back to a normal request when they are absent, stale or failed at the network
  level; later refetches (e.g. after checkout capture) ask the server; an early 403 spend answer still becomes the
  restricted state.
- Tests: `scripts/routePreload.test.ts` and `scripts/prerenderOutput.test.ts` pin the three shell entries, their
  router/lazy matches and their emitted preload graphs; new
  `client/src/pages/goal/employer-billing/employerBillingPrefetch.test.ts` pins the inline start (only on
  `/employer/billing` with the signed-in mark, no start on other routes, existing `/inbox` and `/referrer-home`
  starts unchanged) and `fetchBillingState`'s take-once, stale, network-failure fallback and 403 paths. Red first:
  seven tests failed across the three files before the change; after it 151 tests pass across five files
  (`scripts/routePreload.test.ts`, `scripts/prerenderOutput.test.ts`, `employerBillingPrefetch.test.ts`,
  `employerBilling.goal.test.tsx`, `inboxPrefetch.test.ts`). `pnpm check`, `pnpm build`, the token audit, migration
  lint and deploy-trigger check pass; the build emits all three shells with their preload links.
- No route's page content, copy, flow, API, access, money, login, price, legal, service, secret or dependency
  changed. Only the served shell HTML and the timing of the billing reads changed.

## Still unverified here

Exact-head required CI, merge, deploy, the post-deploy live evidence for all five routes (1280 and 390) and a fresh
live QA probe reading. The pilot's original pre-change summaries are in branch history (`71c830525`); these committed
summaries are the paired evidence on the merged build.
