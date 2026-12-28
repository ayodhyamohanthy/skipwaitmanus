# EXPLORE-role-filter-targets: the company page's role filter input is 38 px and its Clear filter button 20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2600.md) · `agent/queue/explore-role-filter-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens a company page `/explore/:slug`, scrolls to "Open roles from verified employees", and types a role or location into **Filter roles** to narrow the list; when nothing matches, the only way back is **Clear filter**. The field is 38 px tall and the clear button is a 20 px-tall inline text button, while every other target on the page already meets the 44x44 phone rule.

## Evidence (28 Dec 2026, origin/main `2178cf27df`; local Vite dev server from main at 390x844 and 1280x900, mocked API; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, including chips and anything inside a list row, checked by measuring each target's box on the route and reporting the count.
- **The section and its two controls.** `client/src/pages/ExploreCompany.tsx:403-421` (`CompanyOpenings`) renders the "Open roles from verified employees" section. When the company has more than one posted role (`posts.length > 1`, `:405`), it renders the `Filter roles` input (`:408-417`) with `className="w-full rounded-g-tile border border-g-control-edge bg-transparent px-3 py-2 text-g-meta text-g-ink placeholder:text-g-ink-3"` — `py-2` (8 px top and bottom) on a 20 px line plus borders makes it 38 px tall. When the typed filter matches no role (`:392-398`), the line reads "No roles match that filter. **Clear filter**", where `Clear filter` (`:396`) is `<button type="button" className="text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" onClick={() => setFilter("")}>` — no `g-hit`, no `min-h-11`, no `max-gdesk:` sizing; its computed `::after` content is `none`.
- **How a seeker reaches it.** A seeker on `/explore/:slug` scans the company's posted roles (the D-174 follow-up list from verified employees) and narrows by role or location text, then clears a no-match filter with `Clear filter`. The existing test `client/src/pages/explore.test.tsx:487-495` ("filters the company's posted roles by role or location text, then clears (D-174)") types into `Filter roles` and clicks `Clear filter`.
- **Measured on the probe** (local Vite dev server from origin/main, mocked `/api`: `/api/company-seo/directory/wipro` → a valid `state: "empty"` document for the directory identity `wipro`/`wipro.com`, `/api/companies/wipro` → Wipro, `/api/companies/wipro/opportunities` → two `hiring_now` posts, `/api/trpc/auth.me` → signed out; `/explore/wipro`, typed `zzzznomatch` into `Filter roles`):
  - 390x844: `Filter roles` input measures **358x38**; `Clear filter` button measures **63.8x20** (display `inline-block`, `::after` content `none`);
  - 1280x900: the same input **896x38** and the same `Clear filter` **63.8x20** (the desktop boxes must stay unchanged by a `max-gdesk:` class);
  - interactive-target scan of the page at 390x844 (`a[href],button,input,select,textarea,[role='button'],[tabindex]`, visible, `::after` expansion counted): **2 targets under 44x44, these exact two**; every other target on the page, including the "Ask for a referral" buttons on each posted role and "All companies", is at least 44 px.
- **Not covered** (28 Dec 2026, origin/main `2178cf27df`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): no row, packet, decision or open pull request names `Filter roles`, `Clear filter` or `goal-role-filter`. `EXPLORE-company-touch-targets` (D-1475, done) covered the company page's Company dashboard and "Work at <Company>? Verify your work email" links and the demand-line verify links only; `EXPLORE-results-touch-targets` (D-1368, done) covered the "See all N jobs for …" link and the request drawer's "How charging works" link; `SEEKER-touch-targets` (D-1193, done) covered `/explore` demand links, `/jobs` Roles, the cookie Privacy link, `/pricing` and `/sign-in`; `SEEKER-request-inline-touch-targets` (D-1422, done) covered `/requests` and `SeekerConversation.tsx`; `EXPLORE-no-match-links-target` (open PR #6488, D-2202) covers the `/explore` no-match links only. The only open pull request touching `ExploreCompany.tsx` (#6487) is a CLS placement change for the "Before you ask" block and touches neither the filter nor `Clear filter`.

## What to build (`owns`)

`client/src/pages/ExploreCompany.tsx`, `client/src/pages/explore.test.tsx`, this packet and its row file.

- Give the `Filter roles` input at `ExploreCompany.tsx:416` a 44 px phone height (`max-gdesk:min-h-11`), keeping its label, `searchbox` role, `value`, `onChange`, placeholder, surrounding section and the desktop 38 px box unchanged.
- Give the `Clear filter` button at `ExploreCompany.tsx:396` a 44 px phone hit area (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`, or `g-hit`), keeping its label, `onClick={() => setFilter("")}` handler, the surrounding sentence and the desktop box unchanged.
- Red-first tests in `client/src/pages/explore.test.tsx` (the "filters the company's posted roles by role or location text, then clears" case at `:487-495` or a sibling): assert the `Filter roles` input class carries `max-gdesk:min-h-11` and the `Clear filter` button class carries the phone hit-area class (fail before); keep the existing filter/clear behaviour green.
- **Not in scope:** no change to `ExploreCompany.tsx` behaviour beyond those two class strings, and no change to copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the input and the button simply reach the 44 px phone target the rest of the company page already meets.
- **Any entry path and account:** `/explore/:slug` at 390x844 and 1280x900 for a company with two or more posted roles, signed in or signed out; the desktop boxes stay 38 px and 20 px.
- **Accessibility and phone rules:** the `Filter roles` searchbox and the `Clear filter` button measure at least 44 px tall on a phone after the change, with the same labels, roles, value, handlers and surrounding sentence.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/explore.test.tsx` fail before (neither control carries a phone hit-area class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the `Filter roles` input and the `Clear filter` button at least 44 px tall; a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `2178cf27df` (mocked API, `/explore/wipro` with two posted roles and a `zzzznomatch` filter; `ExploreCompany.tsx` unchanged since the probe's main `06d365647`).
- Code on main `2178cf27df`: `client/src/pages/ExploreCompany.tsx:392-421`; `client/src/pages/explore.test.tsx:487-495`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1475, D-1368, D-1193, D-1422, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- EXPLORE-role-filter-targets: in progress — ZCode DeepSeek · bb50 — 2026-12-28 — branch agent/queue/explore-role-filter-targets
- EXPLORE-role-filter-targets: done — 203423be5 — ZCode DeepSeek · bb50 — 2026-12-28 — branch agent/queue/explore-role-filter-targets; `ExploreCompany.tsx` gives the `Filter roles` input `max-gdesk:min-h-11` and `Clear filter` `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` (labels, roles, handlers, sentence and desktop boxes unchanged); red-first `explore.test.tsx` 1 failed / 90 before (missing `max-gdesk:min-h-11`) then 90/90 pass; `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers` and `pnpm build` pass; full local vitest 34,747 passed / 71 skipped / 8 failed in unrelated pre-existing or load-dependent files (the 4 failing in isolation are byte-identical to origin/main: branchHygiene, requireGreenRelease drift from #6506, syncClone, syncTidy; the other 4 pass in isolation); Vite fixture probe at 390x844: `Filter roles` 358x44, `Clear filter` 66.5x44, 0 interactive targets under 44x44 on the page (was 2); 1280x900 unchanged (896x38, 66.5x20); live readback after deploy unverified.
- EXPLORE-role-filter-targets: registered — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · d02a — 2026-12-28 — branch docs/ceo-review-explore-role-filter-targets-20261228
