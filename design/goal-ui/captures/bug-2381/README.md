# #2381: the landing header's "How it goes" and "Fair rules" links

**Before** (`before-live-how-it-goes-*.png`): https://skipwait.me/ signed out, Dec 9 2026, web `git-commit`
`f81e12ab9bc079a7685a4fb6d4a3d3c705da0529`, fresh Chromium context per click, after the page had mounted. Two runs
gave the same numbers. The address gains the hash, the page stays on the hero, and on phones the Menu closes and
nothing else happens.

| Viewport | Link | Hash after click | `scrollY` | Section top in viewport |
|---|---|---|---|---|
| 1280×800 | How it goes | `#how-it-goes` | 0 | 834 px (below the fold) |
| 1280×800 | Fair rules | `#fair-rules` | 0 | 1088 px |
| 390×664, in Menu | How it goes | `#how-it-goes` | 0 | 1056 px |
| 390×664, in Menu | Fair rules | `#fair-rules` | 0 | 1662 px |

**After** (`after-*.png`): the production build of this branch (`pnpm build`, `dist/public` served as static files,
no API), same script, same viewports, two runs with the same numbers. Each click lands the section at the top of the
viewport and the phone Menu closes.

| Viewport | Link | Hash after click | `scrollY` | Section top in viewport |
|---|---|---|---|---|
| 1280×800 | How it goes | `#how-it-goes` | 834 | 0 px |
| 1280×800 | Fair rules | `#fair-rules` | 1088 | 0 px |
| 390×664, in Menu | How it goes | `#how-it-goes` | 1056 | 0 px |
| 390×664, in Menu | Fair rules | `#fair-rules` | 1662 | 0 px |

Cause: the mounted header rendered the two same-page links through the router's `Link`, which answers a click with
`history.pushState`. That changes the hash and never runs the browser's fragment navigation. They are plain anchors
now, the same markup the prerendered snapshot already served; "Give a referral" stays a router link.

Regression: `client/src/pages/goal/home/globalLanding.test.tsx`, "global landing header section links (BUG-2381)".

Not changed here, seen while checking: a direct visit to `/#how-it-goes` or `/#fair-rules` lands on the section at
1280 but stays at the top at 390, before and after this fix (the phone landing does not carry the snapshot's scroll
position across mount). The local build has no API, so nothing signed-in was exercised; the header is signed-out only.
