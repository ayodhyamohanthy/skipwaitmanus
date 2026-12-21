# #2382: the cookie notice on `/explore` on phones

**Before** (`before-live-explore-*.png`): https://skipwait.me/explore signed out, no stored cookie choice, Dec 9 2026,
web and API `f81e12ab9bc079a7685a4fb6d4a3d3c705da0529`, fresh Chromium phone contexts. Two runs (06:17Z, 06:30Z) gave
the same numbers. The notice is pinned over the page, above the tab bar.

| Viewport | Notice (top to bottom) | Height | Share of screen | Text lines | "Find your company" (top to bottom) | What the notice covers |
|---|---|---|---|---|---|---|
| 390×664 | 475 to 608 | 133 px | 20% | 3 | 437 to 485 | the commit's lower 10 px, then the filter chips |
| 320×568 | 379 to 512 | 133 px | 23% | 3 | 481 to 529 | the Location field and all of the commit |

**After** (`after-explore-*.png`): the production build of this branch with the live build's switches
(`VITE_COMPANY_TYPEAHEAD=true VITE_BYOR_LINK=true pnpm build`), `dist/public` served as static files, public `GET /api/*`
read from the live API as a signed-out visitor would, nothing written. The notice is part of the page, after the first
step and any results it returned. Same words, same two choices, same Privacy link.

| Viewport | Notice (top to bottom) | Height | Share of screen | Text lines | "Find your company" (top to bottom) | Page controls under the notice |
|---|---|---|---|---|---|---|
| 390×664 | 518 to 602 (tab bar starts at 608) | 84 px | 13% | 2 | 437 to 485 | none |
| 320×568 | 562 to 663 (below the first screen) | 101 px | 18% of a screen, off the first one | 3 | 481 to 529 | none |
| 360×640 | 538 to 639 | 101 px | | 3 | 457 to 505 | none |
| 375×667 | 518 to 602 | 84 px | | 2 | 437 to 485 | none |
| 412×915 | 518 to 602 | 84 px | | 2 | 437 to 485 | none |
| 430×932 | 518 to 602 | 84 px | | 2 | 437 to 485 | none |
| 640×900 | 494 to 578 | 84 px | | 2 | 413 to 461 | none |

Also checked on the built branch, all passing:
- each choice is 32 px tall with a 44 px tap area that stops 7 px short of the Privacy link;
- keyboard order after the commit: Privacy, Essential only, Accept all;
- either choice stores itself, removes the notice without moving the commit, and a reload shows no notice;
- `/explore?q=stripe` at 390×664 (`after-explore-search-390x664.png`): the "Jobs at Stripe" results sit between the
  first step and the notice, so the commit and the first results are on the first screen;
- 1280×800 (`after-explore-1280x800.png`) keeps the floating card and its reserved space; narrowing to 390 swaps to the
  one in-page notice, a phone in landscape (844×390) gets the card again, never two notices;
- no sideways scroll and no page errors at any size.

Not what the issue's "10/10 fix" asked for, and why: it proposed shorter words on one line, at most 48 px tall. The
cookie wording is the owner's legal text (D-414 (7)), so the words are unchanged; with them the slimmest honest
layout is two lines and a row of choices (84 px at 390). A pinned bar of any height still covered the commit at
320×568, where the commit already ends 17 px under the tab bar, so the notice left the overlay instead.

Regressions: `client/src/components/CookieConsent.test.tsx` ("CookieConsent inline phone notice (BUG-2382)") and
`client/src/pages/explore.test.tsx` (the two cookie placements).

Unverified here: nothing signed-in, no real phone, no screen reader; the installed app's safe-area band is reasoned
from the code, not measured. At 320×568 the commit still ends 17 px under the tab bar with no notice at all; that is
the page's own layout and is not changed here.
