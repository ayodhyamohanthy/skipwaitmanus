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

   **Decided (owner, 23 Dec 2026): (b).** "Root inside the prerendered main. Take the day." The
   argument that settled it: (a) puts us back here in a week, and the next person re-derives it
   under time pressure and picks (a) because it is smaller.
2. **One h1.** Both landing halves keep their own h1 today, mutually exclusive by width. With the
   hero static, `GoalLandingV9` and `GoalMobileLanding` must skip `LandingHeader` and `LandingHero`
   when the block is present, so exactly one h1 remains at any width.
3. **The reveal decides, not the markup.** The static block joins the existing mechanism: hidden
   under `html.sw-boot`, unhidden by `__swReveal`, and removed instead when the page is not the
   landing or the device is signed in (`__swSnapshotIsThisPage` plus the signed-in hint). A
   signed-in visitor must never see the landing first (D-414 rule 2).
4. **Locale twins.** `/es` and `/pt-br` are built from the same `landingSnapshot`. **Decided:
   the same split for both.** If the twins keep today's behaviour they drift, and the drift stays
   invisible until a Spanish speaker lands on a page with different landmarks from the English
   one.
5. **No-JS search.** Already true and worth keeping pinned: `LandingBar` renders
   `action="/explore"` with `name="q"` while `modeOfText` says "search", which it does for empty
   and non-address text, so a visitor with JavaScript off submits a plain GET search. The inline
   `LANDING_HERO_MIRROR_SCRIPT` only upgrades it to `/ask` + `jobUrl` for link-shaped input, and it
   runs during parse, not on a fetch.
6. **The risk that decides whether this worked.** A later-painted element below the hero that is
   larger than the hero line takes LCP back; the story band is the candidate. Only the production
   measurement settles it.

## Open sub-decision inside (b): where the FAQ and the footer land

With `#root` inside `main`, everything React renders lands inside `main`: the story band and the
wall strip belong there, but the site footer does not, and today the FAQ sits after `</main>` as
well. Two ways to keep the outline honest: render the FAQ and footer through a portal into a
`#sw-tail` node the prerender places after `</main>`, or accept them inside `main` and state that
change. The portal keeps one React root and the current outline; it is the option to implement
unless the measurement or a test says otherwise.

## What must not regress: the crawler link block

`crawlerLinks` is assembled inside the landing snapshot and today sits after `</footer>`, outside
`main`, inside the `sw-landing` wrapper: the explore, company, info, guide, language and policy
link graph that the indexing audit counts. Moving `#root` must leave that block in the static
markup exactly where a no-JS crawler reads it today, and the parity and link-graph tests must
still pass on the combined output. If the move changes what a no-JS crawler sees, that is an SEO
regression on the pages the audit counts as indexed, and it gets named before the change lands,
not after.

## Acceptance

- Lighthouse 12.8.2, mobile, simulated 4G, 4x CPU, three cache-busted runs against production:
  worst-run LCP below tonight's 7.0 s **and** performance above tonight's 59. If it does not beat
  both, revert rather than keep a rearchitecture that bought nothing.
- The hero still submits a search with JavaScript disabled, proven by a real submit, not asserted.
- Exactly one h1 at 390 px and at 1280 px, in the HTML and after mount.
- Lands after the hero PR (#4854), one change to the hero at a time.
- The `main` landmark contains the hero on the rendered page, not merely somewhere in the DOM.
- The skip link still resolves to `#main-content` and lands on the hero region.
- Report what happens to the story band: whether it paints later and larger than the hero line and
  therefore takes LCP back.
