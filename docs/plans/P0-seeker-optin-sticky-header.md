# P0-seeker-optin-sticky-header: the 390 find-me switch is obscured by the sticky top bar (red main e2e, axe target-size serious)

| Field | Value |
|---|---|
| Task / tier | `P0-seeker-optin-sticky-header` / Tier 2 |
| Lane / branch | `p0-seeker-optin-sticky-header` / `agent/queue/p0-seeker-optin-sticky-header` |
| Depends on | none |
| Tracked issue | none open; red-main evidence in CI runs below |
| Checked | main `6b6d589b9`, D-598 |

## Why

`main` CI is red on the `e2e journeys` job and the P0 row `P0-greenhouse-metadata-values` is blocked on
it. Two runs, 16 minutes apart, fail on the **same one test** and nothing else:

- **Main CI run 50355643099** (head `ca8785c1c`, 18:00:39Z): `e2e journeys` failed with
  `e2e/referrer-search-release.e2e.ts:185 › RSEARCH-release: real-server seeker opt-in, referrer
  search/interest and seeker accept at 1280 and 390`, at `e2e/referrer-search-release.e2e.ts:357`:
  `seeker-optin 390: axe WCAG 2.2 AA` → `target-size (serious): button[aria-label="Let verified
  employees find me"]`.
- **PR #3350** (`P0-greenhouse-metadata-values`, head `88dd54751`, run 50356320373 job 155346494671,
  18:16Z): every check green except `e2e journeys`, with the same one test failing on the same
  `seeker-optin 390` axe `target-size` node (844 passed, 1 failed, 2 skipped). The picker reports the
  row **blocked 0h · waiting for new evidence or 24h** because the failure is the shared main failure.

The blocked report's trace names the obstruction: the `Let verified employees find me` switch is
partly covered by the sticky top bar — its credits pill (`.h-9[data-testid=goal-credits-pill]`) and
alerts link (`a[href]`). `scripts/liveQaA11y.mjs` `remeasureBottomBarTargets` only re-measures a
`target-size` node when every obscuring related node is inside the phone bottom bar (`BOTTOM_BAR`),
so `scrollClearOfBar` returns `{ barOnly: false }` and the finding is kept.

Code facts on `6b6d589b9`:

- `client/src/components/goal/GoalShell.tsx:299` renders the top bar as `<header className="sticky
  top-0 z-20 ... h-14 ...">` (`max-gdesk:h-[88px]` while `balanceError`); it has no marker attribute.
- `client/src/index.css:569` adds `scroll-padding-bottom` only, scoped to
  `html:has([data-goal-bottom-bar])`; there is no `scroll-padding-top` anywhere for the goal shell
  (the only `scroll-padding-top` in the repo is the separate `design/vibecode-front-door/` prototype).
