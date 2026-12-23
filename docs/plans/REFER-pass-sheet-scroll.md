# REFER-pass-sheet-scroll: the phone pass sheet (GoalSheet) has no max-height or scroll, so a rules request clips its top off-screen

| Field | Value |
|---|---|
| Task / tier | `REFER-pass-sheet-scroll` / Tier 2 |
| Lane / branch | `refer-pass-sheet-scroll` / `agent/queue/refer-pass-sheet-scroll` |
| Packet | `docs/plans/REFER-pass-sheet-scroll.md` |
| Checked | main `41b0e698d`, D-1104 |
| Depends on | none |

## Why

The `/queue` pass sheet and the `/conversation` phone pass sheet both use the shared `GoalSheet`
(`client/src/components/goal/GoalSheet.tsx`). Its Radix `Dialog.Content` is anchored to the bottom
of the viewport (`fixed inset-x-0 bottom-0`) with **no `max-height` and no `overflow-y-auto`**, so
when the content is taller than the viewport the top of the sheet is pushed above the top edge and
cannot be scrolled to (the modal dialog locks the page behind it). The phone `GoalDrawer` beside it
does the opposite: `fixed inset-x-0 bottom-0 top-2 flex flex-col` with a `flex-1 overflow-y-auto`
body and a sticky footer (`GoalDrawer.tsx:58-62`).

The pass sheet grows with a rules request (D-517): `PostRulesDeclineChoices` adds up to five
"Didn't follow: …" choices plus "Not a fit for this role", then the seven general reasons
(`min-h-11` each), the note and Cancel. Measured with Playwright on the dev server using the exact
classes and content (5 rules + 7 reasons):

| viewport | sheet height | sheet top | title top | overflow-y | max-height | clipped |
|---|---|---|---|---|---|---|
| 390x844 | 908 | -64 | -40 | visible | none | yes |
| 360x780 | 908 | -128 | -104 | visible | none | yes |
| 320x568 | 948 | -380 | -356 | visible | none | yes |
| 1280x900 | 860 | 40 | 64 | visible | none | no (short rules only) |

With one rule at 320x568 the sheet is about 730px tall (top about -162). Without rules it fits
(540px at 390, 560px at 320). `scrollHeight == clientHeight` in every case, so the clipped top is
unreachable: a phone referrer on a rules request cannot see the title, the rule-named decline
choices or the first general reasons.

Code read (main `40b0c3351`):

- `client/src/components/goal/GoalSheet.tsx:12-20` — `Dialog.Content` className
  `g-scope animate-g-sheet-in fixed inset-x-0 bottom-0 z-50 rounded-t-[12px] bg-g-surface px-4 pt-2 pb-5`
  (no `max-h-*`, no `overflow-y-auto`, no flex column).
- `client/src/pages/MyCompanyInbox.tsx:649-664` — the `/queue` pass sheet renders
  `PostRulesDeclineChoices` + the 7 `PASS_REASON_OPTIONS` buttons (`min-h-11`) + note + Cancel.
- `client/src/pages/conversation/ReferrerConversation.tsx:333-361` — the `/conversation` phone pass
  sheet renders the same content plus a Cancel/Pass footer.
- `client/src/components/goal/GoalDrawer.tsx:58-62` — the phone drawer's working pattern:
  `flex flex-col` + `flex-1 overflow-y-auto` body + non-scrolling footer.
