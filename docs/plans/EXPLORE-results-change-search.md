# EXPLORE-results-change-search: after an /explore search, the search field sits below every result with no control back to it

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-14000.md) · `agent/queue/explore-results-change-search` · no dependencies. Implementation needs a separate assignment.

**Human:** On `/explore`, once the search results render, the search field is pushed to the bottom of the page — 10,184 px down on a phone for a 50-row result and 2,743 px down even for 12 results. A seeker who wants another title or a corrected word has to scroll past every result, or tap Find, which opens `/explore` and clears the query.

## Evidence (29 Dec 2026; origin/main `26b3dd3993`; live https://skipwait.me web+API `69667b0de6`, signed out, phone viewport 393x852 and desktop 1280x800; code read)

- **The order.** `client/src/pages/Explore.tsx:510-514`: the comment "SPEC-first-ask A: what the search found comes before the card that asks for a title and a city" sits over line `:512`, which renders `<UniversalSearchResults state={companySearch} onOpenJobLink={openJobLink} />` when `companySearch.status === "ready"`; the `GoalNextStep` search card (`reason="Search a job title, a company or paste a job link."`) follows at `:514`. The input is at `:715-733` (`CompanyTypeahead`, inside `[data-testid="goal-search-input"]`) and `:526-529` (typeahead off).
- **50-row result at 393x852 — `/explore?q=product+designer&location=India`.** At ~2.1 s after navigation the answer is not yet ready: 0 result rows, the page is **1,259 px** tall and the search input is at **y=278** (the search card is at the top of the page while it loads; a repeat at 2.3 s showed "Still loading companies." at 1,667 px, card still on top). At ~5.3 s the answer is ready: **50** job rows render above the card (50 "Ask for a referral for …" buttons; counts line "19 in India · 370 across all locations"), the page is **11,165 px** tall, the search input is at **y=10,184** (about 12 viewports down).
- **Same query at 1280x800.** Page **6,751 px** tall, 50 job rows above, the search input at **y=5,998** (about 7.5 viewports down).
- **12-row result at 393x852 — `/explore?q=paytm+ads+manager&location=India`.** 12 jobs, page **3,724 px** tall, the search input at **y=2,743** (about 3.2 viewports down).
- **No control at the top goes back to the search.** The top of the results holds only the h1 "Get referred.", the SaveSearchAlertButton ("Alert me to new matching jobs"), the counts and the Updated line. `client/src/pages/explore/UniversalSearchResults.tsx:186-202` renders caption, job-link card, alert, Updated line, the list or `<SearchJobsPaged>`, and the "See all … jobs" link; `client/src/pages/explore/SearchJobsPaged.tsx:124-145` renders the counts line, the Updated line, the list and `JobsResultsPagination`. Neither has a search control.
- **The other wordless routes lose the query.** On the live results page the header and phone-bar Find anchors both carry `href="/explore"` (bare — the query and `location` are dropped). The landing bar submits `GET /explore?q=` (`client/src/pages/goal/home/LandingBar.tsx:115,125`), so `/explore` is the search destination.
- **Not covered** (29 Dec 2026, origin/main `26b3dd3993`; `docs/plans/rows/`, `docs/decisions/` searched for explore, search, results, card and position, and the open pull requests listed): `EXPLORE-pager-url` (D-1138), `EXPLORE-directory-chunk` (D-1081), `EXPLORE-paged-location` (D-1149), `EXPLORE-paged-location-copy` (D-1172), `EXPLORE-results-touch-targets` (D-1631), `SEEKER-explore-company-controls-targets` (D-9997), `SEARCH-dual-bar-chips` (D-477) and the in-progress `SEARCH-universal-acceptance` (row 2104: button text, input name, job-link length, captures) all concern other things. No row, packet or decision names a search control in the results or the search field's position; no open pull request is about the results layout (open #6519 is an /explore directory-filtering perf change).

## What to build (`owns`)

`client/src/pages/explore/UniversalSearchResults.tsx`, `client/src/pages/explore/universalSearch.test.tsx`, `client/src/pages/Explore.tsx`, `client/src/pages/explore.test.tsx`, this packet and its row file.

