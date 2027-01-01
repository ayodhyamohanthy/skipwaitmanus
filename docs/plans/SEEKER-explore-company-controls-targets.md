# SEEKER-explore-company-controls-targets: three phone controls on /explore and the company page are under the 44x44 target rule

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9997.md) · `agent/queue/seeker-explore-company-controls-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** On a phone, the Clear button beside the `/explore` location field is 39.2 px wide, the company page's only way into job filters ("Filters") is 42.1 px wide, and the Connections.csv consent line under "People you already know" is 40 px tall — all under the owner's measured 44x44 phone-target rule.

## Evidence (29 Dec 2026; origin/main `db442ccbb`; live https://skipwait.me `/explore` and `/explore/stripe` at 390x844 and 320x568 signed out, web `c9ebfc765d`; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target is at least 44x44 CSS px, including chips, icon buttons, the currency toggle and anything inside a list row; the check measures each target's box on the route.
- **`/explore` location Clear button — 39.2x48.** `client/src/components/location/LocationPicker.tsx:59`: `{value ? <GoalButton type="button" variant="ghost" touch="large" aria-label={`Clear ${label.toLowerCase()}`} onClick={…}>Clear</GoalButton> : null}`; `/explore` passes `label="Your location"` (`client/src/pages/Explore.tsx:540`). No `className`, no `min-w-*`, no `g-hit`. Live `/explore` (redirects to `/explore?location=India`; the default place is set so the button renders) at 390x844 and 320x568: **39.2x48**; at 1280x900 39.2x40 (out of phone scope).
- **Why it is 39 px wide.** `client/src/components/goal/GoalButton.tsx:31` `SIZES.md = "h-(--g-control-h) px-[14px]"`; `:54-56` adds `max-gdesk:h-11` (default) or `max-gdesk:h-12` (`touch="large"`) and no phone minimum width. "Clear" (5 letters, `text-g-label` 14 px) plus 2x14 px padding and 2x1 px border = 39.2 px. The same arithmetic made the `/invite` icon button 38 px, fixed in D-1470 (`REFER-invite-copy-target`, commit `71be94dd20`) by adding `max-gdesk:min-w-11` at the call site.
- **Company page Filters toggle — 42.1x44.** `client/src/pages/explore/CompanyJobs.tsx:230`: `<GoalButton variant="outline" className="gdesk:hidden" aria-expanded={filtersOpen} aria-controls={`${id}-filters`} onClick={…}>Filters{hasFilters || needle ? " · Active" : ""}</GoalButton>`; `:113` `showFilters = available || Boolean(query.isError && knownFacets)`. Live `/explore/stripe` at 390x844 and 320x568: **42.1x44**; `/explore/wipro` and `/explore/zomato` (no readable jobs source) show no Filters toggle and no sub-44 target. The panel is `hidden gdesk:grid` (`CompanyJobs.tsx:231`), so on a phone this toggle is the only way into Title or team, Location, Level and Job function.
- **Connections.csv consent label — 358x40 at 390x844.** `client/src/components/warm-first/WarmConnectionsCheck.tsx:108-112`: `<label className="flex items-start gap-3 text-g-label text-g-ink">` around `<input type="checkbox" className="mt-1 size-4 shrink-0 accent-g-ink" />` and the span "Read my file in this browser only. Nothing in it is uploaded, saved or used to contact anyone."; mounted on the company page by `WarmFirstSection.tsx:21` when `WARM_PATH_FINDER_ENABLED`. Live `/explore/stripe` at 390x844: label **358x40** (two 20 px lines), checkbox **16x16** inside it; at 320x568 label **288x60** (passes). The label is the tap target, as `SEEKER-touch-targets` recorded for the `/ask` AI-summary checkbox.
- **Nothing else on the route fails.** Overflow 0 at 390 and 320 on both routes (`scrollWidth` == `innerWidth`); `/explore`'s only sub-44 target without `g-hit` is the Clear button; `/explore/stripe`'s remaining sub-44 boxes are the Filters toggle and the checkbox inside the 358x40 label (and the 1x1 `sr-only` file input the Choose Connections.csv button drives).
- **Not covered** (29 Dec 2026, origin/main `db442ccbb`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): D-1193 (`SEEKER-touch-targets`) covered `/explore` demand links, `/jobs` Roles, cookie notice Privacy, `/pricing` inline links and `/sign-in` Terms/Privacy; D-1121 (`PUBLIC-chrome-touch-targets`) covered the public header/footer/breadcrumb/related-reading/cookie bar; D-1470 is the `/invite` copy icon button only; `WARM-first-routing` is the warm-first mount itself; open PR #6487 touches `CompanyJobs.tsx` only for the guidance-block CLS row; no row, packet, decision or open PR names `LocationPicker.tsx:59` Clear, `CompanyJobs.tsx:230` Filters or `WarmConnectionsCheck.tsx:109` label height.
- **Desktop note, not this row:** on live `c9ebfc765d` the `gdesk:hidden` Filters toggle still shows at 1280 alongside the desktop filter row — the unlayered critical-CSS cause already fixed on main by `LAYER-critical-css-inline` in `shared/criticalCssInjection.ts` (`inLayerBase`). The phone-width fix here is independent of that.

## What to build (`owns`)

`client/src/components/location/LocationPicker.tsx`, `client/src/components/location/locationPicker.test.tsx`, `client/src/pages/explore/CompanyJobs.tsx`, `client/src/pages/explore/companyJobs.test.tsx`, `client/src/components/warm-first/WarmConnectionsCheck.tsx`, `client/src/components/warm-first/warmFirst.test.tsx`, this packet and its row file.

- Give the Clear `GoalButton` (`LocationPicker.tsx:59`) a 44 px phone box — add `max-gdesk:min-w-11` (as D-1470 did on `/invite`) — keeping `variant="ghost"`, `touch="large"`, the dynamic `aria-label` ("Clear your location" on `/explore`), the "Clear" text, the `onClick` clear+refocus and the 40 px desktop box.
- Give the Filters `GoalButton` (`CompanyJobs.tsx:230`) a 44 px phone box — add `max-gdesk:min-w-11` beside `gdesk:hidden` — keeping `variant="outline"`, `aria-expanded`, `aria-controls`, the " · Active" suffix, the `onClick` toggle, 44 px phone height and the desktop panel unchanged.
- Give the Connections.csv consent label (`WarmConnectionsCheck.tsx:109`) a 44 px phone height (for example `max-gdesk:min-h-11`), keeping the checkbox, the span copy, the gap, the 60 px box at 320 and the desktop box unchanged.
- Red-first pins in `locationPicker.test.tsx`, `companyJobs.test.tsx` and `warmFirst.test.tsx`: the Clear button carries `max-gdesk:min-w-11`, the Filters button carries `max-gdesk:min-w-11`, the consent label carries the phone min-height class; each fails before and passes after; existing tests in those files stay green.
- **Not in scope:** no change to copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no new interactive wrapper.

## 10/10 precheck (D-437)

- **Truth (D-153):** labels, copy, roles and actions are unchanged; only the phone hit boxes grow.
- **Any entry path and device:** signed out and signed in on `/explore` and `/explore/<company>` at 390, 320 and 1280; the buttons keep their behaviour and the checkbox keeps its state.
- **Accessibility and phone rules:** names and roles unchanged; no new wrapper; no horizontal overflow at 320, 360 or 390 (measured 0 on both routes).
- **Empty, error, offline:** empty-state (no readable source) company pages show no Filters toggle and are unchanged; the consent checkbox was already disabled without the tick; no state added.

## Acceptance

- Red-first pins in `locationPicker.test.tsx`, `companyJobs.test.tsx` and `warmFirst.test.tsx` fail before and pass after; those files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the three files, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844, 320x568 and 1280x900 on `/explore` and `/explore/stripe`: Clear >= 44x44 on phones (48 px tall), Filters >= 44x44 on phones (44 px tall), consent label >= 44 px tall at 390; overflow 0; desktop boxes unchanged.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `db442ccbb`: `client/src/components/location/LocationPicker.tsx:59`; `client/src/pages/Explore.tsx:540`; `client/src/pages/explore/CompanyJobs.tsx:113,230-231`; `client/src/components/goal/GoalButton.tsx:31,54-56`; `client/src/components/warm-first/WarmConnectionsCheck.tsx:108-112`; `client/src/components/warm-first/WarmFirstSection.tsx:21`; `docs/design/DEVICE_PRINCIPLES.md:31-33`.
- Live https://skipwait.me (web `c9ebfc765d`) at 390x844 and 320x568, Playwright signed out: `/explore` Clear your location 39.2x48; `/explore/stripe` Filters 42.1x44 and consent label 358x40 (label 288x60 at 320); overflow 0.
- Related rows and decisions: D-9997, D-1470, D-1193, D-1121, D-1364, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SEEKER-explore-company-controls-targets: in progress — DeepSeek v4.1 Flash · 34cb — 2026-12-29 — branch agent/queue/seeker-explore-company-controls-targets
- SEEKER-explore-company-controls-targets: done — bcbca53be — verified 2026-12-29 (verification re-sync) by DeepSeek V4.1 Flash · 9801 — merged PR #6740 (bcbca53be), required CI green on head; focused vitest 58/58 on the merged head and 3/58 fail on pre-change 98c24f3131 (the three new pins); live https://skipwait.me at ecee0351b0 (descends from bcbca53be), Playwright signed out: /explore Clear your location 57.5x48 at 390x844 and 55x48 at 320x568; /explore/stripe Filters 72.1x44 and consent label 358x44 at 390x844, label 288x60 at 320x568; overflow 0 on both routes and widths; no uncovered sub-44 phone target on either route; 1280x900 phone rules inactive (Clear 66x40, Filters hidden 0x0, consent label 896x20); design-token-audit, lint-deploy-migrations and check-deploy-triggers pass.
