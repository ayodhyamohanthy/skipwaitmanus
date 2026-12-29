# EXPLORE-real-device-paint: local slow-4G attribution and A/B (D-1168, issue #4994)

## Method

One production build (`pnpm build` on branch `agent/queue/explore-real-device-paint`, claim `115066d0c`),
served locally from `dist/public` with Brotli-5 assets and `explore.html` for `/explore` (the shell the
Pages Function serves), proxying public GET `/api/*` reads to the live API. Chromium at 390 × 844 and
1280 × 900 with the live-QA throttle: 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache
disabled, service workers blocked. Each sample opens `/explore?q=Wipro`, waits for the company row
(`a[href="/explore/wipro"]`), clicks it, waits for the ask drawer's privacy paragraph
("Referrers see your job link and reasons."), then records the LCP entry, the request buckets and the
bytes. Capture: `design/goal-ui/captures/explore-real-device-paint/capture.mjs`; numbers in
`results-before.json` and `results-after.json`.

The device run is signed in; this local capture is signed out, so the signed-in `/api/company-referrals/access`
read is not part of the local numbers (see Attribution).

## Baseline (before)

| Width | Sample | LCP (ms) | LCP element | Requests | Assets | API | Transfer bytes | Row at (ms) | Drawer open (ms) | Requests after click |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 390 | 1 | 2916 | goal line paragraph | 156 | 142 | 7 | 705,863 | 7,071 | 1,587 | 45 (43 assets) |
| 390 | 2 | 2892 | goal line paragraph | 153 | 142 | 4 | 704,882 | 4,939 | 1,575 | 45 (43 assets) |
| 390 | 3 | 2880 | goal line paragraph | 153 | 142 | 4 | 704,882 | 4,922 | 1,532 | 45 (43 assets) |
| 1280 | 1 | 2876 | cookie paragraph | 154 | 143 | 4 | 727,090 | 4,914 | 1,975 | 45 (43 assets) |
| 1280 | 2 | 2900 | cookie paragraph | 154 | 143 | 4 | 727,090 | 4,890 | 1,948 | 45 (43 assets) |
| 1280 | 3 | 2892 | cookie paragraph | 154 | 143 | 4 | 727,090 | 4,874 | 1,947 | 45 (43 assets) |

The initial `/explore` paint is inside the 4000 ms slow-4G budget (2.88–2.92 s). The drawer opens
1.5–2.0 s after the row is clicked and loads 43 assets (~75 KB) on the first tap: `useAskComposer`
(28 KB), `OpenToReferralsPrompt` (7.7 KB), `WarmFirstSection` (3.7 KB), `warmPathFinder` (3.2 KB),
`RequestShareSheet` (3.2 KB), `AskInviteSheet` (2.5 KB), `ExploreAskDrawer` (2.3 KB), `vouchEvidence`
(2.2 KB), `ResumeAutofillBanner` (2 KB), `referralPacket` (1.7 KB) and 33 smaller chunks.

## Attribution

- **`/api/company-referrals/access` (3.2–4.8 s on the device) is not the paint's gate.** `GoalAppShell`
  calls `useReferrerAccess()` on every signed-in page (`staleTime: 0`), which fires the read on mount;
  the shell renders its children regardless of the verdict (`verifiedReferrer` only changes the nav and
  the identity line). The endpoint is slow because it does `resolveIdentity`, `loadAccess`
  (`getVerifiedWorkEmailAccess` + `attachCompanyIdentities`) and the `referrerSessionPasses` gate
  (employment read plus session proofs) on every call. It is the slowest API call, not a blocking one.
- **The device LCP element is the ask drawer's privacy paragraph**, painted when the drawer opens. Its
  gate is the drawer's 43-asset chunk graph (~75 KB, ~1.5 s on slow 4G) loaded on the first tap, plus the
  slow `/api/companies` directory read (138 KB; 4.2 s in the local capture) that gates the company row.
- **The 162 `/assets` requests** are the 60 preloads in `explore.html` (314 KB raw), the lazy chunks
  mounted with the page, and the 43-asset drawer graph.

## Fix

- `client/src/hooks/useReferrerAccess.ts`: `useAfterFirstPaint()` and `useReferrerAccess({ defer: true })`
  start the verdict read after the first paint (idle callback, 1500 ms timeout, else the next frame plus a
  macrotask). The hook keeps its existing "checking" answer while deferred, so the visible sequence
  (Give a referral, then the verdict) is unchanged.
- `client/src/components/goal/GoalAppShell.tsx`: uses `useReferrerAccess({ defer: true })`.
- `client/src/pages/Explore.tsx`: warms the ask drawer chunk (`import("./explore/ExploreAskDrawer")`)
  after the first paint (idle callback, 2500 ms timeout), so opening a company does not wait for the
  43 assets. No visible content, layout, copy, URL or keyboard/screen-reader behavior changes.

## After

