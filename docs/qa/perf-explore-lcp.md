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

## Tests

- `scripts/routePreload.test.ts` pins the lazy import and that `explore.html`'s preload graph keeps the
  composer chunk out (red without the Explore change).
- `client/src/pages/explore.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx` await the lazy
  drawer's answer and Job link field; all 13 Explore-rendering and graph suites pass (335 tests).
- `e2e/reasons-coach.e2e.ts` passes (5/5) with its test-only proof server reading the page's initial
  URL for the `coach-proof=on` flag, because the drawer's chunk now loads after the app's own navigation.

## Live public re-measure, 23 Dec 2026 01:20 IST (Refs #2566)

The drawer/composer change above is on main (`client/src/pages/Explore.tsx:54` lazy-loads
`explore/ExploreAskDrawer`, and `scripts/routePreload.test.ts` pins it), so the packet's proposed fix has
already shipped. What was not recorded is whether the live page is still over budget.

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

So the public `/explore` is inside the 4000 ms budget today, 2.72–2.77 s across four runs, and its largest
paint is a company row, not the heading. The waterfall before LCP says what gates it: `/api/companies`
answers at 2,459–2,571 ms and the LCP lands about 150 ms later, while the stylesheet (42,029 B) ends at
2,653 ms, the four Instrument Sans faces at 2,285–2,345 ms and `Explore-*.js` (10,946 B) at 1,970 ms. The
drawer/composer graph is no longer in that path.

The 4,192 ms figure in #2566 is a **signed-in** network-public run; this capture is signed out and cannot
reproduce it. If the signed-in page is slower, the measurement points at the directory read (and whatever
the signed-in session adds before it) rather than at the first-paint module graph this row names.

## Unverified

Required CI on the pull request, signed-in live QA network-public `/explore` at 390 on a web release
containing the merge (the QA filer closes #2566 only on that pass, D-409), and the signed-in composer on
the live API.
