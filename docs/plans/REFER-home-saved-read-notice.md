# REFER-home-saved-read-notice: `/referrer-home` hides a failed saved-ask read whenever any fresh row loaded

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2300.md) · `agent/queue/refer-home-saved-read-notice` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens `/referrer-home`. One new request loaded (`scope=new`), the saved-ask read failed (`scope=saved`), so the list shows just the new row and both count cards read `—`. Nothing says some requests could not load, nothing offers a retry, and any request they had already opened in `/queue` is missing from the list below. They think they have seen everything waiting on them.

## Evidence (28 Dec 2026, origin/main `f14fc7825`; code read; temporary vitest probe on the real `ReferrerHome`)

- **The error state is gated on an empty list.** `Waiting` (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:111-165`): `view.atCapacity` empty state (`:119-120`); `view.waiting.length === 0 && !view.waitingConfirmed && !view.waitingUnavailable` → `Checking your referral requests…` (`:121-124`); `view.waiting.length === 0 && !view.waitingComplete` → `<GoalErrorState title="We could not load your referral requests." body="Check your connection and try again." retry={{ label: "Try again", onClick: onRetry }} />` (`:125-128`); `view.waiting.length === 0` → empty state (`:129-135`); otherwise the `<ul>` of rows (`:136-163`). Any non-empty list skips the error branch.
- **What `waitingUnavailable` is.** `deriveReferrerHome` (`client/src/components/referrer-home/referrerData.ts:318-360`): `waiting` is the id-deduped union of pending `fresh` and `saved` rows (`:325-329`), `waitingUnavailable = data.saved === null` (`:334`), and a failed `scope=saved` read maps `saved: saved?.requests ?? null` in `fetchReferrerHomeSeparately` (`:241-259`). With one `scope=new` row and `scope=saved` failed, `waitingUnavailable === true` and `waiting.length === 1`; any saved pending request is absent from the list.
- **The cards say `—`, nothing explains it.** Both `CountCard`s share `waitingCountState` (`GoalReferrerHome.tsx:309,383-386`, D-1987), so the cards read `—Referral requests waiting` and `—Expiring soon`, but no sentence on the page names the failed read and no `Try again` belongs to it.
- **Sibling `/inbox` already shows the pattern.** `client/src/pages/goal/inbox/GoalInbox.tsx:198-214` renders a `role="alert"` line `Some conversations could not load.` with the error text and a `Try again` above the rows that did load, instead of hiding the failure (`:172-173` comment: "Rows that did load stay visible; a failed source is never shown as an empty inbox.").
- **Temporary vitest probe (28 Dec 2026, origin/main `f14fc7825`, then removed).** Real `ReferrerHome` (`client/src/pages/ReferrerHome.tsx` → `GoalReferrerHome`), verified at Wipro, `scope=new` → one pending row (id 31), `scope=saved` → 500: row rendered, result `{"cards":["—Referral requests waiting","—Expiring soon"],"errorSentence":false,"tryAgain":0,"alertCount":0}` (1/1 passed).
- **Existing tests leave it open.** `client/src/pages/referrerHome.test.tsx:291-301` (saved-down with an empty fresh list) pins the full-page error state; `:303-311` (fresh row expiring within a day while `scope=saved` fails) pins only the two card texts. No test renders a non-empty fresh list with a failed saved read and looks for a message or a retry.
- **Not covered** (28 Dec 2026, origin/main `f14fc7825`; `docs/plans/rows/` and open pull requests checked): `REFER-home-expiring-soon-truth` (D-1987, PR #6460) changed only the two cards' `state`; `REFER-home-prefetch-zero-stuck` (D-1440) covers the prefetch confirming read; no row, packet or open PR names this partial-failure notice.

## What to build (`owns`)

`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, `client/src/pages/referrerHome.test.tsx`, this packet and its row file.

- In `Waiting` (`GoalReferrerHome.tsx:111-165`), when `view.waitingUnavailable && view.waiting.length > 0`, keep the `<ul>` of rows rendered and show one notice above it (`role="alert"`), e.g. `Some referral requests could not load.` with `Check your connection and try again.` and a `Try again` button calling the existing `onRetry` (`home.refetch()`); the notice clears when the retry succeeds (the view's `waitingUnavailable` becomes false); the empty-list error branch (`We could not load your referral requests.` / `Check your connection and try again.` / `Try again`, `:125-128`), the `Checking…` branch, the empty state, the at-capacity state, the rows, both `CountCard` states and every other surface stay unchanged.
- Red-first tests in `client/src/pages/referrerHome.test.tsx`:
  - a fresh pending row with `scope=saved` answering 500 → the row still renders, `role="alert"` carries the partial-failure sentence, and a `Try again` button is present (fails before: no alert, no Try again); pressing it re-reads `scope=saved`, and when the second saved read succeeds with a saved pending row the list then shows both rows and the notice disappears;
  - the existing empty saved-down case keeps `We could not load your referral requests.` and `Try again`;
  - the existing fresh-only Expiring soon case keeps both cards `—`; healthy cases in `referrerHome.test.tsx`, `referrerHomeGoal.test.tsx` and `referrerHomeUnconfirmedZero.test.ts` stay green.
- **Not in scope:** no change to `client/src/components/referrer-home/referrerData.ts`, `CountCard`, `GoalNum`, the `/api/referrer/home` or `/api/company-referrals/inbox` contract, the waiting list rows, copy elsewhere, routes, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Truth (D-153):** when the saved-ask read fails and rows loaded, the page says so in plain words beside the rows instead of hiding the failure behind a `—`; the empty-list sentence is unchanged; no invented count.
- **Any device, keyboard and screen reader:** the notice is text in the same column above the list with a 44px-height action (`GoalButton`), announced as `role="alert"`; same DOM order and text at 390, 320 and 1280.
- **Empty, error, offline:** failed saved read with rows → partial notice; failed saved read with no rows → existing error sentence; offline keeps the existing notice; retry re-reads the home and clears the notice on success.
- **Privacy:** no data change.

## Acceptance

- Red-first pin fails before (no alert / no Try again with a fresh row while `scope=saved` fails) and passes after; `referrerHome.test.tsx`, `referrerHomeGoal.test.tsx` and `referrerHomeUnconfirmedZero.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/referrerHome.test.tsx client/src/pages/referrerHomeGoal.test.tsx client/src/pages/referrerHomeUnconfirmedZero.test.ts`, `pnpm build` and required CI on the exact head pass (D-082).
- Measured readback at 390x844 and 1280x900 on `/referrer-home` with `scope=new` returning one row and `scope=saved` failing: the row renders, the partial notice and `Try again` show, both cards `—`; healthy fixture unchanged; or state plainly it is unverified live.
- No server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `f14fc7825`: `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:111-165,309,383-386`; `client/src/components/referrer-home/referrerData.ts:241-259,318-360`; `client/src/pages/ReferrerHome.tsx`; `client/src/pages/referrerHome.test.tsx:291-311`; `client/src/pages/goal/inbox/GoalInbox.tsx:172-173,198-214`.
- Temporary vitest probe: real `ReferrerHome` with `scope=new` one pending row and `scope=saved` 500; cards `—Referral requests waiting` / `—Expiring soon`, `errorSentence: false`, `tryAgain: 0`, `alertCount: 0` (1/1 passed; file removed).
- Decisions and packets: D-2300, D-1987, D-1440 (`REFER-home-prefetch-zero-stuck`), D-437, D-153, D-010, D-026, D-434, D-200, D-085, D-515.

## Status

- REFER-home-saved-read-notice: done — DeepSeek V4.1 Flash · 9a1b — 2026-12-28 — branch agent/queue/refer-home-saved-read-notice — `Waiting` (`GoalReferrerHome.tsx`) now renders a `role="alert"` notice ("Some referral requests could not load." / "Check your connection and try again." with `Try again` calling `onRetry`) above the kept `<ul>` rows when `view.waitingUnavailable && view.waiting.length > 0`; the notice clears when the retry succeeds; the empty-list error, `Checking…`, empty, at-capacity branches, rows and both CountCard states are unchanged. Red-first `client/src/pages/referrerHome.test.tsx`: the partial-failure + retry test failed before (no notice) and passes after; `referrerHome`, `referrerHomeGoal`, `referrerHomeUnconfirmedZero` 92/92; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Live `/referrer-home` readback with `scope=saved` 500 and a fresh row is unverified (no authenticated session here).
- REFER-home-saved-read-notice: in progress — DeepSeek V4.1 Flash · 9a1b — 2026-12-28 — branch agent/queue/refer-home-saved-read-notice
