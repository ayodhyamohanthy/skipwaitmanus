# Device principles — the standing rules for every surface, and the check for each

Owner instructions, 21 Dec 2026, recorded here so nobody has to say them twice. Read this before any UI
work, next to `DESIGN.md` (visual contract) and `design/goal-ui/DOCTRINE.md` (interaction doctrine).
`DESIGN.md` still wins on brand: same colour, same type, same components. This file owns behaviour by
device and by surface.

A rule is met only when its check passes. "The screen looks fine" is not a check. If a rule cannot be
checked for a surface, say so and name the surface; do not tick it.

## 0. Detect the platform once

One module decides the platform and the surface, and everything else reads it. No component sniffs the
user agent for layout, and there is no third "mobile" variant that is neither iOS nor Android.

- Detector: `client/src/lib/devicePlatform.ts` — `platform(): "ios" | "android" | "web"`,
  `surface(width): "phone" | "tablet" | "desktop"`.
- Today the repo has eight user-agent reads and every one is a capability question (push support,
  passkey availability, install prompt, the landing bar's keyboard), not a layout question. Layout is
  breakpoint-driven (`sm:`, `gdesk:`) in one hybrid shell. Moving to a platform split means the
  detector above plus the components that consume it — the nav slot, the menu surface, the sheet, tap
  feedback — not a rewrite of the screens.
- Check: `rg -n "navigator.userAgent|navigator.platform" client/src --glob '!*.test.*'` returns only
  capability reads, and the layout components import the detector instead.

## 1. Phone rules (both platforms)

1. **Primary action within thumb reach**, low on the screen, not pinned to a top corner.
   Check: on the route at 360x780, the primary control's bounding box is in the lower half of the
   viewport, and a screenshot shows it reachable with one hand.
2. **Every interactive target at least 44x44**, including chips, icon buttons, the currency toggle and
   anything inside a list row.
   Check: measure each target's box on the route; every one is >= 44x44 CSS px. Report the count.
3. **Safe-area insets respected top and bottom**, including the home indicator, so nothing sits under
   the iOS toolbar.
   Check: computed `padding-top`/`padding-bottom` include `env(safe-area-inset-*)`, and a capture in a
   standalone/installed context shows no control under the bar.
4. **One primary action per screen**; secondary actions are visually quieter than it.
   Check: count solid-ink commit controls on the route. More than one fails.
5. **Native patterns, not shrunk desktop controls**: a real sheet or panel for menus, a proper back
   control, no hover-only affordances, no tiny dropdowns.
   Check: every menu opens a panel or sheet with its own surface and a way to close it; no action is
   reachable only by hover; no `<select>`-sized control is the only way to choose.
6. **Controls keep their position between screens** — the same slot does the same job everywhere. This
   is the rule behind the contextual right-hand slot below.
   Check: the right-hand slot's box is identical on the list and the detail screen of the same journey.
7. **No horizontal scroll, no clipped text, no layout that depends on 390 and breaks at 320.**
   Check: at 320x700 and 360x780, `document.scrollingElement.scrollWidth <= clientWidth`, and no
   element's text is clipped by its own box.

## 2. Platform split

Detected from the device, not guessed. Where the two disagree, the platform wins on interaction and
`DESIGN.md` wins on brand.

**iOS** — Apple's own guidance:
- A back chevron on the left as well as the contextual right-hand slot.
- Sheets with a drag handle.
- Large-title scroll behaviour.
- Edge-swipe back works.
- The home-indicator inset is respected.

**Android** — Material:
- A top app bar with the platform back affordance.
- Both the system back gesture and the back button work.
- Ripple on tap.
- A bottom sheet rather than an iOS-style drawer.
- Dynamic colour is left alone, never forced.

Unchanged on both: the 44px rule and the safe-area rule stay global. The split shows in the back
control, the menu surface and the tap feedback.

Check: on a real iOS device or simulator and on Android, walk one journey and record for each bullet
whether it holds. A platform bullet that was not walked on that platform is unverified, not passed.

## 3. Surfaces: web, tablet, phone

Each is judged on its own. A phone layout stretched to tablet width, or a desktop layout squeezed onto
it, is the failure case.

**Desktop web**: pointer affordances, hover and focus states that exist, keyboard navigation with
visible focus rings, denser information, multi-column layouts, and no touch-sized controls pretending
to be desktop.

**Tablet**: its own layout — two-pane where the flow allows it, larger touch targets than desktop,
actions reachable for a held device, and a real answer for landscape as well as portrait.

**Phone**: rules 1-7 above plus the platform split.

Check: for each surface, one capture in portrait and, for tablet and desktop, one in landscape, on the
same route, with the layout named. A surface with no capture is unverified.

## 4. The contextual right-hand slot

The hamburger sits on the right, and in that same position it becomes a back control once the person is
inside any journey. The slot is contextual and never moves.

- Same position and same size in both states, so nothing shifts when the control swaps.
- Applies to every journey, not just jobs: job detail, the ask flow, plan and credit steps, referral
  status, company pages, and anything else more than one step deep.
- "Inside a journey" is defined once, in one place (`client/src/components/nav/journeyDepth.ts`), as a
  list of journey prefixes with the parent route for each. Not per screen.
- **Back is a link to the journey's own parent route from that list, never `history.back()`.** A
  journey entered by a deep link or refreshed mid-journey has no history, and a shared job link must
  not hand someone a control that leaves the site.
- A route with no sensible parent does not go on the list. If a route needs a parent that does not
  exist, that is a route-shape decision for the owner, not something the list invents.

Check: at 360 and 390, capture the swap on a real path (jobs list, into a job, back out) and confirm
the slot's box is identical in both states; a test asserts the Back href on a journey path with no
history.
