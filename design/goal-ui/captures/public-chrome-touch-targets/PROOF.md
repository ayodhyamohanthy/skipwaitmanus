# Public touch targets · D-1121 · 23 December 2026

**Local Chromium passed all 322 phone checks.** On `a363326c2`, every measured control contained a 44×44 CSS pixel target. Both production builds matched `1101e7f27` on desktop. The [default results](default/results.json) cover “Got it” and the [configured results](choices/results.json) cover “Essential only” and “Accept all”.

| Route | Measured controls | 320×568 default / configured | 390×844 default / configured | 1280×900 unchanged per build |
| --- | --- | ---: | ---: | ---: |
| `/` | 16 footer links + phone cookie bar | 17 / 18 | 17 / 18 | 16/16 |
| `/how-it-works` | Header logo + 16 footer links | 17 / 17 | 17 / 17 | 17/17 |
| `/pricing` | Logo + Home + 9 policy links | 11 / 11 | 11 / 11 | 11/11 |
| `/privacy` | Logo + Home + 9 policy links | 11 / 11 | 11 / 11 | 11/11 |
| `/what-is-skipwait` | Same 11 + 13 related guides | 24 / 24 | 24 / 24 | 24/24 |
| **Passed** | **Zero missed pixels, overlaps, clipping or horizontal overflow on phones** | **80 / 81** | **80 / 81** | **79/79** |

The landing has its own logo. The counts exclude it, badges, prose links, globe cards, the floating cookie card and the four header controls checked separately below. Each occurrence counts once per viewport and build.

## What changed

- The inherited `e944a1854` test file failed **8/8** against the unmodified components on `e5a663ff5`. The [browser regression check](capture.mjs) in `04a263235` caught issues the initial classes missed. At 320px, a two-line guide missed 1,100 of 1,936 points and each bar button lost its bottom 44 points. Some hit areas covered Privacy. On desktop 32 footer boxes and 16 additional hit areas changed.
- The corrected components passed **321/321 tests in 24 focused suites** on the `586a30bb0` integration. The subsequent `1101e7f27` integration supplied the matching baseline for both builds. `pnpm check`, the token audit, migration lint and deployment-trigger check passed on `a363326c2`.
- On all four `PublicNav.tsx` pages, 320px went from two rows (77px) to one (57px). At 390px the header stayed one row (57px). The logo is 101.70×44, Pricing, Plans and Menu are 44×44, and Sign in is 44×44 at 320 and 50.30×44 at 390. Gaps from left to right are 10.30/8/8/8px and 42/8/8/8px respectively. A separate check measured all five visible controls in the closed header.
- The wrapped guide now has one 280×40 box with a 280×44 hit area at 320. Home expands from 37.19×20 to 44×44. The bar buttons stay 32px high with 44px hit areas. Their usable widths are 65.55px for [Got it](default/home-320-bar.png), 126.42px for Essential only and 97.94px for Accept all.

## Selected captures

Each pair shows the earlier local `e5a663ff5` crop followed by `a363326c2`. The six source components were identical on `e5a663ff5` and `1101e7f27`. Single links show the candidate. The desktop header and pricing footer crops also matched pixel for pixel.

| Component and route | 320px | 390px | 1280px |
| --- | --- | --- | --- |
| `PublicNav.tsx` · `/how-it-works` | [Before](before/how-it-works-320-header.png) / [After](choices/how-it-works-320-header.png) | [Before](before/how-it-works-390-header.png) / [After](choices/how-it-works-390-header.png) | [Before](before/how-it-works-1280-header.png) / [After](choices/how-it-works-1280-header.png) |
| `LandingProofSections.tsx` · `/` | [Product before](before/home-320-Product.png) / [After](choices/home-320-Product.png) | [Legal before](before/home-390-Legal.png) / [After](choices/home-390-Legal.png) | [All columns](choices/home-1280-footer.png) |
| `CookieConsent.tsx` · `/` | [Before](before/home-320-bar.png) / [After](choices/home-320-bar.png) | [Before](before/home-390-bar.png) / [After](choices/home-390-bar.png) | Phone bar absent |
| `GoalStaticFrame.tsx` · `/pricing` | [Before](before/pricing-320-footer.png) / [After](choices/pricing-320-footer.png) | [Before](before/pricing-390-footer.png) / [After](choices/pricing-390-footer.png) | [Before](before/pricing-1280-footer.png) / [After](choices/pricing-1280-footer.png) |
| `GoalPolicyPage.tsx` · `/privacy` | [Before](before/privacy-320-breadcrumb.png) / [After](choices/privacy-320-breadcrumb.png) | [Home](choices/privacy-390-breadcrumb.png) | [Home](choices/privacy-1280-breadcrumb.png) |
| `GoalGuidePage.tsx` · `/what-is-skipwait` | [Before](before/what-is-skipwait-320-wrap.png) / [After](choices/what-is-skipwait-320-wrap.png) | [Guide](choices/what-is-skipwait-390-wrap.png) | [Guide](choices/what-is-skipwait-1280-wrap.png) |

