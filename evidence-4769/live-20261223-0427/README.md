# #4769 live evidence, 23 Dec 2026, 04:27 UTC

What this is: the fixed plan cards on live https://skipwait.me/plans, captured as a
signed-out visitor in a cloud Chrome session (config-c, cookies not saved). Both
shots show the plan card's own actions on screen while the availability answer is
still outstanding, which is the change e2928d20b made.

- `plans-cart-route-1280.png` - 1280x720 desktop viewport
- `plans-cart-route-390.png` - 390x844 mobile viewport (Chrome mobile emulation, not a
  physical device)

What both show: "Claim Early to Mid", "Claim Mid to Senior" (the featured black
commit) and "Apply" for the by-application plan are rendered and enabled, with the
quiet "Checking availability…" note under the two priced cards. Before the fix the
card returned early in that state with no button at all.

What these images do NOT show, and must not be read as showing:

- They are not a reproduction of the slow offer. Making live production take 20
  seconds on `/api/chargebee/banded/offer` is not something we do to a live site, and
  the cloud browser cannot hold a single route. The stall itself is reproduced in CI
  against the pre-fix commit (workflow "QA plans slow offer (harness proof)", run
  51245640921), where the same journey fails on the parent build and passes on the fix.
- They do not show a cart being created or money moving. The assertion, in CI and
  here, is that a route to a cart exists.
- Mobile is a 390x844 Chrome emulation, not a physical device.

Live bundle checked at the same time: `assets/PlansV2Connected-Dd-MVmu2.js` contains
the post-fix copy "We check availability again before you pay" and does not contain
the pre-fix "Checking whether this plan is on sale", so live is serving a build with
the fix in it.
