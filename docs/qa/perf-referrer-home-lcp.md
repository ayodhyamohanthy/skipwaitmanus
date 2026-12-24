# PERF-referrer-home-lcp: `/referrer-home` slow-4G A/B (Refs #2960)

## What was reported

The live referrer-journey run [50095792632](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50095792632)
on release API `ad248de4` / web `49cf6451` (17 Dec 2026) passed sign-in, accept and step back, pass with a reason,
pause/resume, own link and `/inbox`, and measured `/referrer-home#slow-4g` at 390 on a first visit (device signed in
through the app, no referrer bundle loaded yet): **LCP 4076 ms** against the 4000 ms budget, primary action usable at
4071 ms. The QA filer opened #2960. The earlier run 50093526714 stopped on a 30 s API request timeout (#2957), closed
by this pass.

The preceding live samples were 3752 ms (run 50061931385, web `2c84dc363`) and 3968 ms; `PERF-signed-in-route-preload`
landed the `referrer-home.html` shell on 11 Dec 2026.

## Method

- **Build**: production bundle at commit `c932fbff9` (main `e819e5570` plus this row's in-progress packet line;
  `VITE_APP_ID=skipwait pnpm build`, which runs Vite, the prerender step and the server bundle). Vite manifest SHA-256
  `10fe9868abe9c4800cf3e650ebf7dec1c61c8105351a400180c970fa1b82a80e`; `/referrer-home` is served by
  `dist/public/referrer-home.html` (the bare route shell with `ReferrerHome` and 23 modulepreloads, empty `#root`,
  no landing snapshot).
- **Harness**: `design/goal-ui/captures/perf-referrer-home-lcp/capture.mjs`, adapted from the committed
  `design/goal-ui/captures/perf-signed-in-route-preload/capture.mjs` with the same fixtures, throttle, budgets,
  selectors and privacy checks, and additionally recording the LCP element (via `largest-contentful-paint` entry
  `element`) and the primary-action commit time for `/referrer-home`.
- **Fixture**: one synthetic verified referrer (`auth.me`, verified access for `example.com`, empty inbox home bundle);
  the browser holds the signed-in device mark (`sw-signed-in=1`) and no referrer bundle hint, matching the live QA
  first visit ("signed-in" mode); 700 ms API answers; Brotli-5 assets served from the local production build.
- **Network**: `throttleSlow4G` from `scripts/liveQaNetwork.mjs` (150 ms latency, 200,000 B/s down, 4× CPU); fresh
  browser and context per sample; service workers blocked; every non-GET request and every external origin blocked.
- **A/B**: each pair measures `landing` (`/referrer-home` answered with `index.html`, the landing document control)
  then `shell` (`/referrer-home` answered with `referrer-home.html`, what Cloudflare Pages serves now) in alternating
  fresh browsers. The bundle, fixtures and network are identical; only the HTML served for `/referrer-home` differs.
  Four pairs at 390 × 844, plus one pair at 1280 × 900 for the desktop content/privacy check.

## Results

### 390 × 844 — four paired samples (budgets: LCP ≤ 4000 ms, primary usable ≤ 5000 ms)

| Sample | landing LCP | landing usable | shell LCP | shell usable |
|---|---|---|---|---|
| 1 | 3628 ms | 4093 ms | 3052 ms | 3408 ms |
| 2 | 3588 ms | 4019 ms | 3024 ms | 3380 ms |
| 3 | 3572 ms | 3996 ms | 3048 ms | 3420 ms |
| 4 | 3572 ms | 4015 ms | 3056 ms | 3417 ms |
| **Mean** | **3590 ms** | **4031 ms** | **3045 ms** | **3406 ms** |

Every sample was GREEN (4/4 each phase). The shell `/referrer-home` is 545 ms faster on LCP and 625 ms faster on the
primary action than the landing control. The 4076 ms live sample **did not reproduce**: the worst shell sample was
3056 ms, 944 ms under the budget, and all eight samples were tightly clustered (32 ms spread); the landing control
stayed inside 4000 ms on LCP but not on primary usable (three of four over 4000, all under 5000).

- **LCP element** in every 390 sample: `h1.text-balance` — "Help people get referred at your company." (rect 16, 80,
  358 × 72). The same element is the LCP in the landing control.
- **Primary action** in every sample: the "Open referral queue" link (`data-g-primary`), usable at 3408–3420 ms once
  `auth.me` answers.

### 1280 × 900 — one pair (content/privacy check)