| Width | Sample | LCP (ms) | Requests | Transfer bytes | Row at (ms) | Drawer open (ms) | Requests after click |
|---|---|---:|---:|---:|---:|---:|---:|
| 390 | 1 | 2896 | 153 | 705,365 | 5,909 | 518 | 4 (2 assets) |
| 390 | 2 | 2884 | 153 | 705,365 | 4,888 | 925 | 7 (5 assets) |
| 390 | 3 | 2880 | 153 | 705,365 | 5,382 | 480 | 7 (5 assets) |
| 1280 | 1 | 2880 | 154 | 727,573 | 5,393 | 451 | 7 (5 assets) |
| 1280 | 2 | 2916 | 154 | 727,573 | 5,394 | 445 | 7 (5 assets) |
| 1280 | 3 | 2892 | 154 | 727,573 | 4,882 | 919 | 7 (5 assets) |

The drawer opens 0.45–0.93 s after the click (was 1.53–1.98 s) and the click now triggers 4–7 requests
(was 45): the drawer's chunk graph is warmed before the tap. The initial LCP and the total request count
are unchanged (2.88–2.92 s; 153–154 requests).

## Tests

- `client/src/hooks/useReferrerAccess.test.tsx`: red first — a deferred reader reports "checking" without
  fetching, then fetches once after the first paint and reports the verdict.
- `client/src/pages/explore/exploreDrawerWarm.test.tsx`: red first — rendering `/explore` imports the ask
  drawer chunk after mount without opening the drawer.
- Focused: `useReferrerAccess`, `useReferrerAccess.codeRequired`, `explore`, `exploreDrawer`,
  `goalAppShell.*` (6 files, 57 tests) and the new suites pass; `pnpm check` passes.

## Unverified

The signed-in access-read deferral is not measurable in the signed-out local capture. The live proof is a
real-device BrowserStack run on the same `ios-large` profile showing the `/explore` paint inside the
device budget, with the session id and build name recorded; the QA filer closes #4994 on that pass
(D-409). Only that closure counts as live proof.

## Instrument: naming the boot layer on the real iPhone (D-1212 (3)(c))

Run 51913865581 (26 Dec, page build `b0fee6539`) read `ios-large` `/explore` LCP 136 ms with
`lcp_element=detached 18785px², removed before the read by an unknown layer` and
`app_mounted_ms=not reported`, while Android Chrome in the same run read `app_mounted_ms=251` and a
named element. The init script (`page.addInitScript(installPerformanceObservers)`) can arrive after the
app mounted on the real iPhone: the boot layer is gone and `__swMounted` is already true, so the setter
never fires and the boot-layer observer starts after the removals.

The prerendered snapshot now carries `BOOT_TIMING_SCRIPT` (`scripts/prerender-public-pages.tsx`), an
inline script that runs while the HTML is parsed, before the app bundle. It installs the `__swMounted`
setter and a MutationObserver on `document` that records when `#sw-static-shell` and
`[data-skipwait-snapshot]` leave the page. `installPerformanceObservers` keeps those readings when it
arrives late instead of resetting them. Red-first tests: `scripts/deviceLcpCutoff.test.ts` (late init
script keeps the page's boot timing and names the buffered detached paint's layer from it) and
`scripts/prerenderOutput.test.ts` (the `/explore` snapshot carries the script once; bare shells stay
untouched; the script records the mount and both removals).

Local engine probe (built `dist/public/explore.html` served locally, init script injected only after
the app mounted, viewport 390×844): WebKit recorded `__appMountedAt=343`, `__bootGone={shell:548,
snapshot:378}` with the inline script already gone with the snapshot from `#root`; the late
`installPerformanceObservers` kept both values and read LCP 620 ms on `p "Ask a verified employee…"`.
Chromium recorded `appMountedAt=195.7`, `bootGone={shell:379.9, snapshot:229.1}` and read LCP 424 ms.
That proves the page-side recording and late-init preservation in a real WebKit engine; the
`ios-large` run after deploy remains the D-1212 (3)(c) proof.

### Real-device reading (28 Dec 2026, D-1212 (3)(c))

Automatic nightly run [52186703604](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52186703604)
(27 Dec 23:15Z, build `skipwait-devices-52186703604`, BrowserStack build
`1bc41886c00b67bf4090efa566ba354d3c39a842`), `ios-large` (iPhone 16 Pro Max, Safari, BrowserStack),
`ask-and-accept` session `2b67fc5197ad4647cddedc5091c82d19934d837c` (passed), live page build
`cacfe9dda51e539fd28ecc4bbd855e7ce9acfef6` (contains `238edd37c`, `80e9783cc` and `a618c43fb`):

- `/explore` LCP **891 ms** (device budget 2.5 s), `cls=0`, `fcp=891`, `ttfb=798`, `lcp_cut_at_input_ms=17928`.
- `lcp_element=detached 19175px², painted by the prerendered snapshot (removed at 899 ms)`, `app_mounted_ms=889`.
- 156 requests (116 assets, 25 own API, 10 third-party, 1 image; 6 of 156 over 1 s), slowest
  `/api/company-referrals/access` 2832 ms.

The same named layer and mount time read on the next live page build `ec9e09781` in manual runs
`52203045307` (846 ms / `app_mounted_ms=844`, session `c8060ff0806059b7110d46368696f900abc64051`) and
`52200703922` (956 ms / `app_mounted_ms=954`). #4994 is closed; the reading is recorded on the issue
and the row is `done` (D-1950).
