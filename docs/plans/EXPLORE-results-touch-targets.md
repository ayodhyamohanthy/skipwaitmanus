# EXPLORE-results-touch-targets: the /explore See-all link and the request drawer's charging link are under 44 px on a phone

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1368.md) · `agent/queue/explore-results-touch-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** On `/explore`, the link under the results ("See all 370 jobs for “product designer”") is the way to open the full `/jobs` list, and it is a 20 px-tall inline link on a phone — the rule is 44×44. Inside the request drawer the sentence beside Send says "You get it back if you withdraw before someone picks it up. How charging works" — the charging link is 16 px tall. Both are plain inline anchors with no `g-hit` or min-height expansion.

## Evidence (27 Dec 2026; origin/main `b165b6cc8`; live `https://skipwait.me`, signed out, Playwright at 390x844 and 320x568, after hydration and `document.fonts.ready`)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 — every interactive target at least 44×44 CSS px, "including chips, icon buttons, the currency toggle and anything inside a list row". Mechanisms: `.g-hit` (`client/src/index.css:493-494`, `--g-touch: 44px`) gives a 44 px `::after` hit area; `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` / `g-hit` is how sibling fixes did it (e.g. `PinnedWorkPicker.tsx:56` after ASK-touch-targets).
- **`/explore?q=product+designer&location=India`:**
  - `See all 370 jobs for “product designer”` → `/jobs?q=product+designer&loc=India`: **278.8×20** at 390×844 (top 10067) and 320×568 (top 10967), `display: inline`, class `text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink`, no `g-hit`, `getComputedStyle(a,'::after').content === "none"`; visible, horizontal overflow 0.
  - Before the paged count answers the label is `See all jobs for “product designer”`: 246.8×20 at 390 (top 4256).
  - `/explore?q=stripe` at 320×568: `See all jobs for “stripe”` → `/jobs?q=stripe&loc=India`, **160.7×20**.
  - Only under-44 target on the route in this hydrated state (count 1); the Try and filter chips measure ≥ 44 after hydration because they carry the hit expansion.
- **Request drawer from the first result** (`Ask for a referral` on Cambly → `/explore?q=product+designer&location=India&company=cambly`):
  - `How charging works` → `/help#charging`: **122.7×16** at 390×844 (top 694) and 320×568 (top 378), `display: inline`, class `whitespace-nowrap text-g-ink underline decoration-g-control-edge underline-offset-[3px]`, no `g-hit`, `::after content: none`; visible, horizontal overflow 0. `AskDrawer` is also rendered by `CompanyAskDrawer`.
- **Code.**
  - `client/src/pages/explore/UniversalSearchResults.tsx:29` `TEXT_LINK`; `:200` `<p className="mt-4 text-g-body"><Link href={seeAll} className={TEXT_LINK}>{seeAllLabel}</Link></p>`; same `TEXT_LINK` on the "Request this company" link at `:46`.
  - `client/src/pages/explore/AskDrawer.tsx:200` `{ASK_REFUND_CLAUSE} <Link href="/help#charging" className="whitespace-nowrap text-g-ink underline decoration-g-control-edge underline-offset-[3px]">How charging works</Link>` inside `<p data-testid="goal-ask-charge">` (rendered when `isRefundDetail`).
- **Not covered:** `ASK-touch-targets` was the `/ask` page's own links; `SEEKER-touch-targets` was the `/explore` demand links, `/jobs` Roles nav link, cookie notice, `/pricing` and `/sign-in` links; `EXPLORE-company-touch-targets` was the company page's dashboard and verify links; `EXPLORE-paged-location-copy` and `SEARCH-see-all-same-list` are about the link's destination and label. Board (`docs/plans/rows/` on main `b165b6cc8`) and 100 open pull requests checked 27 Dec 2026 name neither link's size.

## What to build (`owns`)

- **`client/src/pages/explore/UniversalSearchResults.tsx`** — give the see-all link at `:200` and the `TEXT_LINK` "Request this company" link at `:46` a phone 44 px hit area (`g-hit`, as `PinnedWorkPicker.tsx:56` did, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`); href, label and desktop box unchanged.
- **`client/src/pages/explore/AskDrawer.tsx`** — give the "How charging works" link at `:200` the same phone 44 px hit area; href `/help#charging`, `whitespace-nowrap`, the sentence order and the desktop box unchanged.
- **`client/src/pages/explore/universalSearch.test.tsx`** — red-first pin: the See all link carries the phone hit class in a hydrated render; existing See-all naming/href cases stay green.
- **`client/src/pages/explore/askDrawer.refundCollapse.test.tsx`** — red-first pin: the How charging works link carries the phone hit class while its href stays `/help#charging`; existing cases stay green.
- **`docs/plans/EXPLORE-results-touch-targets.md`**, **`docs/plans/rows/1631-EXPLORE-results-touch-targets.json`** — row state only.

**Not in scope:** no copy, route, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change; desktop boxes, labels and hrefs unchanged. `UniversalSearchResults.tsx` is also owned by open row `SEARCH-remote-place-order` (D-1350-era): whoever lands second merges current main and keeps both branches.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy, label or href changes; only the phone hit area grows.
- **Any entry path:** the see-all link is the same from every `/explore` query answer; the drawer link is the same from the results drawer and the company-door drawer.
- **Phone rules:** both targets reach 44×44 on a phone; no horizontal overflow; desktop boxes stay as designed.
- **Privacy:** no data change.

## Acceptance

- Red-first tests in `universalSearch.test.tsx` and `askDrawer.refundCollapse.test.tsx` fail before the change and pass after; existing pins stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/explore/universalSearch.test.tsx client/src/pages/explore/askDrawer.refundCollapse.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Phone readback after release at 390×844 and 320×568, signed out: the See all link and the drawer's How charging works link measure ≥ 44×44 (or have a 44 px `::after` hit area); no other target on the route regresses.
- No copy, API, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change.

## Sources

- Live read 27 Dec 2026, signed out, 390×844 and 320×568, `https://skipwait.me/explore?q=product+designer&location=India`, `/explore?q=stripe`, and the drawer opened from the first result.
- Code on main `b165b6cc8`: `client/src/pages/explore/UniversalSearchResults.tsx:29,46,200`; `client/src/pages/explore/AskDrawer.tsx:198,200`; `client/src/index.css:493-494`; `client/src/components/ask/PinnedWorkPicker.tsx:56`.
- Tests: `client/src/pages/explore/universalSearch.test.tsx`; `client/src/pages/explore/askDrawer.refundCollapse.test.tsx`.
- D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- EXPLORE-results-touch-targets: done — 1da96649d — DeepSeek V4.1 Flash · c22c — 2026-12-27 — branch agent/queue/explore-results-touch-targets. Built: `TEXT_LINK` in `UniversalSearchResults.tsx` gains `g-hit` (the See all link and "Request this company") and the `How charging works` link in `AskDrawer.tsx` gains `g-hit`; labels, hrefs, copy and desktop boxes unchanged. Evidence: red-first pins failed before (3 assertions: no `g-hit` on the links) and pass after; `universalSearch.test.tsx` + `askDrawer.refundCollapse.test.tsx` 127/127; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass. Phone readback at 390×844 and 320×568 after release is unverified live.
