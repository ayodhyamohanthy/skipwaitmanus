# EXPLORE-demand-list-visible: the public demand list sits 3.2 phone screens down below the 24-row directory chunk and a function chip removes it

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-120000.md) · `agent/queue/explore-demand-list-visible` · no dependencies. Implementation needs a separate assignment.

**Human:** A visitor or an employee at the one company with public demand (Sigmoid) opens `/explore` to see where people are asking for a referral. The demand list — "Companies in our directory where people are asking for a referral", its Sigmoid entry, and the two help lines — sits below the whole first directory chunk of 24 rows, `Show more companies` and "No referral is guaranteed.": measured at y=2,688 px on a 390×844 phone (3.2 screens) and y=2,127 px at 1280×800 (2.7 screens). Clicking any function chip (`Engineering`, …) removes the list entirely. The only public index of demand and its employee help line is effectively unseen in the browse state.

## Evidence (30 Dec 2026; origin/main `7c295a9ead`; live web/API `3d1d8b4f57`; code read and hydrated live probe)

- **Mount order and gate.** `client/src/pages/Explore.tsx:65` lazily loads `CompanyDemandList`; `:611-615` renders the `Filter companies` chip row (`All companies`, then `FILTER_FUNCTIONS`, each setting `fn`); `:617` renders `{directoryBody}`; `:618-619` is the D-086.mount comment and `{!query.trim() && !fn ? <div className="mt-10"><Suspense fallback={null}><CompanyDemandList /></Suspense></div> : null}`; `:620-621` starts "How it goes".
- **What the directory block above it renders.** `Explore.tsx:462-491`: the summary, `<ul aria-label="Companies">` with `visibleCompanies` (the first `DIRECTORY_CHUNK_SIZE = 24` rows, `client/src/pages/explore/findModel.ts:41`), `Show more companies` (`:481-489`) and "No referral is guaranteed." (`:490`).
- **D-086's spec says the browse state is the empty search.** `docs/plans/D-086-demand-list.md:142` (§4.9 Placement): "On `/explore` the list shows only in the browse state (empty search). It never filters, groups or reorders the directory." A function chip is a directory filter, not a search.
- **Live measurements, hydrated `https://skipwait.me/explore` (`meta[name="git-commit"]` `3d1d8b4f5751352bb25c7a58703037ec3103c9cc`, 30 Dec 2026, signed out, Playwright):**
  - 390×844: `[data-testid="company-demand-list"]` top `y = 2,688 px`, viewport `844`, `scrollHeight 3,510` → 3.2 screens down; 24 rows in `ul[aria-label="Companies"]` precede it.
  - 1280×800: top `y = 2,127 px`, `scrollHeight 2,782` → 2.7 screens down; 24 rows precede it.
  - Content: heading "Companies in our directory where people are asking for a referral" (`shared/companyDemand.ts:167`); entry "A few people are asking for a referral at Sigmoid." → `/explore/sigmoid`; `DEMAND_UNLISTED_SEEKER_LINE` → `/ask`; `DEMAND_UNLISTED_EMPLOYEE_LINE` → `/refer` (`CompanyDemandList.tsx:44-64`, copy `shared/companyDemand.ts:168-169`). Live `GET https://skipwait.me/api/company-demand` → `{"companies":[{"slug":"sigmoid","name":"Sigmoid","demand":{"state":"few"}}]}`.
  - Function chip: clicking `Engineering` in `[aria-label="Filter companies"]` changes `[data-testid="company-demand-list"]` from present (1) to absent (0) while the URL stays `/explore?location=India` and the directory filters.
