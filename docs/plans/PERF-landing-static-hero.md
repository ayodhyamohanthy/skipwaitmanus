# PERF-landing-static-hero: the hero stops belonging to React

Owner instruction, 23 Dec 2026: "The hero region stays prerendered and React never renders it.
React mounts a sibling container below. One h1 on the page, not two."

## Why the shape has to change rather than shrink

Baseline on production `586a30bb0`, Lighthouse 12.8.2, mobile, simulated 4G with 4x CPU, three
cache-busted runs at 09:52 IST: performance 59 / 65 / 68, LCP 7.0 / 5.0 / 5.0 s, FCP 3.0 s in all
three, TBT 381 / 416 / 212 ms, CLS 0.00115, 745-775 KB, bootup 1,801 ms, main-thread work
5,529 ms at 4x throttle. The LCP element is the hero line.

The hero cannot paint at 2.5 s while React owns it: React needs about 3 s of main-thread work on
this profile before its first commit, and any repaint React does after an early snapshot paint
becomes the new LCP candidate. Hydration would keep the paint, but the desktop snapshot is a
hand-written HTML string (`scripts/prerender-public-pages.tsx:241`), not React's output, so
`hydrateRoot` would mismatch on the first element and client-render the subtree.

## What the island needs, in the order it constrains the design

1. **Where `#root` sits.** `renderPublicPage` (`scripts/prerenderSeo.ts:129`) replaces
   `<div id="root"></div>` with the snapshot. The landing's landmarks are
   `<div class="sw-landing"><header/><main id="main-content">…</main>…</div>`, and both landing
   components (`GoalLandingV9`, `GoalMobileLanding`) render that structure themselves. A static
   hero outside `#root` therefore sits outside React's `<main>`, which puts hero content outside
   the main landmark unless `#root` itself moves inside the prerendered `<main>`. That is the one
   structural decision in this change:
   - **(a) Hero outside `main`.** Smallest diff: prerender emits the header and hero before
     `#root`, React renders `<main>` with everything below. Costs the landmark contract: the hero
     is then not inside `main`.
   - **(b) `#root` inside the prerendered `main`.** Prerender emits the whole landing shell
     (`sw-landing` > header > main > hero > `#root`), React renders only the hero's siblings into
     `#root`, and the FAQ and footer move inside that `main` or into a second root. Keeps every
     landmark, and is the larger change: `index.html`'s `#root` placement, the reveal script's
     node lookups and the snapshot-parity test all move with it.
2. **One h1.** Both landing halves keep their own h1 today, mutually exclusive by width. With the
   hero static, `GoalLandingV9` and `GoalMobileLanding` must skip `LandingHeader` and `LandingHero`
   when the block is present, so exactly one h1 remains at any width.
3. **The reveal decides, not the markup.** The static block joins the existing mechanism: hidden
   under `html.sw-boot`, unhidden by `__swReveal`, and removed instead when the page is not the
   landing or the device is signed in (`__swSnapshotIsThisPage` plus the signed-in hint). A
   signed-in visitor must never see the landing first (D-414 rule 2).
4. **Locale twins.** `/es` and `/pt-br` are built from the same `landingSnapshot` and need the
   same split, or they keep today's behaviour and the change applies to `/` only. Decide
   explicitly; do not let them drift silently.
5. **No-JS search.** Already true and worth keeping pinned: `LandingBar` renders
   `action="/explore"` with `name="q"` while `modeOfText` says "search", which it does for empty
   and non-address text, so a visitor with JavaScript off submits a plain GET search. The inline
   `LANDING_HERO_MIRROR_SCRIPT` only upgrades it to `/ask` + `jobUrl` for link-shaped input, and it
   runs during parse, not on a fetch.
6. **The risk that decides whether this worked.** A later-painted element below the hero that is
   larger than the hero line takes LCP back; the story band is the candidate. Only the production
   measurement settles it.

## Acceptance

- Lighthouse 12.8.2, mobile, simulated 4G, 4x CPU, three cache-busted runs against production:
  worst-run LCP below tonight's 7.0 s **and** performance above tonight's 59. If it does not beat
  both, revert rather than keep a rearchitecture that bought nothing.
- The hero still submits a search with JavaScript disabled, proven by a real submit, not asserted.
- Exactly one h1 at 390 px and at 1280 px, in the HTML and after mount.
- Lands after the hero PR (#4854), one change to the hero at a time.