- `shared/opportunityAskRules.ts:11` — `OPPORTUNITY_RULE_LIMIT = 5`.

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`REFER-queue-pass-sheet-radiogroup` (D-1093, PR #4461) is the sheet's role;
`REFER-queue-pass-button-dialog-state` (PR #4481) is the Pass button's `aria-haspopup`/`aria-expanded`;
`REFER-pass-reason-stale-pick` (D-1021, PR #4472) is the desktop popover's stale pick;
`REFER-pass-reason-digit-shortcut` (D-1019) is the desktop digit listener;
`REFER-queue-phone-decision` (D-1027) is the decision dock order;
`REFER-conversation-accept-step-focus` (D-1047) is the accept step focus. No row references
`GoalSheet` height or scrolling.

## The ruling

A sheet must stay inside the viewport and scroll its content, so a phone referrer on a rules
request can reach the title, the rule-named decline choices and every reason. Rated 7/10
(changeable): rules are optional and most requests have none, but a rules request is exactly where
the rule-named decline choices matter, and at 320x568 even one rule overflows.

Strongest counterargument: a sheet that scrolls can hide its own bottom action behind the fold, so
the fix should keep the sheet's actions reachable (a scrollable body with the actions in view, or a
sticky footer) rather than only adding overflow.

## What to build (`owns`)

- **`client/src/components/goal/GoalSheet.tsx`**: constrain the sheet to the viewport (for example
  `max-h-[calc(100dvh-...)]` or `max-h-dvh`) and make its content scroll (`overflow-y-auto`, or a
  flex column with a scrollable body and a non-scrolling footer), keeping the bottom-anchored look,
  the drag handle, the animation and the desktop layout where content fits. One shared fix covers
  the `/queue` and `/conversation` pass sheets and the other `GoalSheet` callers (OutcomePanel,
  PersonalLoginSheet, EmploymentSheet, InstallPrompt, GoalSeekerForm).
- **`client/src/components/goal/goalComposites.test.tsx`** (red first): assert the sheet carries the
  viewport max-height and scroll classes; keep the existing GoalSheet/GoalDrawer tests green.
- **`design/goal-ui/captures/refer-pass-sheet-scroll/`**: 320x568, 390x844 and 1280x900 captures
  with a 5-rule pass sheet, the measurement script and `PROOF.md` showing the title and first rule
  choice reachable by scroll and the Cancel/Pass actions reachable.
- **This packet**, **`docs/plans/tasks/1378-REFER-pass-sheet-scroll.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on a phone, any rule count:** on `/queue` and `/conversation` at 320x568 and
  390x844 a pass sheet with 5 rules stays inside the viewport, scrolls to its title and first rule
  choice, and its Cancel/Pass actions are reachable; the desktop 1280 layout is unchanged where
  content fits.
- **Truth:** no copy changes; the sheet still says the same words and the one-tap reasons stay
  one-tap.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** CSS/classes and tests only; no new dependency, provider, table, key or
  paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first test fails before the classes and passes after; affected goal-composite and pass-sheet
  suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- Captures/measurements at 320x568 and 390x844 of a 5-rule pass sheet showing the sheet top >= 0,
  the title and first rule choice reachable by scrolling, and Cancel/Pass reachable; a 1280x900
  capture showing the desktop layout unchanged (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 22 Dec 2026 (main `40b0c3351`): `client/src/components/goal/GoalSheet.tsx:12-20`;
  `client/src/components/goal/GoalDrawer.tsx:58-62`; `client/src/pages/MyCompanyInbox.tsx:649-664`;
  `client/src/pages/conversation/ReferrerConversation.tsx:333-361`;
  `shared/opportunityAskRules.ts:11`; D-517, D-437, D-153, D-434, D-200, D-085.
- Playwright measurement on the dev server at 390x844, 360x780, 320x568 and 1280x900 with the exact
  `GoalSheet` classes and a 5-rule + 7-reason pass sheet.

## Re-sync (D-1104)

Re-synced 22 Dec 2026 against main `41b0e698d`, D-1104 (D-202). Newer decisions read:
D-1093, D-1094, D-1095, D-1096, D-1098, D-1099, D-1101, D-1102, D-1103, D-1104.

- **D-1093** is the unblock ruling for `REFER-queue-pass-sheet-radiogroup` (the pass sheet's
  `role="group"` fix, PR #4461): it changes the sheet's role attribute only; height, `max-height`
  and scrolling are untouched. Unaffected.
- **D-1094** registers `REFER-dialog-background-inert` for the `/referrer` sign-in and setup
  dialogs (custom modals, not `GoalSheet`). Unaffected.
- **D-1095** admits SmartRecruiters as a catalog provider (`JOBS-smartrecruiters`). Unaffected.
- **D-1096** records the deferred one-file-per-task-row migration and `scripts/rebaseAssignmentRows.mjs`;
  it changes how rows are stored, not this packet's fix, owns or acceptance. Unaffected.
- **D-1098** is this row's registration decision; its evidence, rating and fix match this packet. No change.
- **D-1099** retires `SEARCH-jobs-workday` under D-469. Unaffected.
- **D-1101** (`AUTH-email-link-return`) carries the seeker's `returnTo` in the emailed sign-in link
  and moves the signed-out ask draft to a one-hour device store; it touches the seeker sign-in path and
  `askPrefill`, not `GoalSheet` or the pass sheets. Unaffected.
- **D-1102** (production behind main opens an issue) is the live-behind monitor; it does not change the
  pass sheet or this packet. Unaffected.
- **D-1103** (a verified job source can be re-pointed only by a proof-gated re-verify) is board discovery
  and the jobs index; it does not change `GoalSheet` or this packet. Unaffected.
- **D-1104** (`ASK-role-title-slogan`) is the seeker/`/ask` job-link role title; it does not touch
  `GoalSheet` or the pass sheets. Unaffected.

No code, scope, owns or acceptance change; `syncedTo` set to `D-1104`.

## Status

- REFER-pass-sheet-scroll: todo — registered by CEO review (D-1098) — 2026-12-22; re-synced to D-1104.
- REFER-pass-sheet-scroll: in progress — Kimi k3.1 pro · 8972 — 2026-12-22 — branch agent/queue/refer-pass-sheet-scroll — `GoalSheet` is now a viewport-bound flex column (`max-h-[calc(100dvh-0.5rem)]`, `flex-col`) with its body in a `min-h-0 overflow-y-auto` `goal-sheet-body`; the handle and title stay `shrink-0` and the bottom-anchored look, animation and desktop layout are unchanged. Red-first `goalComposites` case failed before; after, `goalComposites` + the referrer-conversation rules and inbox review suites 63/63 pass and seven caller suites 120/120 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; captures at 320×568, 390×844 and 1280×900 with a 5-rule sheet in `design/goal-ui/captures/refer-pass-sheet-scroll/` show the sheet inside the viewport (`top` 8/8/36), the title and first rule choice reachable by scroll and Cancel and the reasons reachable. Not landed: live release red lights hold landings (D-212).
