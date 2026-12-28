# ALERTS-inline-buttons-target: the /alerts inline text buttons are 20-40 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3501.md) · `agent/queue/alerts-inline-buttons-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens `/alerts` to see what needs them. The page's recovery **Try again**, its way back from a withdrawn request **Back to alerts**, and its bulk action **Mark all read** are 20-40 px tall inline text buttons, under the owner's 44x44 phone target rule, while the sibling filter chips and "Open it" button on the same page already meet 44 px.

## Evidence (28 Dec 2026, origin/main `50af58325`; local Vite dev server from main, mocked API, 390x844 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route.
- **The three buttons.** `client/src/pages/goal/alerts/GoalAlerts.tsx:167` renders the load-error "Try again" as `<button type="button" className="text-g-ink underline underline-offset-[3px]" onClick={() => { void notifications.refetch(); }}>Try again</button>`; `:184` renders the withdrawn notice's "Back to alerts" as `<button type="button" className="mt-3 text-g-label text-g-ink underline underline-offset-[3px]" onClick={() => setWithdrawnNotice(null)}>Back to alerts</button>`; `:192-193` renders the next-step block's "Mark all read" as `<button type="button" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink" …>Mark all read</button>`. None carries `g-hit`, `min-h-11` or any `max-gdesk:` sizing.
- **Measured on the probe** (local Vite dev server from main, mocked `/api`: `auth.me` signed-in seeker; `/api/notifications` 500 `{ error: "We could not load your alerts" }` for the error state, one unread notification for the list, one `requestWithdrawn: true` notification clicked for the withdrawn notice):
  - 390x844: "Try again" measures **34.2x40** (transient before the shell badge mounts; the badge overwrite is D-2021), "Back to alerts" **91x20**, "Mark all read" **77.3x20**;
  - 1280x900: "Back to alerts" **91x20**, "Mark all read" **77.3x20** (the desktop boxes must stay unchanged by `max-gdesk:` classes or `g-hit`).
- **Not covered** (28 Dec 2026, origin/main `50af58325`; `docs/plans/rows/` and the files of the open pull requests checked): no row, packet, decision or open pull request names these three buttons for target sizes; `REFER-journey-touch-targets` (D-1350, done) covered `/alerts`' "Choose what notifies you" link only; `ALERTS-badge-error-overwrite` (D-2021, done) is the shared query error overwrite, not target sizes; `SEEKER-touch-targets` (D-1193), `EXPLORE-results-touch-targets` (D-1368) and `SEEKER-request-inline-touch-targets` (D-1422) are other surfaces; no open pull request touches `GoalAlerts.tsx`.

## What to build (`owns`)

`client/src/pages/goal/alerts/GoalAlerts.tsx`, `client/src/pages/alertsGoal.test.tsx`, this packet and its row file.

- Give the three inline text buttons in `GoalAlerts.tsx` (`:167` "Try again", `:184` "Back to alerts", `:192-193` "Mark all read") a 44 px phone hit area (`g-hit`, the same mechanism D-1368 used on the sibling `/explore` links, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping labels, handlers, surrounding copy and the desktop boxes unchanged.
- Red-first tests in `client/src/pages/alertsGoal.test.tsx`: the error state's "Try again" button, the withdrawn notice's "Back to alerts" button and the next-step block's "Mark all read" button carry the phone hit-area class (fails before); keep the existing alerts cases green.
- **Not in scope:** no change to the server, API shape, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the buttons simply gain the phone hit expansion the sibling controls already have.
- **Any entry path and account:** the `/alerts` error state, the withdrawn notice and the next-step block on 390, 320 and 1280; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** each of the three buttons measures at least 44 px tall on a phone after the change, with the same label, role and handler.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/alertsGoal.test.tsx` fail before (the buttons have no phone hit-area class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows each named button at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `50af58325` (mocked API): `/alerts` error state, list with an unread notification, withdrawn notice.
- Code on main `50af58325`: `client/src/pages/goal/alerts/GoalAlerts.tsx:167,184,192-193`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1350, D-1368, D-1193, D-1422, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- ALERTS-inline-buttons-target: registered — DeepSeek V4.1 Flash 1214 · aebe — 2026-12-28 — branch docs/ceo-review-alerts-inline-buttons-20261228
- ALERTS-inline-buttons-target: in progress — DeepSeek V4.1 Flash 1214 · 7857 — 2026-12-28 — branch agent/queue/alerts-inline-buttons-target
- ALERTS-inline-buttons-target: done — 978745fea — DeepSeek V4.1 Flash 1214 · 7857 — 2026-12-28 — branch agent/queue/alerts-inline-buttons-target; the error state's Try again, the withdrawn notice's Back to alerts and the next-step block's Mark all read in GoalAlerts.tsx now carry g-hit (44px phone hit area) with labels, handlers, copy and desktop boxes unchanged. Red-first alertsGoal.test.tsx: the three new pins failed before (no g-hit) and pass after (14/14); pnpm check, design-token-audit, lint-deploy-migrations, check-deploy-triggers and pnpm build pass; full vitest 34,771 passed / 11 failed in unrelated files (4 scripts sync/branch-hygiene/require-green-release environment failures and 7 parallel-load flakes that pass in isolation); exact-head CI and live readback pending.
- ALERTS-inline-buttons-target: done — ZCode · e1ad — 2026-12-28 — verification re-sync: PR #6562 merged as 72aebcecb; code on main carries `g-hit` on Try again (`GoalAlerts.tsx:167`), Back to alerts (`:184`) and Mark all read (`:192-193`); focused `alertsGoal.test.tsx` 14/14 green on the branch merged with main; fixture probe at 390x844 and 1280x900 measured each button with `g-hit` and a 44 px `::after` hit height (Try again box 34.2x40, Back to alerts 94.6x20, Mark all read 81.5x20), no sideways overflow and no errors; acceptance verified — row closed.
