# MOBILE-tab-bar-cls: the phone bottom tab bar reflows when the lazy More tab loads

**Registration only · 26 Dec 2026 · `todo` · Tier 2 · P1 (named by the decision `D-1276`).** [D-1276](../decisions/D-1276.md) · `agent/queue/mobile-tab-bar-cls` · no dependencies. Implementation needs a separate assignment.

**Human:** On a phone, a seeker sees the bottom tab bar change width about 7 seconds after the page loads: the four tabs narrow when the fifth (More) tab arrives. The bar should hold five equal slots from first paint so nothing moves while they read.

## Re-sync to D-1277 (26 Dec 2026)

`syncedTo` moves from D-1275 to D-1277. The scope, owns and acceptance above are unchanged.

- **D-1276** registers this row: it confirms the packet's scope (the bar's Suspense fallback holds the fifth slot as an empty `flex flex-1` `aria-hidden` element with no name, role, tab stop or interactive content), the owns list and the red-first `mobileAppShell.test.tsx` acceptance. No change to the packet.
- **D-1277** affects `OFFER-claim-button-shell` only (its unblock: the build fix is on the fresh carrier `agent/queue/offer-claim-button-shell-20261225` at `26bf7ea39`). It does not change this row's scope, owns, dependencies or acceptance. Note for merge order: that carrier also edits `client/src/components/goal/GoalShell.tsx` (removes `max-[500px]:hidden` from the phone top-bar wrapper at `:326`), which is in this row's owns; the two lanes share the file and each merges main before landing.

## Evidence (24 Dec 2026; code re-read on main `5f343939e`, 26 Dec 2026)

