# #2387: the cookie notice over the landing's Search commit

**Before** (`before-live-*.png`): https://skipwait.me signed out, no stored cookie choice, Dec 9 2026, fresh Chromium
contexts. Measured three times with the same numbers (06:21Z twice on web `f81e12ab9`, 07:00Z on web `1e842a155`).
The topmost element at the Search button's centre was the cookie notice.

| Page and window | Notice (x, y) | Commit (x, y) | Commit covered | Search field covered |
|---|---|---|---|---|
| `/` 1366×768 | 395–971, 598–744 | Search 522–622, 623–671 | **100%** | 27% |
| `/` 1280×800 | 352–928, 630–776 | Search 518–618, 613–661 | **65%** | 23% |
| `/` 1440×800 | 432–1008, 630–776 | Search 526–626, 631–679 | **100%** | 20% |
| `/` 1536×730 | 480–1056, 560–706 | Search 574–674, 631–679 | **100%** | 20% |
| `/how-it-works` 320×568 | 0–320, 435–568 | Find your company, 426–474 | **81%** | none on the page |

One page per route resized through 15 widths (641 to 1920) × 6 heights (600 to 1080) on live: the notice's box met
the commit or the search field on the first screen at **40 of 90** sizes on `/`, 14 on `/explore` and 2 on
`/how-it-works`.

**After** (`after-*.png`): the production build of this branch with the live build's switches
(`VITE_COMPANY_TYPEAHEAD=true VITE_BYOR_LINK=true pnpm build`), `dist/public` served as static files, public
`GET /api/*` read from the live API as a signed-out visitor would, nothing written. Same 90-size walk per route, then
fresh loads at the sizes people have.

| Route | Sizes where the notice meets the first step or a control in its section | Where the notice sat (of 90) |
|---|---|---|
| `/` | **0** (was 40) | centred 34, docked right 37, in the page 19 |
| `/explore` | **0** (was 14) | centred 75, docked right 4, in the page 11 |
| `/how-it-works` | **0** (was 2) | centred 88, in the page 2 |
| `/es` | **0** | centred 41, docked right 29, in the page 20 |

| Fresh load | Place | Notice (x, y) | On top at the commit's centre |
|---|---|---|---|
| `/` 1366×768 | docked right | 922–1342, 574–744 | the commit |
| `/` 1280×800 | docked right, lifted above "Pause motion" | 836–1256, 590–760 | the commit |
| `/` 1280×720, 1440×800, 1536×730, 1920×800 | docked right | right edge, 170 px tall | the commit |
| `/` 1440×900 | docked right, lifted | 996–1416, 608–778 | the commit |
| `/` 1024×768 | docked right, lifted | 580–1000, 561–731 | the commit |
| `/` 1920×1080, 768×1024 | centred, as before | unchanged | the commit |
| `/` 700×600, 683×650 | in the page (end of the page) | not on the first screen | the commit |
| `/explore` 1366×768, 1280×800 and `/how-it-works` 1366×768 | centred, as before | unchanged | the commit |
| `/explore` 1024×600, 700×600 and `/how-it-works` 700×600 | in the page | not on the first screen | the commit |
| `/how-it-works` 390×664, 360×640 | pinned, as before | unchanged | the commit |
| `/how-it-works` 320×568 | in the page | not on the first screen | the commit |

Also passing on the built branch: "Pause motion" is never under the notice at any of the 360 size-and-route
combinations; "Essential only" works from the docked notice and removes it and its reserved space; the landing Search
then submits to `/explore?q=stripe`; no sideways scroll and no page errors.

The rule, in `client/src/components/CookieConsent.tsx`: the notice keeps clear of the page's first step (the black
commit with its search form or "Your next step" box, and every control in the section that holds it). It stays centred
where that is clear, docks to the right of a wide window where it is not, lifts just above a control it would only
touch from above, and joins the page's flow where no floating place is clear. It measures again when the window is
resized, on the next frame, when the fonts are in and when the page's height changes.

Regressions: `client/src/components/CookieConsent.placement.test.tsx` (18 tests).

Cost, stated plainly: where the notice joins the page it sits at the end of the page, so a visitor on a small window
(19 of the 90 landing sizes, none of them a usual laptop or tablet size) meets it only after scrolling. Optional
analytics stay off until someone accepts, so nothing is tracked in the meantime.

Every routed page that mounts the floating notice was walked: `/` with its `/es` and `/pt-br` landings, `/explore`
and `/how-it-works` (`GoalLanding.tsx` also mounts it, but that page is no longer routed).

Unverified here: nothing signed-in, no real device, no screen reader. The docked notice sits over the decorative
globe, which is a design choice a person should look at once.