- In `UniversalSearchResults.tsx`, add an optional `onChangeSearch?: () => void` prop. When it is passed and the component renders its results section, render a **"Change search"** button at the top of the results — before the counts/Updated content, inside the existing `<section aria-label="Search results">` — `type="button"`, accessible name "Change search", a 44 px phone hit area (`g-hit` or `min-h-11`), `g-*` token styling only, calling `onChangeSearch` on click. With no prop (the `/jobs` `JobsCatalogAnswer` caller) nothing renders.
- In `Explore.tsx`, pass `onChangeSearch` that scrolls the search card into view and moves focus to the existing job search input (`[data-testid="goal-search-input"] input`, focused with `preventScroll: true` after the scroll). Change no state, no query, no results, no URL.
- Keep the results-first order (SPEC-first-ask A): the results stay above the search card; the control is the one-tap way back to the field, not a second input.
- Red-first tests: `universalSearch.test.tsx` — a ready state with `onChangeSearch` renders the "Change search" button and a click calls the callback; a ready state without the prop renders none. `explore.test.tsx` — a ready job-title answer on `/explore` renders the control, and activating it focuses the job search input (stub `scrollIntoView` where jsdom lacks it). Each fails before and passes after; existing tests in both files stay green.
- **Not in scope:** no change to search behaviour, results order, query, URL, counts, results copy, the card's own content or the SPEC-first-ask A order; no API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the button's label says exactly what it does ("Change search"); no count, claim or availability wording changes.
- **Any entry path and device:** signed out and signed in, `/explore?q=` from the landing bar, Find, or a shared link, at 320, 360, 390/393 and 1280; the results stay first and the control reaches the same input.
- **Accessibility and phone rules:** a real `<button type="button">` with the accessible name "Change search"; 44 px phone hit area; focus lands in the existing search input; no horizontal overflow at 320/360/390; no duplicate input.
- **Empty, error, offline:** no control when there are no results or the answer failed (the section then renders no results); the job-link card, paged list, error and offline states keep their current rendering.

## Acceptance

- Red-first tests in `universalSearch.test.tsx` and `explore.test.tsx` fail before and pass after; those files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused vitest on the two files, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844, 320x568 and 1280x900 on `/explore?q=product+designer&location=India` and `/explore?q=paytm+ads+manager&location=India`: the results show "Change search" at the top, a 44 px target on the phone, activating it focuses the job search input; results order and the search card unchanged; overflow 0.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `26b3dd3993`: `client/src/pages/Explore.tsx:510-514,526-529,715-733`; `client/src/pages/explore/UniversalSearchResults.tsx:186-202`; `client/src/pages/explore/SearchJobsPaged.tsx:124-145`; `client/src/pages/goal/home/LandingBar.tsx:115,125`; `client/src/pages/goal/discovery/JobsCatalogAnswer.tsx:65`.
- Live https://skipwait.me (web+API `69667b0de6`) at 393x852 and 1280x800, Playwright signed out: `/explore?q=product+designer&location=India` — loading (page 1,259 px, input y=278), ready (50 rows, page 11,165 px, input y=10,184); at 1280x800 — page 6,751 px, input y=5,998; `/explore?q=paytm+ads+manager&location=India` — 12 rows, page 3,724 px, input y=2,743; Find anchors `href="/explore"`.
- Related rows and decisions: D-14000, D-508, D-477, D-1138, D-1631, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- EXPLORE-results-change-search: done — a70225a9bb — ZCode DeepSeek Flash · 4638 — 2026-12-29 — branch agent/queue/explore-results-change-search — the /explore results now open with a 44 px "Change search" button at the top of the results section that scrolls the search card into view and focuses the existing job search input with preventScroll, changing no state, query, results or URL; results-first order kept; red-first pins in universalSearch.test.tsx (3) and explore.test.tsx (1) fail on pre-change and pass on the branch (220/220 in both files); pnpm check, design-token-audit, migration lint, deploy-trigger check and pnpm build pass; local Playwright readback at 390x844, 320x568 and 1280x900 on /explore?q=product+designer&location=India (50 rows) and /explore?q=paytm+ads+manager&location=India (12 rows): button 44 px tall, results before the search card, activation focuses and reveals the input, query/URL unchanged, overflow 0; live readback pending deploy.