- **Why no test caught it.** `client/src/pages/explore.demandMount.test.tsx:164-176` pins that the list renders in the browse state and is absent once `q=wip` is typed; `:178-185` pins the directory's order and one `[data-g-primary]`. Nothing pins the list's position against `ul[aria-label="Companies"]` or its presence under a function chip.
- **Why it matters.** The list is the only public page answering "where are people asking for a referral?" and the only public place carrying the employee help line for companies with demand (D-086, D-064). Its one listed company is Sigmoid; that company page's missing demand help link is the separate open row `EXPLORE-seo-demand-help` (D-81000, PR #6990), so the list is the only public pointer to the demand. D-1262 made the list readable in the server-rendered HTML, robots and llms for agents because it is the public demand index, while the person-facing page puts it 2.7–3.2 screens below the first directory chunk.
- **Not covered** (30 Dec 2026, origin/main `7c295a9ead`; `docs/plans/rows/`, `docs/decisions/` searched for `company-demand-list`, `demand list`, `DIRECTORY_CHUNK_SIZE`, `Filter companies`, and every open pull request's files checked): `D-086.ui`/`D-086.mount` built the component and its browse-state mount; `AGENT-READ-demand-list` (D-1262) added the SSR/agent-readable list only; `EXPLORE-seo-demand-help` (D-81000, PR #6990) is the company page's SEO demand help link (`CompanyDemandLine.tsx`, `ExploreCompany.tsx`, `companySeo.test.tsx`); no row, packet, decision or open PR names this placement or the function-chip unmount.

## What to build (`owns`)

- **`client/src/pages/Explore.tsx`**: in the browse state render the `CompanyDemandList` block before `{directoryBody}` (directly under the `Filter companies` chip row, so it precedes the directory summary and `ul[aria-label="Companies"]`), and gate it on `!query.trim()` alone — remove `&& !fn` so a function chip keeps it mounted. Keep it absent while a search query or typeahead result is active. Change nothing in `CompanyDemandList`, its copy, its link targets or its switch, and reorder no directory row, filter or sort.
- **`client/src/pages/explore.demandPlacement.test.tsx` (new)**: copy the `explore.demandMount.test.tsx` harness (`flag.publicOn = true`, stub fetch with a directory and a demand-list fixture `{ companies: [{ slug: "wipro", name: "Wipro", demand: { state: "count", people: 4 } }] }`); red-first cases:
  1. empty-search browse state: `[data-testid="company-demand-list"]` precedes `ul[aria-label="Companies"]` in document order (`list.compareDocumentPosition(directoryList) & Node.DOCUMENT_POSITION_FOLLOWING` is truthy when called on the demand list; fails on main where it follows the directory);
  2. clicking the `Engineering` function chip leaves the demand list mounted (fails on main's `!fn` gate) while the directory filters;
  3. a typed query (`q=wip`) removes the list;
  4. switch off: no list and no `/api/company-demand` read;
  5. the directory order and the single `[data-g-primary]` commit are unchanged.
  Existing `explore.demandMount.test.tsx` and `client/src/components/demand/companyDemand.test.tsx` stay green.
- **This packet and its row file.**
- **Not in scope:** no change to `shared/companyDemand.ts`, `CompanyDemandList.tsx`, `CompanyDemandLine.tsx`, `ExploreCompany.tsx`, the `/api/company-demand` routes or schema, `shared/exploreDemandHtml.ts` or the SSR document, `client/src/pages/explore/findModel.ts` (filter, sort, directory order), search behavior, the demand copy, or any API shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy text, legal text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the list's heading, entries and help lines are the existing `CompanyDemandList` copy and links; no count or availability is invented; the same k-anonymity rules apply.
- **Any entry path and device:** `/explore` direct, the bottom nav `Find`, a location preference, and a reload all reach the same browse state; the moved block keeps the `mt-10` spacing and the existing 44 px phone targets on its links; keyboard order reaches the list before the directory.
- **Data edges:** one `count` entry, one `few` entry, an empty list (renders nothing), a function chip active, a typed query, typeahead results active, the switch off, a failed demand read (renders nothing).
- **Empty, error, offline:** the moved mount adds no request and no error path; the demand read stays the component's existing read and renders nothing on failure.

## Acceptance

- Red-first `explore.demandPlacement.test.tsx` cases fail on main (list after directory; list removed by the chip) and pass after; existing `explore.demandMount.test.tsx` and `companyDemand.test.tsx` stay green.
- `pnpm check`, focused vitest on `explore.demandPlacement.test.tsx` and `explore.demandMount.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback once released: hydrated `https://skipwait.me/explore` at 390×844 has `[data-testid="company-demand-list"]` before `ul[aria-label="Companies"]` in the DOM and within the first screens; clicking `Engineering` leaves the list mounted; typing a query hides it; the directory order is unchanged.

## Sources

- Code on origin/main `7c295a9ead`: `client/src/pages/Explore.tsx:65,462-491,611-621`; `client/src/pages/explore/findModel.ts:41`; `client/src/components/demand/CompanyDemandList.tsx:44-64`; `shared/companyDemand.ts:167-169`; `docs/plans/D-086-demand-list.md:142`.
- Tests: `client/src/pages/explore.demandMount.test.tsx:164-185`; `client/src/components/demand/companyDemand.test.tsx`.
- Live read, 30 Dec 2026 (web/API `3d1d8b4f5751352bb25c7a58703037ec3103c9cc`): `GET /api/company-demand` → Sigmoid `few`; hydrated `/explore` 390×844 demand list top y=2,688 px (scrollHeight 3,510, 24 directory rows before it), 1280×800 top y=2,127 px (scrollHeight 2,782, 24 rows); `Engineering` chip → `[data-testid="company-demand-list"]` 0.
- Related rows and decisions: D-120000, D-064, D-086, D-81000, D-1262, D-940, D-153, D-437, D-434, D-200, D-085, D-515; `D-086.ui`, `D-086.mount`, `AGENT-READ-demand-list`, `EXPLORE-seo-demand-help`.

## Status

- EXPLORE-demand-list-visible: done — 86f7e9894 — DeepSeek · 281a — 2026-12-30 — branch agent/queue/explore-demand-list-visible — demand list mounts before directoryBody and stays under a function chip (`!query.trim()` alone); red-first explore.demandPlacement.test.tsx (2 failed before, 5 pass after), explore.demandMount.test.tsx and companyDemand.test.tsx 36/36 pass, pnpm check/build, design-token-audit, migration lint and deploy triggers pass; live readback after release.