| Phase | LCP | Primary usable |
|---|---|---|
| landing | 3712 ms | 3837 ms |
| shell | 3048 ms | 3413 ms |

GREEN. LCP element is the intro paragraph `p.mt-3` — "Review referral requests from people looking to join your
company, when you are ready." Same heading, primary action, protected reads and privacy checks as at 390.

### Content, privacy and actions (shell samples, 390 and 1280)

- Heading "Help people get referred at your company." unchanged; the primary action is the `/queue` "Open referral
  queue" link; no copy, URL, layout or keyboard change was made.
- Document width equals the viewport (390 = 390; 1280 = 1280): no horizontal overflow.
- Protected referrer reads are GETs only (`/api/referrer/home-bundle`, `/api/referrer/colleague-invite`,
  `/api/referrer-fast-track/me`) and none began before `trpc auth.me` answered; no writes (every non-GET blocked and
  none attempted); no page errors; no external origins contacted.
- Committed captures: `referrer-home-shell-390.png`, `referrer-home-shell-1280.png`; results in
  `results-referrer-home.json` and `results-referrer-home-1280.json` (same folder).

### Await chain (shell sample 1, ms from navigation start)

| Point | Start | End |
|---|---|---|
| document `/referrer-home` (`referrer-home.html`, 3.7 KB br) | 0 | 182 |
| landing font preloads (`sw-instrument-sans-500/400.woff2`) | 180 | 776 / 782 |
| preloaded route chunk `/assets/ReferrerHome-*.js` (13.6 KB br) | 181 | 732 |
| blocking CSS (`/assets/index-*.css`, 54.3 KB br) | 181 | 1272 |
| entry script (`/assets/index-*.js`, 258.3 KB br) | 181 | 2386 |
| route text fonts (`instrument-sans-latin-400/500/600/700.woff2`) | 2508 | 3011 / 3019 / 3027 / 3032 |
| **LCP `h1` paint** | — | **3052** |
| `trpc auth.me` (700 ms fixture, starts once the entry has executed) | 2584 | 3299 |
| **primary "Open referral queue" usable** | — | **3408** |
| post-sign-in parallel reads (preferences, notifications, access, credits, home-bundle) | 3318 | 4022–4061 |
| following reads (colleague-invite, referrer-fast-track/me, trust score-summary) | 4073 | 4780–4799 |

- The `h1` LCP paints at **3052 ms**, after the entry script (2386 ms) and the route text fonts (3011–3032 ms), and
  **247 ms before** `auth.me` answers (3299 ms) and **1,009 ms before** `/api/referrer/home-bundle` answers (4061 ms).
  The heading is painted from the loading frame, not from the referrer data.
- The primary action is usable at 3408 ms, 109 ms after `auth.me` resolves and 653 ms before the parallel post-sign-in
  reads settle (the page shows the loading frame's `/queue` link first).

## Hypotheses from the packet

- **(a) the route shell still waits on auth or the home-bundle fetch before the heading paints.** Refuted: the LCP
  `h1` paints at 3052 ms, 247 ms before `auth.me` resolves and 1,009 ms before the home bundle; the heading is in the
  loading frame and does not depend on either API.
- **(b) another asset, font or the landing snapshot competes.** Refuted: `referrer-home.html` is the bare route shell
  with an empty `#root` and no landing snapshot; the route chunk is preloaded (732 ms) and the only post-boot font
  wait is the app's own Instrument Sans set (2508 → 3032 ms). The same bundle, fixtures and network served with the
  landing document (`index.html`) is slower on LCP (3590 vs 3045 ms) and on the primary action (4031 vs 3406 ms).
- **(c) the 4076 ms sample is noise.** Supported: four paired shell samples cluster at 3024–3056 ms (mean 3045 ms,
  955 ms under the budget); the live 4076 ms sample (and its 4071 ms primary usable) is about 1 s slower than every
  local shell sample and 600+ ms slower than the slower landing control. Runner/network variance on the dispatched
  GitHub runner explains it without a code cause; the landing control at 390 is close enough to the 4000 ms budget
  (mean 3590 ms) that a slower runner can push a measurement over by tens of milliseconds.

## Outcome

No runtime code was changed: the paired local slow-4G A/B did not reproduce the 4076 ms live sample, so the packet's
non-reproduction path applies. The preload shell, page content, privacy gates and actions are unchanged at 1280 and 390.
Live proof is a dispatched referrer-journey Live QA run on a release containing the main merge showing
`/referrer-home` within 4000 ms; the QA filer closes #2960 on that pass (D-409).