## Reproduce locally

Use two clean, dependency-installed checkouts with Playwright Chromium available. Run from `a363326c2` with `1101e7f27` in a sibling directory named `baseline`. Use a fresh output directory.

```bash
set -e
out=$(mktemp -d)
runner=design/goal-ui/captures/public-chrome-touch-targets/capture.mjs
export VITE_MIXPANEL_TOKEN='' VITE_ANALYTICS_ENDPOINT='' VITE_ANALYTICS_WEBSITE_ID='' VITE_SENTRY_DSN=''
for mode in default choices; do
  export VITE_CLARITY_PROJECT_ID=''
  flag=''
  if [ "$mode" = choices ]; then
    export VITE_CLARITY_PROJECT_ID=test-project
    flag=--choices
  fi
  (cd ../baseline && pnpm build)
  pnpm build
  node "$runner" $flag --baseline ../baseline/dist/public --out "$out"
done
```

Playwright 1.62.1 used fresh signed-out Chromium 151.0.7922.34 contexts, 1×, en-US, reduced motion, and loopback assets only. API reads received local 503s. External requests, writes, service workers and WebSockets were blocked. After mounting and font loading, [measureHitArea](measure-targets.mjs) checks one rectangle per control, accounting for the padding box of a centered `::after`. It rejects fragmented links and checks viewport and ancestor clipping, overlaps, nine interior points and all 1,936 CSS pixel centers in the centered square. This samples browser hit ownership at 1×. Desktop comparison checks document coordinates, control fragments, hit and text rectangles, labels, link paths and page regions.

## Deployed baseline only · 23 December 2026 UTC

Public GETs on [skipwait.me](https://skipwait.me/) served web `1cc21ed7e`. From 04:04:43.717 to 04:04:46.987, curl and jsdom with scripts disabled found HTTP 200, canonical, H1, JSON-LD and footer links on all five routes. The home source contained two main elements. Source counts alone cannot establish visibility. With JavaScript enabled, 15/15 route and viewport combinations mounted without horizontal overflow or uncaught page errors (04:10:24.550–04:11:25.535). All nine role-based clicks reached the expected URL and H1 (04:10:28.740–04:11:17.103). At each width the path was footer “What is skipwait.me” → breadcrumb Home → footer Privacy.

The 390×844 lab comparison measured the fraction of visible footer text links with CSS boxes at least 44×44. It excluded icons, images and hidden labels. Three round-robin samples gave the same counts each time. This comparison covers only these pages and does not measure expanded hit areas or field performance.

| Source | Sample times (UTC) | Passed each round | Median |
| --- | --- | ---: | ---: |
| [SkipWait](https://skipwait.me/) | 04:10:28.683, 04:10:38.439, 04:10:41.322 | 0/16 | 0% |
| [W3C](https://www.w3.org/) | 04:10:33.414, 04:10:38.857, 04:10:41.651 | 7/13 | 53.8% |
| [MDN](https://developer.mozilla.org/en-US/) | 04:10:33.848, 04:10:39.116, 04:10:41.974 | 0/22 | 0% |

The two-peer median was 26.9%. W3C led at 53.8%. SkipWait's own target is 100%.

**Verification limits.** The production-only BrowserStack run `skipwait-devices-51240716599` failed on iOS while waiting for sent confirmation. It was not dispatched again. Full CI, signed-in journeys, real devices and deployment of this candidate remain unverified here.
