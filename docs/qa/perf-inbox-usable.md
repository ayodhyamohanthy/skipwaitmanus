# PERF-inbox-usable: `/inbox` slow-4G A/B (Refs #2739)

## What was reported

The live referrer-journey run [49876813328](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49876813328)
on release API/web `c9daf3d2` (16 Dec 2026) measured `/inbox#slow-4g` at 390 on a first visit (device signed in
through the app, no referrer bundle loaded yet): LCP 3612 ms, **primary action usable 6814 ms** against the 5000 ms
budget. The QA filer opened #2739 for the commit-usable miss.

## Method

- **Build**: production bundle at commit `3f0d62b42` (`VITE_APP_ID=skipwait pnpm build`, which runs Vite, the
  prerender step and the server bundle). Vite manifest SHA-256
  `0171173973bce034de37071c4cf16aa398c3b33ddd185ca6f3bece346888f1c5`; `/inbox` is served by `dist/public/inbox.html`
  (the bare route shell with `UnifiedInbox` + `GoalInbox` and its ten modulepreloads).
- **Harness**: the committed `design/goal-ui/captures/perf-signed-in-route-preload/capture.mjs` fixture, throttle,
  budgets, selectors and privacy checks, copied locally for this run; the 1280 check used the same copy with only the
  viewport width changed to 1280 × 900.
- **Fixture**: one synthetic verified referrer with one pending referral request whose primary action is
  **Review the request** (`/conversation/21781?from=inbox`); private-canary fields; 700 ms API answers; Brotli-5
  assets served from the local production build. The browser holds the signed-in device mark (`sw-signed-in=1`) and
  no referrer bundle hint, matching the live QA first visit ("signed-in" mode).
- **Network**: `throttleSlow4G` from `scripts/liveQaNetwork.mjs` (150 ms latency, 200,000 B/s down, 4× CPU); fresh
  browser and context per sample; service workers blocked; every non-GET request and every external origin blocked.
- **A/B**: each pair measures `landing` (`/inbox` answered with `index.html`, the pre-preload behaviour) then `shell`
  (`/inbox` answered with `inbox.html`, what Cloudflare Pages serves now) in alternating fresh browsers. The bundle,
  fixtures and network are identical; only the HTML served for `/inbox` differs. Four pairs at 390 × 844, plus one
  pair at 1280 × 900 for the desktop content/privacy check.

## Results

### 390 × 844 — four paired samples (budgets: LCP ≤ 4000 ms, primary usable ≤ 5000 ms)

| Sample | landing LCP | landing usable | shell LCP | shell usable |
|---|---|---|---|---|
| 1 | 3496 ms | 3985 ms | 3004 ms | 3593 ms |
| 2 | 3492 ms | 3955 ms | 2996 ms | 3601 ms |
| 3 | 3472 ms | 3946 ms | 3012 ms | 3610 ms |
| 4 | 3468 ms | 3921 ms | 3016 ms | 3605 ms |
| **Mean** | **3482 ms** | **3952 ms** | **3007 ms** | **3602 ms** |

Every sample was GREEN (4/4 each phase). The shell `/inbox` is 475 ms faster on LCP and 350 ms faster on the primary
action than the landing control. The 6814 ms live sample **did not reproduce**: the worst shell sample was 3610 ms,
1390 ms under the budget, and all eight samples were tightly clustered.

### 1280 × 900 — one pair (content/privacy check)

| Phase | LCP | Primary usable |
|---|---|---|
| landing | 3528 ms | 3856 ms |
| shell | 3024 ms | 3639 ms |

GREEN. Same actions and content as 390: the primary **Review the request** link has href
`/conversation/21781?from=inbox`, the pre-acceptance row shows `Seeker · identity hidden`, no private canary appears
in the body or HTML, protected inbox reads are GETs after a verified access answer, no writes, no page errors, and
document width equals the viewport (no horizontal overflow).

### Await chain (shell sample 1, ms from navigation start)

| Point | Start | End |
|---|---|---|
| landing font preloads (`sw-instrument-sans-500/400.woff2`) | 177 | 715 / 722 |
| blocking CSS (`/assets/index-*.css`, 54.4 KB br) | 178 | 1158 |
| entry script (`/assets/index-*.js`, 290.1 KB br) | 178 | 2342 |
| ten preloaded route modules (`UnifiedInbox` + `GoalInbox` graph, ~10.5 KB br) | 178 | 940 |
| inline `/api/company-referrals/access` (700 ms fixture) | 1166 | 1886 |
| inline `/api/referrer/home-bundle?parts=inbox` (700 ms fixture) | 1887 | 2598 |
| `trpc auth.me` (700 ms fixture, starts once the entry has executed) | 2541 | 3250 |
| post-sign-in parallel reads (preferences, notifications, access, mine, credits) | 3274 | 4022 |

- LCP: **3004 ms** (the inbox heading paints while `isLoaded` is still settling).
- Primary **Review the request** usable: **3593 ms**, 343 ms after `auth.me` resolves and 995 ms before the parallel
  post-sign-in reads settle (the started bundle already seeded the verified access answer, so the referring thread
  renders without waiting for the separate access query).
- The inline access fetch starts at 1166 ms because the classic inline script waits for the 54.4 KB blocking
  stylesheet that completes at 1158 ms. Even so, the bundle response (2598 ms) lands 652 ms before `auth.me` resolves
  (3250 ms), so it is not on the critical path in this fixture.

## Hypotheses from the packet

- **(a) the preloaded route still waits on API data before the primary is usable.** The primary action does depend on
  the inbox bundle/access data, and the inline prefetch begins after the blocking CSS (1166 ms), but with the
  established 700 ms API fixture the bundle is ready 652 ms before `auth.me` resolves and the action is usable at
  3.6 s. No reproducible over-budget path was found.
- **(b) another asset or the landing snapshot competes.** Ruled out: `inbox.html` is the bare shell with an empty
  `#root`, no landing snapshot, and only the ten route modulepreloads; the landing control using the same entry, CSS
  and fonts is slower (LCP 3482 ms, usable 3952 ms).
- **(c) the 6814 ms sample is noise.** Supported: four paired samples on the current production build cluster at
  3593–3610 ms and a fresh live run passes (below).

## Live proof

A dispatched referrer-journey Live QA run [50061931385](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50061931385)
on live release API `5a7a2cc97` / web `2c84dc363` measured `/inbox#slow-4g` at 390 (first visit):

- **LCP 3664 ms; primary action usable 4089 ms; fails []** (budgets 4000 / 5000 ms).
- `/referrer-home#slow-4g` in the same run: LCP 3752 ms; primary action usable 3777 ms; fails [].
- The QA filer closed #2739 at `2026-12-17T13:20:19Z` on that passing run (D-409).

## Outcome

No runtime code was changed. The local paired A/B and the fresh live QA run both measured `/inbox` inside both
budgets with the existing preload shell, so there is no reproducible cause to fix and the packet's non-reproduction
path applies. The preload shell, page content, privacy gates and actions are unchanged at 1280 and 390.