Issue [#5412](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5412): measured on the live job page `/jobs/709616-senior-software-development-lead-r01575404`, Chromium 412x823 mobile, 4x CPU, Slow 4G (150 ms, 1.6 Mbps), signed out, `layout-shift` PerformanceObserver:

- CLS **0.0048** on every run, about 7.3 s after start.
- The bar's links stay at y 768 and narrow from 103 px to 83 px: "My referrals" x 103 -> 83, "Alerts" x 206 -> 166, "Inbox" x 309 -> 250, the Find icon x 41.5 -> 31.6 — four tabs at 103 px become five at 83 px.
- Every phone page that shows the bar takes the shift.

Code read main `5f343939e`:

- `client/src/components/goal/GoalShell.tsx:19` — `const GoalMoreMenu = lazy(() => import("./GoalMoreMenu")...)`.
- `client/src/components/goal/GoalShell.tsx:389-406` — the phone bottom bar (`data-goal-bottom-bar=""`, `flex h-14 items-stretch`) renders the four `flex-1` links, then at `:405` `<Suspense fallback={null}><GoalMoreMenu variant="bar" radarHref={radarHref} /></Suspense>`.
- `client/src/components/goal/GoalMoreMenu.tsx:51` — the More control's root is `relative flex flex-1 items-stretch`; before the lazy chunk resolves it contributes zero width.
- `client/src/components/goal/goalShell.focusClearance.test.tsx` and `client/src/components/goal/mobileAppShell.test.tsx` are the existing shell tests.

No row or open PR covers it (board and open PRs checked 25 Dec 2026). `JOBS-page-cls` (D-1213, #5275) fixed a separate shift on `/jobs/:id` and recorded this one as out of its files. A registration prepared on 24 Dec 2026 as D-1238 was never landed; D-1238 was taken by `QA-device-hit-checks` in the meantime, so this packet references the placeholder decision file and the assigner numbers it at merge (D-1275).

## What to build (`owns`)

- **`client/src/components/goal/GoalShell.tsx`**: give the bar's `<Suspense>` (`:405`) a fallback that holds the More tab's slot from first paint — a `flex flex-1` empty `aria-hidden` element with no name, role, tab stop or interactive content, the same column width as the bar's `flex-1` links. Keep the desktop rail (`:344`) unchanged. The More menu's own button, menu items, `aria-haspopup`/`aria-expanded` and focus behaviour are unchanged.
- **`client/src/components/goal/mobileAppShell.test.tsx`** (red first): while the lazy `GoalMoreMenu` chunk has not resolved, the bottom bar already has five slots (four links and the placeholder); after it resolves the bar has five slots again with the placeholder gone and the More button in the fifth; the placeholder has no accessible name, role or tab stop; the four tab links keep their `flex-1` classes.
- **This packet**, **`docs/plans/tasks/1478-MOBILE-tab-bar-cls.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: the job page's own aside CLS (#5275, D-1213), the desktop rail layout, the More menu's items or focus behaviour, the bar's height, colours or labels, and any change to routes, data, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any phone user, every surface with the bar:** the bar renders five equal columns from first paint; the layout shift from the More tab is gone.
- **Desktop:** the rail and its menu are unchanged.
- **Accessibility:** the placeholder carries no accessible name, role or focus stop; the More button keeps its name and menu semantics (`aria-haspopup="menu"`, `aria-expanded`).
- **Truth (D-153):** no copy, item or behaviour changes; only an empty layout slot is reserved.
- **Failures stay honest:** if the More chunk fails to load, the placeholder remains an empty slot and the page still works.

## Acceptance

- Red-first `client/src/components/goal/mobileAppShell.test.tsx` fails before the change and passes after; `client/src/components/goal/mobileAppShell.test.tsx`, `client/src/components/goal/goalMoreMenu.test.tsx` and the shell suites pass.
- Local built server + browser at 390/412 slow 4G (or the issue's layout-shift harness): the bottom bar links keep the same x/width before and after the More chunk loads; the 0.0048 shift from the More tab is gone.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue [#5412](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5412) (measured 24 Dec 2026 on the live `/jobs/709616-senior-software-development-lead-r01575404` page).
- `client/src/components/goal/GoalShell.tsx:19,344,389-406`; `client/src/components/goal/GoalMoreMenu.tsx:51`; `client/src/components/goal/mobileAppShell.test.tsx`; `client/src/components/goal/goalShell.focusClearance.test.tsx`.
- D-1275, D-1213, D-437, D-153, D-434, D-200, D-085.

## Status

- MOBILE-tab-bar-cls: built — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 1dbc — 2026-12-26 — branch agent/queue/mobile-tab-bar-cls — `GoalShell.tsx:405` bar Suspense fallback now holds the fifth equal column (empty `aria-hidden` `span` with `flex flex-1`); desktop rail unchanged; red-first `mobileAppShell.test.tsx` (4 slots → 5 with placeholder; same x/w after More replaces it). Gate: check 0, token audit OK, migration lint OK, deploy triggers OK, focused 26/26, build 0; local full vitest first run 33093 passed / 5 env-only failures (4 script-env: hooks template, `/private/var` alias, origin/main pending decision file; 1 jobAsk flake passing 11/11 alone), later run starved by concurrent machine load. Browser 412x823 and 390x844 `/jobs/1` + 412 `/explore`, 4x CPU Slow 4G with the lazy chunk held: links identical x/w before/after (83.2 / 78.8 px), placeholder `aria-hidden` empty non-focusable, 0 bar-related layout shifts. Remaining: PR exact-head CI and landing.
- MOBILE-tab-bar-cls: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 1dbc — 2026-12-26 — branch agent/queue/mobile-tab-bar-cls.
- MOBILE-tab-bar-cls: re-sync to D-1277 (D-202) — new-provider-19/deepseekv4.1-flash-1214 · efc9 — 2026-12-26 — docs only. D-1276 registers the row and confirms the packet; D-1277 affects `OFFER-claim-button-shell` only and leaves this row's scope, owns and acceptance unchanged (its carrier also edits `GoalShell.tsx`, shared file, merge order only). `syncedTo` D-1275 -> D-1277.
- MOBILE-tab-bar-cls: todo — registered by the CEO review (docs only, decision file `D-1276`); no build yet.
- MOBILE-tab-bar-cls: done — cd28e0c01 — verified 2026-12-27 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · 56ba — PR #5716 (merge cd28e0c01, an ancestor of origin/main; every PR check green) changed the phone bar to hold the fifth slot from first paint with an empty aria-hidden flex flex-1 fallback (kept as `<DeferredMount ms={800} fallback={<span aria-hidden="true" className="flex flex-1" />}>` at `client/src/components/goal/GoalShell.tsx:407` on main `22feb12cb`) and added the red-first test "holds the fifth tab slot while the lazy More chunk loads, so the four tabs never narrow". Focused on this branch: `client/src/components/goal/mobileAppShell.test.tsx` 12/12 and `client/src/components/goal/goalMoreMenu.test.tsx` 7/7 (19/19). Live 27 Dec 2026 on build `4a73be617` (390×844, 4× CPU, Slow 4G 150 ms / 1.6 Mbps): on `/explore` and `/jobs/747646` the first sampled bar frame (t=4052 / 5225 ms) has the four links at x 0/78.8/157.6/236.4 with width 78.8 plus the placeholder span (aria-hidden=true) at x 315.2 w 74.8; after the More control resolves the DIV sits at x 315.2 w 74.8, the four links keep identical x/width, and the layout-shift observer records 0 shifts sourced inside `[data-goal-bottom-bar]`. Every acceptance leg passed; no schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.
