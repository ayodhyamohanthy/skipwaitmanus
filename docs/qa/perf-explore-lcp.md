# PERF-explore-lcp: local slow-4G A/B (Refs #2566, D-521)

## What changed

`explore.html` preloaded the whole Ask drawer and composer graph beside the directory's first paint:
39 modulepreloads (151,182 B), including `useAskComposer` (64,908 B) and its drawer imports. Explore.tsx
now lazy-loads one module, `client/src/pages/explore/ExploreAskDrawer.tsx`, which owns `AskDrawer` and
`useAskComposer`; it mounts when the seeker opens the drawer (or arrives on `?company=`). The page's own
composer calls (`resetForm`, `clearAfterClose`, `onUrlChange`) go through a ref the page holds; a job link
picked before the chunk arrives is applied once on mount. No visible content, layout, copy, URL or
keyboard/screen-reader behaviour changes once the drawer is open.

## How it was measured

One production build (`pnpm build` on branch `agent/queue/perf-explore-lcp`, claim `ff672c40b`), served
locally from `dist/public` with the public directory response (`GET /api/companies`, read 17 Dec 2026) and
gzip on static assets. Chromium at 390 × 844 with the live-QA throttle: 150 ms latency, 200,000 B/s down,
93,750 B/s up (102,400 B/s emulated upload), 4× CPU, fresh context per run. `/api/search` answers the
README search shape; signed-in endpoints answer 401 in this local capture. The local baseline was already
inside 4,000 ms (3.48–3.58 s), unlike the live 4,192 ms run; the A/B settles that the drawer/composer graph
is the part of the first paint this change can remove, and it removes it.

## Results (before: 3 runs; after: 4 runs)

| Measure | before | after | Change |
| --- | --- | --- | --- |
| LCP (ms) | 3576, 3484, 3496 | 3260, 3260, 3260, 3316 | −272 ms (about −8%) |
| Module preloads in `explore.html` | 39 (151,182 B) | 20 (47,546 B) | −19 files, −103,636 B |
| Transfer bytes, all same-origin resources | 571,903 | 526,697 | −45,206 B |
| LCP element | the goal line paragraph ("Ask a verified employee. Your name and resume stay private until they accept.") | same | unchanged |
| Composer chunk requested before interaction | yes (preload) | no | loads on first open |
| Drawer opened at 390 and 1280 | heading "Request a referral", cost line "Uses 1 from your balance when a verified employee can see it" | same | unchanged |

Captures: [390 drawer open](../../design/goal-ui/captures/perf-explore-lcp/explore-390-drawer.png),
[1280 drawer open](../../design/goal-ui/captures/perf-explore-lcp/explore-1280-drawer.png); numbers in
[results.json](../../design/goal-ui/captures/perf-explore-lcp/results.json).

## Tests for the 17 Dec change

- `scripts/routePreload.test.ts` pins the lazy import and that `explore.html`'s preload graph keeps the
  composer chunk out (red without the Explore change).
- `client/src/pages/explore.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx` await the lazy
  drawer's answer and Job link field; all 13 Explore-rendering and graph suites pass (335 tests).
- `e2e/reasons-coach.e2e.ts` passes (5/5) with its test-only proof server reading the page's initial
  URL for the `coach-proof=on` flag, because the drawer's chunk now loads after the app's own navigation.

## Release and public Live QA, 17–22 Dec 2026

