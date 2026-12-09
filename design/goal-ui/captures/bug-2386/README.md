# #2386: a phone opening `/#how-it-goes` or `/#fair-rules` lands on the hero

> **This is a salvage branch, not the repair to land.** `Claude Code · a6eb` holds BUG-2386 and has its own repair
> on the task branch (`useKeepLandingPosition`, pushed Dec 9 09:00Z). This branch keeps a second, independent
> implementation (`useLandingArrival`) and its measurements, built before that claim by `Claude Fable 5.2 · b6f0`
> in an owner-directed session, so the work is not lost (the picker's rule for commits on a task another session
> holds). Both found the same cause. Prefer the holder's repair: it also leaves the browser's own glide alone when
> it is already under way, a case this implementation does not handle (it still calls `scrollTo` with a recorded
> mid-glide position, as main does). An independent build of the holder's branch at `47ee44740`, measured with
> `tools/capture.mjs` from this folder, landed both sections at 390×664, 320×568 and 1280×800 in two runs each.

**Before** (`before-live-*.png`): https://skipwait.me signed out, Dec 9 2026 07:58Z, web `git-commit`
`6f634b6e5f31d8fafffa13eb1284ed6234698934`, API `/api/health/ready` `f81e12ab9bc079a7685a4fb6d4a3d3c705da0529`
(ready). A fresh Chromium context per visit, measured 2.5 s after the page mounted. Two runs gave the same numbers.

| Viewport | Address | `scrollY` | Section top in viewport |
|---|---|---|---|
| 390×664 | `/#how-it-goes` | 0 | 1056 px (below the fold) |
| 390×664 | `/#fair-rules` | 0 | 1662 px |
| 320×568 | `/#how-it-goes` | 0 | 1053 px |
| 320×568 | `/#fair-rules` | 0 | 1682 px |
| 1280×800 | `/#how-it-goes` | 833 | 1 px |
| 1280×800 | `/#fair-rules` | 1087 | 1 px |

**After** (`after-*.png`): the production build of this branch (`pnpm build`, served by the local server with the
placeholder settings `scripts/e2e-server.mjs` uses, no database), same script, same viewports, two runs with the
same phone numbers. The local server answers pages with the API's own policy, which blocks the snapshot's inline
scripts; the browser was told to allow them, as production's Pages policy does (`functions/_middleware.ts`).
Everything measured on this branch is from the build after rebasing onto main `33e8113b`.

| Viewport | Address | `scrollY` | Section top in viewport |
|---|---|---|---|
| 390×664 | `/#how-it-goes` | 1056 | 0 px |
| 390×664 | `/#fair-rules` | 1662 | 0 px |
| 320×568 | `/#how-it-goes` | 1053 | 0 px |
| 320×568 | `/#fair-rules` | 1682 | 0 px |
| 1280×800 | `/#how-it-goes` | 833 | 1 px |
| 1280×800 | `/#fair-rules` | 1088 to 1090 | 0 to -2 px |

## The issue said 1280 works. It mostly does.

24 further visits to `/#how-it-goes` at 1280×800, each in a fresh context:

| | On the section | On the hero (`scrollY` 0, section 834 px down) |
|---|---|---|
| Live, web `6f634b6e5` | 21 | **3** |
| This branch | 24 (`scrollY` 833 or 835, section top 1 or -1 px) | 0 |

A traced live visit that failed: `DOMContentLoaded` at 327 ms, the app replaced the snapshot at 348 ms, `load` at
352 ms, and no scroll ever happened. A traced live visit that worked: the app mounted at 222 ms and the browser's
own smooth scroll ran from 222 ms to 656 ms.

## Cause

The landing relied on the browser's own fragment scroll, and that scroll does not survive the way the page boots.

1. **On a phone it can never happen.** The prerendered page holds the desktop and the phone landing at once
   (`landingSnapshot` in `scripts/prerender-public-pages.tsx`), and both carry `id="how-it-goes"` and
   `id="fair-rules"`. A fragment goes to the first element with that id. That is the desktop copy, which is
   `display:none` below the `gdesk` breakpoint, so there is nothing to scroll to. With JavaScript switched off the
   same phones open at the top on the live site too (`scrollY` 0, sections 1056 and 1662 px down at 390; 1005 and
   1634 px down at 320), while 1280 lands on the section (833 and 1087).
