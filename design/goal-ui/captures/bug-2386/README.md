# #2386: a direct visit to `/#how-it-goes` or `/#fair-rules`

Everything here is signed out, Chromium, a fresh context per visit, Dec 9 2026. "Opens on the section" means the
section's top edge is within 2 px of the top of the window once the page has stopped moving.

## Before (`before-live-*.png`)

https://skipwait.me, web `git-commit` `33e8113bf6eb73b9924526b9ea629d95707a7f0f`.

| Window | `/#how-it-goes` | `/#fair-rules` | `/es#how-it-goes` |
|---|---|---|---|
| Phone 390×664 | 0 of 4, page at its top | 0 of 4 | 1 of 4 |
| Phone 320×568 | 0 of 4 | 0 of 4 | 0 of 4 |
| Desktop 1280×800 | 4 of 4 | 3 of 4, one stayed at the top | 4 of 4 |

An earlier run of 6 visits each gave the same picture: phone 0 and 2 of 6, desktop 6 and 5 of 6.

## Cause

The prerendered page holds the landing twice: the desktop copy first (`hidden gdesk:block`) and the phone copy
second (`gdesk:hidden`). Both carry `id="how-it-goes"` and `id="fair-rules"`. A browser goes to the first element
with the id. Below 641px that copy is not displayed, so the browser has nothing to go to; the app then replaces
both copies and nothing reads the address again.

Shown by taking the app out of the picture (its scripts blocked, so only the prerendered page and the browser's
own jump were in play), on live:

| Window | Page as served | Same page, ids removed from the copy that is not displayed |
|---|---|---|
| Phone 390×664 `/#how-it-goes` | two elements with the id, the first has no box; stayed at 0 | went to the section (1056) |
| Phone 390×664 `/#fair-rules` | the same; stayed at 0 | went to the section (1662) |
| Desktop 1280×800, both | the first element is the displayed one; went to 833 and 1087 | the same |

At desktop widths the browser glides to the prerendered copy's section as the app mounts, and the glide carries
on across the mount. Two of 24 plain desktop visits stayed at the top; 35 more visits with event recording on
(some with slowed scripts or a slowed processor) all landed, so the order of events in those two was not caught. One more thing was caught: when the app mounted while
that glide was under way (mount held back by 150 ms and by 400 ms in the test browser), the old code scrolled back
to the position recorded so far and stopped the glide part of the way, 0 of 3 each (page at 536 to 634, and at
1053 to 1061, with Fair rules at 1088).

This corrects the cause written in the issue ("the phone landing does not keep the position across mount"): a
scroll made before the app mounted was already kept on a phone.

## After (`after-*.png`, `checks.txt`)

The production build of this branch (`VITE_COMPANY_TYPEAHEAD=true VITE_BYOR_LINK=true pnpm build`, served as static
files, public reads answered by the live API). 30 of 30 checks:

| Check | Result |
|---|---|
| Direct visit to `/#how-it-goes`, `/#fair-rules`, `/es#how-it-goes` at 390×664, 320×568, 1280×800 | 4 of 4 each (36 visits) |
| `/#fair-rules` with the app's scripts 1.5 s late, phone and desktop | 3 of 3 each |
| `/#fair-rules` with the mount held back 150 ms and 400 ms, phone and desktop | 3 of 3 each (desktop was 0 of 3 on live) |
| A wheel scroll to 1500 on the prerendered page before the app arrives, `/` and `/#how-it-goes`, phone and desktop | still at 1500 after the mount (the same on live) |
| Reload at `/#how-it-goes` after scrolling to 300 | back at 300, phone and desktop |
| `/`, `/#no-such-section`, `/#code=123456` | stay at the top, no page errors |
| Phone opened on the section, scrolled to the top, window widened past 641px and back | page does not move |
| After a direct visit to `/#fair-rules`: the How it goes link, then Back | section, then Fair rules again, phone and desktop |

What the mounted landing now does (`client/src/pages/goal/home/useKeepLandingPosition.ts`, used by the phone and
the desktop landing): on a fresh arrival the visitor has not scrolled, the first mount opens on the section the
address names, at once. If the page has already moved by then, that is the browser's glide to the same section,
and it is left to finish. In every other case the page goes back to the position recorded on the prerendered page,
as before, now at once rather than as a glide. Later mounts in the same page load never read the address again,
and a reload or Back/Forward is left to the browser.

Regression: `client/src/pages/goal/home/keepLandingPosition.test.tsx` (the same cases against both landings).

## Not changed, not verified

- The prerendered page still carries the two ids twice. Until the app mounts, a phone still shows the top of the
  page: with the scripts 1.5 s late the section appeared when the app mounted, not before, and with JavaScript
  off it never does. Opening on the section earlier would mean changing the prerendered page itself.
- Chromium only. Safari, Firefox, a real phone and a screen reader were not run.
- The local build has no API of its own, so nothing signed in was exercised; the landing is signed-out only.
