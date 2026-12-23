# FIRSTVISIT-speed-a11y (§2.28): before/after evidence

Production builds measured locally with the live-QA slow-phone throttle (`scripts/liveQaNetwork.mjs`):
390×844, 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, cache disabled, service workers
blocked, Batched/Brotli-5 static assets, read-only API fixtures. Before = baseline `c7f60ca90`;
after = task branch head `3a88cafe4` merged with current `origin/main` and rebuilt. Pull request:
[#3024](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3024).

## First paint on a simulated slow phone (390×844)

`FCP` is the browser First Contentful Paint from the same production build; `firstRoot` is when the
React root becomes visible with content. Every page now paints something before 2.5 s.

| Route | Before FCP (ms) | After FCP (ms) | Before firstRoot (ms) | After firstRoot (ms) |
| --- | ---: | ---: | ---: | ---: |
| `/` (landing) | 1880 | 1892 | 1877 | 1889 |
| `/plans` | 3244 | 1132 | 3229 | 1128 |
| `/explore` | 2508 | 1296 | 2503 | 1294 |
| `/jobs` | 2872 | 1200 | 2871 | 1197 |
| `/pricing` | 2516 | 1276 | 2507 | 1270 |
| `/privacy` | 2884 | 1172 | 2877 | 1164 |
| `/explore/wipro` (bare app-shell fixture) | 3572 | 1264 | 3569 | 3734 |
| `/requests` | 3035 | 1284 | 3035 | 3087 |
| `/ask` | 4217 | 1268 | 4217 | 4477 |
| `/referrer-home` | 3030 | 1296 | 3030 | 3133 |
| `/inbox` | 2927 | 1272 | 2927 | 2998 |
| `/queue` | 3632 | 1280 | 3632 | 3714 |
| `/sign-in` | 3048 | 1324 | 3048 | 3155 |

Exact Lighthouse (13.9.0) mobile devtools-throttled FCP on the same fixture build:

| Route | Before FCP | After FCP |
| --- | ---: | ---: |
| `/plans` | 2520 ms | 2072 ms |
| `/explore/wipro` | 6570 ms | 2277 ms |

Mechanism: prerendered public snapshots (plus the company edge's `#root` document) reveal as soon as
their HTML is parsed when the canonical path matches, without waiting for React or the app bundle. Bare
route shells and fallback routes (which Pages serves from the landing HTML) show the neutral
`#sw-static-shell` skeleton. The landing keeps its existing signed-in early-reveal guard (D-414 rule 2).

## Horizontal overflow at ~680 px

`documentElement.scrollWidth` before and after, with 1280×900 viewport sizes for comparison:

| Route | Before at 680 px | After at 641 / 680 / 768 / 1023 / 1024 / 1280 px |
| --- | --- | --- |
| `/plans` | 768 px (overflowing currency switcher and plan price cells) | 641 / 680 / 768 / 1023 / 1024 / 1280 px |
| `/explore/wipro?open=1` (ask drawer open) | 720 px (240 px sidebar + 480 px drawer column) | 641 / 680 / 768 / 1023 / 1024 / 1280 px |

`GoalDrawer` now docks at 1024 px; narrower desktops use its existing sheet and `GoalShell` does not
allocate a third grid column below 1024 px. `PlansV2` stacks its heading row and uses a two-column
plan/top-up grid between 641 px and 1023 px, keeping four columns from 1024 px.

## Skip link and keyboard focus

- `client/index.html` adds `#sw-skip-link` (`Skip to main content` → `#main-content`) as the first
  focusable element before the app and static shell; visible on focus with a goal-token ring.
- `GoalShell` and `GoalStaticFrame` render `<main id="main-content" tabIndex={-1}>`; the global handler
  also finds the first visible `main` on frames that own their own landmark (landing, drawers).
- Headless Chromium at 390 and 1280 on `/plans`: first `Tab` lands on `Skip to main content` with a
  visible box; `Enter` moves focus to `MAIN#main-content` with `tabindex="-1"`.
- Same check on `/` at 390 and 1280 moves focus to the visible landing `MAIN` (`landing-top`).

## Axe (WCAG 2.0/2.1/2.2 A + AA)

`@axe-core/playwright` scans at 390 and 1280 over 40 built public HTML routes plus 7 dynamic routes
(`/explore/wipro`, `/sign-in`, `/requests`, `/ask`, `/referrer-home`, `/inbox`, `/queue`) = **94 page
views**.

- Before: `/employer` at 390 and 1280 failed `nested-interactive` (serious, 1 node) because
  `SignInButton` wrapped `GoalButton`, nesting `<button>` inside `<button>`; `/employer` was the
  scanned representative, and the same pattern existed across other goal sign-in gates.
- After: **0 violations across 94 views**. `SignInButton` now adopts a `GoalButton` child (marked
  `__skipwaitSignInTarget`) exactly as it already adopted literal `<button>` children, keeping one
  button, its styling, `data-g-primary`, and one `openSignIn` call.

## Tests and build

- Red first: 12 new tests failed before the implementation (boot/skip link, drawer/main landmarks,
  SignInButton/GoalButton adoption, PlansV2 narrow desktop); after: **146/146** focused tests across
  9 files pass on the merged branch (including `goalComposites`, boot tests, `routePreload`, prerender
  tests).
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `VITE_APP_ID=skipwait pnpm build` all pass.
- Local synthetic measurement, not live CDN proof; required CI and post-deploy live checks remain.
- No env, dependency, schema, API, money, privacy or login-rule change.