2. **On desktop it is a race with the mount.** The browser starts its scroll when parsing ends, which is when
   the app replaces the snapshot. When the app gets there first, the element the fragment pointed at is gone and
   the page stays on the hero: 3 of 24 live visits.
3. **Nothing in the app scrolled to the section.** `GoalLandingV9` only put back a position recorded on the
   snapshot and `GoalMobileLanding` did not do that either. Sharing that effect, as the issue suggests, would not
   have repaired the phone: its recorded position is 0.

## Repair

`client/src/pages/goal/home/useLandingArrival.ts`, used by both landings. It puts back a recorded position as
before. Otherwise, when the page is still at the very top and the address names an element of the mounted page,
it scrolls that element to the top at once, once per page load. A page the browser or the visitor has already
moved is left alone.

What a desktop visitor sees changes slightly: where the browser's scroll used to glide down for about 0.4 s
after the page appeared, the page now opens on the section. On the local build the app mounted before the
browser's scroll in every run, so every desktop number above is the repair's own scroll; the order in which the
browser goes first was traced on the live site only, where the page ends on the section without the repair.

## Also measured at 390×664, live before and this branch after

| Case | Live before | This branch |
|---|---|---|
| `/#how-it-goes` with the app held back 3 s (slow connection) | stays at 0 after mount | at the section 0.3 s after mount, still there 4.3 s after |
| Plain `/` | 0 | 0 |
| Visitor scrolls the snapshot to 700 before the app loads | 700 after mount | 700 after mount |
| Menu, then **How it goes**, then reload | section top 0 px after reload | section top 0 px after reload |
| Landing at 900, in-app to `/how-it-works`, scrolled to 400, Back (also at 1280×800) | back at 900 | back at 900 |
| Arrived on `/#how-it-goes`, scrolled back to the top, phone turned to 844×390 | not reachable (never arrived) | stays at 0 |

Two statements in #2386 did not hold when measured on the live site: a phone visitor who scrolled the snapshot
before mount is **not** sent back to the top (700 before and after), and a reload of `/#how-it-goes` does **not**
open at the top (the browser restores the position). The defect is the first visit: a typed, shared or bookmarked
address.

Regression: `client/src/pages/goal/home/useLandingArrival.test.tsx` (8 of its 14 cases fail on main).

## Tools (`tools/`, Playwright; run from the repository root)

`CHROME_BIN=<path>` picks a Chromium binary; unset, Playwright uses its own. For the local server pass the
allow-inline switch each tool documents, because its page policy blocks the snapshot's inline scripts and
production's does not. Never pass it for the live site.

| Tool | What it measures |
|---|---|
| `capture.mjs <baseUrl> <before-live\|after> <outDir> [--allow-inline]` | The tables above: both addresses at 390×664, 320×568 and 1280×800, with JavaScript on and off, twice each, with phone captures |
| `edges.mjs <baseUrl> <label>` | The six further cases |
| `desktop-visits.mjs <baseUrl> <label> <0\|1> [hash]` | Where `RUNS` fresh desktop visits end |
| `trace-desktop.mjs <baseUrl> [0\|1] [max]` | The timeline of a desktop visit that lands and of one that does not |
| `trace-mount.mjs <baseUrl> <label> <width> <height> [path]` | The timeline around the mount with the app held back |

## Not changed here

- **Before the app mounts, and with JavaScript off, a phone still shows the hero.** On a slow connection the
  section appears when the app mounts, not before. Removing that needs one landing tree in the snapshot instead of
  two, which is what the open draft #2340 does; this repair does not depend on it and its hook keeps working there.
- The duplicated ids also cover `landing-top`, `landing-heading`, `landing-company-search` and
  `landing-story-heading` in the snapshot. Not measured: whether a label or `aria-labelledby` resolves to the hidden
  copy on a phone before mount.
- Only Chromium was available here. Safari and Firefox were **not** run; the repair uses `scrollIntoView()` and
  an inline `scroll-behavior`, both long supported there, but that is from their documentation, not a measurement.
- Nothing signed-in was exercised: the local build has no database, and a signed-in visitor never sees the landing.