[PR #2877](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2877) shipped on 17 Dec. All four
required checks passed for head `028ff4131` in [CI 50066161284](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50066161284).
Merge `c3254be37` is an ancestor of `586a30bb0` and the releases below.

`scripts/live-qa-network.mjs` measures `network-public:/explore` before seeker sign-in. Each downloaded
`summary.json` below records HTTP 200 and `fails: []` for this route at 390 px. The results cover this
route only; the usable times reflect the selector in use then.

| Dec 2026 (UTC) | Actions run | Web / API | LCP (ms) | Usable (ms) |
| --- | --- | --- | ---: | ---: |
| 17 | [50150118050](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50150118050) | `4461798d7` / `4461798d7` | 2092 | 4296 |
| 20 (D-925) | [50625460050](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50625460050) | `cb156940c` / `47fb0d200` | 2228 | 4774 |
| 22 | [51195332064](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51195332064) | `a4f3ebfaa` / `c5538972f` | 2640 | 3874 |

The [#2566 timeline](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2566) records closure by
[registration PR #2654](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2654) on 16 Dec, before the fix.
D-409 automation later closed
[#2661](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2661#issuecomment-7820012125) and
[#3631](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/3631#issuecomment-7886770317) for the same route key.

## Live public re-measure, 23 Dec 2026 01:20 IST (Refs #2566)

Method: headless Chrome (the repo's Playwright, system `/opt/google/chrome`), 390 × 844 at deviceScaleFactor 2,
fresh context per run, cache disabled, and the same live-QA throttle as `scripts/liveQaNetwork.mjs`
(`throttleSlow4G`): 150 ms latency, 200,000 B/s down, 93,750 B/s up, CPU 4×. `/explore` loaded signed out,
`largest-contentful-paint` observed from an init script, resource timing read after load + 2.5 s.

| Run | LCP (ms) | LCP element | Transfer bytes | Resources |
| --- | --- | --- | --- | --- |
| 1 | 2752 | a directory list item (`LI`) | 548,618 | 125 |
| 2 | 2728 | a directory list item (`LI`) | 548,548 | 125 |
| 3 | 2772 | a directory list item (`LI`) | 548,495 | 125 |
| 4 | 2724 | a directory list item (`LI`) | 548,547 | 125 |

In these four runs `/api/companies` answered at 2459–2571 ms. The recorded response ends were
2653 ms for CSS, 2285–2345 ms for the four Instrument Sans faces and 1970 ms for `Explore-*.js`.

## Live search baseline, 23 Dec 2026 · web `1cc21ed7e`

Three cold public visits returned HTTP 200 in Chromium 151 at 390 × 844, 4× CPU and 150 ms latency
(200,000 B/s down, 93,750 B/s up). CDP allowed only same-origin GET/HEAD, with service workers blocked.
Every 50 ms the probe checked for an editable search input that could receive a tap and the first actual
directory link. The LCP element was a prerendered `LI` in each visit. Times are ms from navigation.

| Visit | LCP | Search ready | First link | `/api/companies` GET | CSS end | Four initial fonts end |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| 1 | 2952 | 3877 | 4786 | 2267–4723 | 2914 | 2818 |
| 2 | 3304 | 4037 | 4129 | 2278–3768 | 3267 | 2973 |
| 3 | 3104 | 4038 | 4130 | 1049–2847 | 3063 | 2817 |

On visit 3 the old selector matched only a disabled primary button and still missed the editable search
field at 30 s. The corrected selectors in `scripts/liveQaJourneyContracts.mjs` each identify one search
field for `scripts/live-qa-network.mjs` and `scripts/live-qa-a11y.mjs`, excluding the disabled button and
location field. Three regression tests failed with the old selectors; 417 tests across eight files passed
after the QA-only change. App code and UI stayed unchanged.

## Corrected checks, 23 Dec 2026

Three Chromium 151 visits on web `586a30bb0` under the same conditions recorded LCP of 2688/2908/3636 ms
and search ready at 4265/4032/4636 ms. Both Live QA runs below used PR #4889 head `47ad624a3` against
web `ae88c1517` / API `b0c1d9476`.

- [Network 51254138394](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51254138394) (artifact `17629344628`):
  `network-public:/explore` at 390 px on slow 4G returned HTTP 200, LCP 2800 ms, search ready at 4043 ms,
  `fails: []`. QA [closed #2566](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2566#issuecomment-7980470386)
  on this pass after it reopened for the stale selector. The run failed only on `/jobs` (4092 ms, #4817).
- [Accessibility 51255130426](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51255130426) (artifact `17628819855`)
  passed. Public and signed-in seeker `/explore` returned HTTP 200 at 1280 and 390 px with zero violations
  or failures. The seeker used the keyboard to select Wipro, open the composer and reach Send without
  submitting. Cleanup left zero demo requests.

At 390 and 1280 px, a local keyboard fixture covered selecting and clearing a location, Try chips, the
directory, drawer focus and Escape with values preserved; it did not test screen readers or real devices.

## Separate real-device follow-up

[BrowserStack build `skipwait-devices-51228874685`](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51228874685)
failed at iOS search. [Build `skipwait-devices-51255750130`](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51255750130)
failed at iOS seeker sign-in and Android company search after entering Wipro.

## Public cold loads, 23 Dec 2026 · 08:42 UTC

Web and API stayed on `5dc0ee5f6`. Four cold, read-only Chromium 151 visits to `https://skipwait.me/explore`
used the same slow-4G and 4× CPU settings with caching disabled. Only same-origin GET/HEAD requests were
allowed. All visits returned HTTP 200 with zero horizontal overflow. Times are ms from navigation, in visit order.

| Viewport | LCP | Search ready |
| --- | ---: | ---: |
| 390 × 844 | 2948 / 2924 / 3276 | 4248 / 4040 / 4828 |
| 1280 × 900 | 4132 | 4126 |

Search was ready when the editable combobox named “Job title, company or job link” (D-506) could
receive a tap. The probe did not time the disabled button or submit a search. [PR #4956](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4956)
also corrected the network check's label. #4889 targets the input in both network and keyboard QA;
neither changes the product or the 390 px budgets (4000 ms LCP, 5000 ms usable).

The QA filer's #2566 closure above verifies the shipped #2877 fix under D-521. The 1280 px sample is
for comparison only. [#4913](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4913) still needs
its own matching Live QA pass.
