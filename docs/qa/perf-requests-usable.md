# PERF-requests-usable: local slow-4G A/B (Refs #2665)

## What changed

Cloudflare Pages had no file for `/requests`, so it served the landing page's `index.html`: a hidden
landing snapshot with no preload for `src/pages/MyRequests.tsx`, so the lazy MyRequests chunk was
requested only after the app entry finished. Prerender now writes `requests.html` as a bare shell
(the same head and boot scripts, an empty `#root`, no landing snapshot) with the MyRequests static
graph preloaded (`scripts/routePreload.ts`, `ROUTE_SHELL_MODULES`; the shared list also holds
`/inbox`, `/referrer-home` and `/sign-in`). No other route graph changed and no copy, layout, URL,
keyboard or request-state code changed.

The `/requests` graph is 17 module preloads and 1 stylesheet: at Brotli-5 about 18.0 KB of modules
and 54.1 KB of CSS. The largest row is the `MyRequests` chunk itself at 5.1 KB.

## How it was measured

`design/goal-ui/captures/perf-requests-usable/capture.mjs` runs one production build (`pnpm build`
on commit `71cefb0e2` with a clean diff; manifest `01711739…`) and serves it two ways in alternating
fresh browsers, with Brotli-5 assets like the CDN:

- **landing**: `/requests` answered with `index.html`, as Pages served it before this change;
- **shell**: `/requests` answered with `requests.html`, as Pages serves a route's own file now.

Both arms use the live-QA throttle (`scripts/liveQaNetwork.mjs`): 150 ms latency, 200,000 B/s down,
93,750 B/s up, 4× CPU, cache disabled; the same primary selector
(`[aria-labelledby="requests-next-step"] [data-g-primary="true"]`), visibility/disabled check,
polling and budgets. Only the HTML differs between the arms.

The signed-in seeker fixture is synthetic: `auth.me` returns Ada Byron (user 404), and
`/api/company-referrals/mine` returns one open pending request (Product Designer at Acme, id 4201)
with the Free plan's slots (open 1 of 3). Every API read answers after 200 ms (plus the throttle's
150 ms latency, about 350 ms per round trip), calibrated so the landing arm's local LCP
(4108–4168 ms) matches live QA #2665 (4096–4220 ms). The LCP element at 390 in both arms is the
Skippy paragraph ("Get help from Skippy…").

## Results (390 × 844, four pairs)

| Measure | landing | shell | Change |
| --- | --- | --- | --- |
| LCP (ms) | 4116, 4108, 4164, 4168 (mean 4139) | 3620, 3568, 3592, 3668 (mean 3612) | −527 ms (−13%) |
| Commit usable (ms) | 3896, 3893, 3954, 3962 (mean 3926) | 3399, 3342, 3398, 3435 (mean 3394) | −532 ms (−14%) |

- Every pair improved in both measures; all four shell samples are GREEN (landing 0/4: LCP over
  4000 ms, reproducing #2665).
- Request waterfall, first shell sample against the first landing sample:
  - **MyRequests chunk** (`/assets/MyRequests-Wun5Sbmz.js`): starts at 192 ms, with the HTML, and
    finishes at 528 ms; in landing it starts at 2810 ms, after the entry finishes at 2635 ms, and
    finishes at 3094 ms (about 2.6 s later).
  - **Entry** (`/assets/index-LQhc5tC-.js`): 192–2447 ms in shell against 176–2635 ms in landing.
  - **Data**: `auth.me` 2718–2953 ms, `/api/company-referrals/mine` 2995–3364 ms and
    `/api/skippie/access` 3401–3611 ms in shell; 2857–3559, 3589–3829 and 3894–4098 ms in landing.
- Content and actions are identical at 390 and 1280: same body text, same single primary action
  "View request" → `/conversation/4201`, no horizontal overflow, no page errors, no write requests
  (`contentParity`: 390 true, 1280 true). The 1280 pair also improved: LCP 3636 → 3136 ms,
  commit usable 4048 → 3373 ms.
- Captures: [landing 390](../../design/goal-ui/captures/perf-requests-usable/requests-landing-390.png),
  [shell 390](../../design/goal-ui/captures/perf-requests-usable/requests-shell-390.png),
  [landing 1280](../../design/goal-ui/captures/perf-requests-usable/requests-landing-1280.png),
  [shell 1280](../../design/goal-ui/captures/perf-requests-usable/requests-shell-1280.png).
- Raw results: `design/goal-ui/captures/perf-requests-usable/results.json` and `summary.json`.

## What this does not prove

This is a local synthetic measurement, not live speed. The API latency model is calibrated to live
LCP; it does not model live database or provider variance, and the landing arm's local commit usable
(about 3.9 s) is better than the 9531 ms #2665 once saw live.

Live acceptance is a signed-in Live QA `network-seeker` run at 390 on a web release that contains
this change and shows `/requests` LCP at or below 4000 ms and the primary action usable at or below
5000 ms. The QA filer then closes #2665 (D-409). Until then the live improvement is unverified.
