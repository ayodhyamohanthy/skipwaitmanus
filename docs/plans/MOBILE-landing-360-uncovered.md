# MOBILE-landing-360-uncovered: no e2e journey runs at 360 wide, so the landing front door and the phone layout are untested at the width where they broke

| Field | Value |
|---|---|
| Task / tier | `MOBILE-landing-360-uncovered` / Tier 2 |
| Lane / branch | `mobile-landing-360-uncovered` / `agent/queue/mobile-landing-360-uncovered` |
| Packet | `docs/plans/MOBILE-landing-360-uncovered.md` |
| Checked | main `d18064495`, D-1019 |
| Depends on | none |

## Why

The front-door split (`e2e/front-door.e2e.ts`, PR #4360) moved the landing-to-search transition
out of the long mobile real-api journey, and the coverage note in that PR had to say what the long
journey gave up. The answer, measured on main `d18064495`:

- The transition is still walked at **390x664** and **320x568** by
  `e2e/mobile-app-shell-release.e2e.ts:217`, which fills the landing field, clicks Search, then
  asserts `toHaveURL(/\/explore/)` and a visible `Search companies` field.
- **No e2e journey runs at 360 wide at all.** `grep -rn "width: 360" e2e/ client/ scripts/` on main
  `d18064495` returns nothing. The widths the suite uses are 390x664, 320x568 and 1280x800.

360 is exactly the width where the phone fixes were still wrong in the 17:24 report: the Menu panel
hung off the left edge and the install bar covered the first job row. The owner's standing rule is
that web, tablet and mobile are judged separately, and that a fix is not done until it is proven at
the width it failed at. A width with no journey in it can regress silently and still pass the gate.

## Fix

Add 360x780 to the phone viewport loop in `e2e/mobile-app-shell-release.e2e.ts` (and to the
install-bar and menu-panel journeys that already cover 390 and 320), so the same assertions that run
at 390 and 320 also run at 360: the landing search reaching `/explore`, the Menu panel staying
inside the viewport, and the install bar sitting above the tab bar without covering the first row.

Red first: with 360 added and no product change, the menu-panel and install-bar assertions must fail
on the current build; the fix is whatever makes them pass at 360 without moving 390 or 320.

## Not in scope

No change to what the journeys assert at 390 or 320, and no weakening of a strict layout check to
make 360 pass.

## Status

- MOBILE-landing-360-uncovered: in progress — Claude Code · d76a — 2026-12-22 — branch agent/queue/mobile-landing-360-uncovered — 360x780 joins the phone viewport loops so the landing search, the menu panel and the install bar run at 360 beside 390 and 320.
