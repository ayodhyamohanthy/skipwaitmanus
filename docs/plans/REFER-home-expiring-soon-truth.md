# REFER-home-expiring-soon-truth: the `/referrer-home` "Expiring soon" card prints a number when the waiting count is unknown

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1987.md) · `agent/queue/refer-home-expiring-soon-truth` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens `/referrer-home`. Their saved-ask read failed (`scope=saved`), so the page says `We could not load your referral requests.` with a `Try again`, and the "Referral requests waiting" card reads `—`. One card over, "Expiring soon" prints `0` — a number taken from the fresh list alone while the page itself says it could not read the list. On a prefetched empty bundle before the first read lands, the waiting card reads `Checking…` while "Expiring soon" prints `0`. The same rule the page already follows for the waiting count (HOME-unconfirmed-zero, D-1440) was never applied to this card.

## Evidence (28 Dec 2026, main `bb90819ac`; code read; temporary vitest probe on the real `ReferrerHome`)

- **The card and its truth states.** `CountCard` (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:78-94`) takes `state?: "number" | "checking" | "unavailable"` (default `"number"`, `:78`): `"checking"` renders `Checking…` (`:84-85`), `"unavailable"` renders `—` (`:86-87`), and anything else renders `<GoalNum>{value}</GoalNum>` (`:89`). The "Referral requests waiting" card passes `state={view.waitingUnavailable ? "unavailable" : view.waitingConfirmed ? "number" : "checking"}` (`:371-376`). The "Expiring soon" card is `:377`: `<CountCard label="Expiring soon" value={view.expiringSoon} icon={<CalendarClock className="size-4" aria-hidden="true" />} />` — no `state`.
- **What `deriveReferrerHome` knows.** `waiting` is the id-deduped union of pending `fresh` and `saved` rows (`client/src/components/referrer-home/referrerData.ts:324-327`); `waitingUnavailable = data.saved === null` (`:334`; a failed `scope=saved` read maps `saved: saved?.requests ?? null` in `fetchReferrerHomeSeparately`, `:241-259`, and the prefetch bundle does the same); `waitingConfirmed = !waitingUnavailable && !(data.fromPrefetch === true && waiting.length === 0)` (`:335`); `expiringSoon` filters that `waiting` array (`:340-343`). With `saved === null` the array holds only `fresh` rows, so `expiringSoon` is a partial count — 0 when only the saved list held the ask — while the section below renders the error sentence and retry (`GoalReferrerHome.tsx:125-128`).
- **Temporary vitest probe (28 Dec 2026, main `bb90819ac`, then removed).** Rendered the real `ReferrerHome` (`client/src/pages/ReferrerHome.tsx` → `GoalReferrerHome`) verified at Wipro, `scope=new` answering `{ requests: [] }`, `scope=saved` answering 500: the page settled on `We could not load your referral requests.` and the two cards read `WAITING_CARD: "—Referral requests waiting"` and `EXPIRING_CARD: "0Expiring soon"` (1/1 passed).
- **Existing tests leave it open.** `client/src/pages/referrerHome.test.tsx:96-104` pins `1Expiring soon` only on the healthy path; the saved-down case (`:291-297`) asserts the error sentence and the absence of the empty state, never the Expiring card; `client/src/pages/referrerHomeUnconfirmedZero.test.ts:82-98` covers `waitingUnavailable`/`waitingConfirmed` on `deriveReferrerHome` only; the prefetch tests (`client/src/pages/referrerHomeGoal.test.tsx:718-751`) assert `goal-count-checking`/`goal-waiting-checking`, never the Expiring card.
- **Not covered** (28 Dec 2026, main `bb90819ac`; `docs/plans/rows/` and open pull requests checked): no row, packet, decision or open PR names the Expiring soon card or an `expiringSoon` truth state; `REFER-home-prefetch-zero-stuck` (D-1440) fixed the stuck `Checking…` livelock and `REFER-impact-zero-state` (open PR #6419) is the `/referrer/impact` zero page; `HOME-unconfirmed-zero` (commits `d57bd0771`, `a2e8c90f8`, `9b4bfcfd2`) added the three states in `deriveReferrerHome` and the waiting card, not this one.

## What to build (`owns`)

`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, `client/src/pages/referrerHome.test.tsx`, `client/src/pages/referrerHomeGoal.test.tsx`, this packet and its row file.

- In `GoalReferrerHome`, give the Expiring soon card the waiting count's state: one shared value `const waitingCountState = view.waitingUnavailable ? "unavailable" : view.waitingConfirmed ? "number" : "checking";` passed as `state` to both `CountCard`s (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:371-377`), so the two cards cannot drift.
- Leave `deriveReferrerHome`, `CountCard`, the waiting card's own state, the list, the error sentence and every other surface unchanged; `expiringSoon` may stay a number in the view (the display decides whether to show it).
- Red-first tests:
  - `client/src/pages/referrerHome.test.tsx` in `does not claim a clear queue when the saved asks could not be read` (`:291-297`): assert `screen.getByText("Expiring soon").parentElement?.textContent` is `"—Expiring soon"` (fails before: `"0Expiring soon"`) beside the waiting card's `—`.
  - `client/src/pages/referrerHome.test.tsx`: a fresh row expiring within a day (`createdAt: now - 6.5 * DAY`) while `scope=saved` fails → waiting card `—` and Expiring card `—`, never `1` (fails before).
  - `client/src/pages/referrerHomeGoal.test.tsx` (prefetch harness at `:700-751`): a prefetched empty bundle before its confirming read answers → the Expiring soon card reads `Checking…` (fails before: `0Expiring soon`); the existing healthy case `counts only referrals expiring within a day...` stays `1Expiring soon` and a confirmed empty home still prints `0`.
  - Existing cases in `referrerHome.test.tsx`, `referrerHomeGoal.test.tsx` and `referrerHomeUnconfirmedZero.test.ts` stay green.
- **Not in scope:** no change to `client/src/components/referrer-home/referrerData.ts`, `CountCard`, `client/src/components/goal/GoalNum.tsx`, the `/api/referrer/home` contract, the waiting list, copy elsewhere, routes, the server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Truth (D-153):** the Expiring soon card prints a number only when the waiting count is confirmed; on a failed read it shows `—` beside the error sentence, on an unconfirmed prefetched empty bundle it shows `Checking…`, and a confirmed zero still prints `0`. No new promise or count.
- **Any device, keyboard and screen reader:** same DOM order and text at 390, 320 and 1280; the card's label stays `Expiring soon`; the change is text, no focus or layout change.
- **Empty, error, offline:** failed saved read → both cards `—`; prefetched empty before the read → both cards `Checking…`; confirmed empty → `0`; the error sentence and `Try again` are unchanged.
- **Privacy:** no data change.

## Acceptance

- Red-first pins fail before (Expiring card `0Expiring soon` in the saved-down and prefetched-empty states) and pass after; `referrerHome.test.tsx`, `referrerHomeGoal.test.tsx` and `referrerHomeUnconfirmedZero.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/referrerHome.test.tsx client/src/pages/referrerHomeGoal.test.tsx client/src/pages/referrerHomeUnconfirmedZero.test.ts`, `pnpm build` and required CI on the exact head pass (D-082).
- Measured readback at 390x844 and 1280x900 on `/referrer-home` with `scope=saved` failing: waiting card `—`, Expiring soon `—`, error sentence with retry; healthy fixture: `1Expiring soon`; or state plainly it is unverified live.
- No server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `bb90819ac`: `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:78-94,125-128,371-377`; `client/src/components/referrer-home/referrerData.ts:241-259,300-301,318-366`; `client/src/pages/ReferrerHome.tsx`; `client/src/pages/referrerHome.test.tsx:96-104,291-297`; `client/src/pages/referrerHomeGoal.test.tsx:718-751`; `client/src/pages/referrerHomeUnconfirmedZero.test.ts:82-98`.
- Temporary vitest probe: rendered the real `ReferrerHome` with `scope=new` `{ requests: [] }` and `scope=saved` 500; waiting card `—Referral requests waiting`, Expiring card `0Expiring soon` (1/1 passed; file removed).
- Decisions and packets: D-1987, D-1440 (`REFER-home-prefetch-zero-stuck`), D-437, D-153, D-010, D-026, D-434, D-200, D-085, D-515; `HOME-unconfirmed-zero` commits `d57bd0771`, `a2e8c90f8`, `9b4bfcfd2`.

## Status

- REFER-home-expiring-soon-truth: done — 713ef8d99 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · c8c2 — 2026-12-28 — branch agent/queue/refer-home-expiring-soon-truth — the Expiring soon card now shares one `waitingCountState` with the waiting card (`GoalReferrerHome.tsx:371-377`): `—` on a failed saved read, `Checking…` while a prefetched empty bundle awaits its confirming read, number otherwise; red-first tests in `referrerHome.test.tsx` (saved-down and fresh-only saved-down: `—Expiring soon`, never `0`/`1`) and `referrerHomeGoal.test.tsx` (pending prefetch: `Checking…Expiring soon`; confirmed empty stays `0Expiring soon`) failed before and pass after; focused `referrerHome`, `referrerHomeGoal`, `referrerHomeUnconfirmedZero` 3 files / 86 tests pass, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; local fixture readback (Vite dev server + headless Chromium route mocks, 390x844 and 1280x900): saved-down empty → both cards `—` beside "We could not load your referral requests." with `Try again`; saved-down with a fresh row expiring within 12 h → both cards `—`; healthy → `1Referral requests waiting` / `1Expiring soon`; live readback on the deployed release pending (unverified).