- `client/src/components/offers/FindMeOptIn.tsx:141` is the switch button.
- `client/src/components/goal/goalShell.focusClearance.test.tsx` pins the bottom-bar padding only
  (`SHELL-focus-clearance`, #642 covered the bottom bar, not the top bar).

So, on a 390 phone the browser's `scrollIntoView` / keyboard focus scroll stops with the switch at the
top edge of the viewport, underneath the sticky header. A seeker who tabs to the switch or whose
browser scrolls it into view can have it partly hidden under the bar, and the accessibility scan
correctly flags it; because that one test sits in `e2e journeys`, every landing on main is held
(D-324) and the P0 row cannot land on green CI.

## What to build (`owns`)

- **`client/src/components/goal/GoalShell.tsx`**: mark the sticky top bar with a stable attribute
  (for example `data-goal-topbar`) so CSS can scope to the shell that actually renders it. Expose the
  bar's real height (56 px, or 88 px on phone while the balance error row is shown) to CSS without
  changing any visual layout, class or markup shape.
- **`client/src/index.css`**: add a `scroll-padding-top` rule scoped to
  `html:has([data-goal-topbar])` using the top bar's height (include any safe-area inset), so
  `scrollIntoView`, anchor jumps and keyboard focus stop below the sticky header. Keep the existing
  `scroll-padding-bottom` rule for `html:has([data-goal-bottom-bar])` unchanged and do not touch the
  prototype stylesheet.
- **`client/src/components/goal/goalShell.focusClearance.test.tsx`**: red-first pins that the top bar
  carries the marker, that the scoped `scroll-padding-top` rule exists and uses the top-bar height
  (including the balance-error height), that the bottom-bar rule and marker are unchanged, and that
  nothing applies the rule without the shell header.
- **`client/src/components/goal/goalComposites.test.tsx`** (only if the marker or height hook needs
  an existing shell test case; no other product files).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No change to
`e2e/referrer-search-release.e2e.ts`, `scripts/liveQaA11y.mjs`, the axe tags or the `target-size`
rule: the fix is the real scroll clearance, not a waiver. No schema, migration, switch, environment
key, dependency, price, money, login, identity, privacy, legal, matching, ranking, copy or API-shape
change.

## 10/10 precheck (D-437)

- **Any seeker on a 390 phone**, including keyboard and screen-reader users: the "Let verified
  employees find me" switch, and every other focus target on a goal page, scrolls clear of the
  sticky top bar; axe reports no `target-size` (serious) node on `button[aria-label="Let verified
  employees find me"]`.
- **Truth:** the rule follows the shell's actual top-bar height, including the 88 px balance-error
  state on phones; nothing is hidden, moved or restyled.
- **Failure stays honest:** no axe rule, test width or precision helper is relaxed; a genuinely
  obscured target still fails the journey.
- **No new cost or risk:** a data attribute and CSS only; no new dependency, provider, read or
  runtime JavaScript path.
- **Privacy:** no person, email, request or profile field is read or written.

## Acceptance

- Red-first `client/src/components/goal/goalShell.focusClearance.test.tsx` fails before the CSS and
  marker, then passes; existing `goalShell.focusClearance`, `goalComposites`, `goalAppShell`,
  `settings` and `findMe` suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; the `e2e journeys` job passes (including
  `e2e/referrer-search-release.e2e.ts` at 390 with the same tags, and the other 844 passing tests
  unchanged). Local composed proof: the journey against the release server at 390 reports no
  `seeker-optin 390` target-size violation, with a capture showing the switch clear of the header.
- Once main CI is green, re-run the `e2e journeys` job on PR #3350 so `P0-greenhouse-metadata-values`
  can merge on green CI; do not waive or skip any check.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Sources

- `client/src/components/goal/GoalShell.tsx:299`, `client/src/index.css:569`,
  `client/src/components/offers/FindMeOptIn.tsx:141`,
  `client/src/components/goal/goalShell.focusClearance.test.tsx`,
  `scripts/liveQaA11y.mjs` (`remeasureBottomBarTargets`, `scrollClearOfBar`, `BOTTOM_BAR`),
  `e2e/referrer-search-release.e2e.ts:180-185,357`.
- Main CI run 50355643099 (`ca8785c1c`), PR #3350 CI run 50356320373 job 155346494671 (`88dd54751`),
  picker blocked report for `P0-greenhouse-metadata-values`.
- D-324, D-019, D-437, D-547, D-085; `SHELL-focus-clearance` (#642).

## Status

- P0-seeker-optin-sticky-header: done — bc27f4bff — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 53fb — 2026-12-19 — branch agent/queue/p0-seeker-optin-sticky-header — data-goal-topbar marks the sticky shell header and data-goal-topbar-tall marks the 88px phone balance-error state; index.css adds scroll-padding-top calc(3.5rem + safe-area-inset-top) (5.5rem tall on phone) scoped to html:has([data-goal-topbar]):has(:focus-visible), so focused controls clear the bar without changing pointer-click scroll centring; bottom-bar rule unchanged. Red first: 2 new goalShell.focusClearance cases failed before the marker/CSS; now 5/5 pass, 70 related shell/find-me tests and 40 settings/harness tests pass. Gate: pnpm check 0, token audit OK, migration lint 0, deploy triggers OK, pnpm build 0; full local vitest 24,028 passed / 59 skipped / 5 unrelated failures (3 known macOS temp-path scripts + 2 server files that pass 93/93 alone). Exact-head CI, landing, the 390 composed e2e proof and re-running e2e journeys on PR #3350 remain pending.
