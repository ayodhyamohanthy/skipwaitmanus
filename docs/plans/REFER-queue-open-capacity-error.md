# REFER-queue-open-capacity-error: a failed Open referral capacity POST shows "We could not load your queue"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1900.md) · `agent/queue/refer-queue-open-capacity-error` · no dependencies. Implementation needs a separate assignment.

**Human:** An at-capacity referrer with an empty queue opens `/queue`, taps **Open referral capacity**, and the request fails (network, 500, or the server's refusal). The page swaps "Ready to help?" for **"We could not load your queue"** with the failure sentence and one **Try again** that reloads the queue instead of retrying the capacity request — and the "Open referral capacity" action is gone.

## Evidence (28 Dec 2026, main `e22ca5418`; local Vite dev server from main, mocked API, 390x844 and 1280x900)

- **The action and its catch.** `client/src/pages/MyCompanyInbox.tsx:313-321` `openReferralCapacity()` clears `error` and `notice`, `POST`s `/api/company-referrals/availability/open` with `{ slotCount: 1 }`, and on any failure sets the shared `error` (`:320`).
- **The render treats it as a queue-load failure.** `:427`: `else if (loadFailed || (error && !requests.length)) body = <GoalErrorState title="We could not load your queue" body={error} retry={{ label: "Try again", onClick: () => { setError(""); void loadInbox(); } }} />;` — while the queue is empty (`requests.length === 0`), any `error` renders the load-failure state, whose Try again re-reads the inbox. The shell's other error line only shows when `requests.length` is non-zero (`:366`).
- **What disappears.** The at-capacity empty state (`:437-442`: title "Ready to help?", body "Open one real referral slot. Only the next private request for your company is notified.", action "Open referral capacity") is replaced by that error state.
- **Measured on the probe** (mock `GET /api/referrer/home` → `{ home: { routing: { state: "at_capacity" } } }`, `GET /api/company-referrals/inbox?scope=new|saved` → `{ requests: [] }`, `POST /api/company-referrals/availability/open` → 500 `{ error: "We could not open a referral slot right now. Nothing changed." }`):
  - before the click, 390x844 and 1280x900: "Ready to help? Open one real referral slot. Only the next private request for your company is notified." with an "Open referral capacity" button;
  - after the click, both widths: `h1` "Help the right person get referred.", then the error state **"We could not load your queue"** with the POST's message and a single **Try again** button; "Ready to help?" and "Open referral capacity" are gone, and nothing names the capacity request as the action that failed.
- **Not covered** (28 Dec 2026, main `e22ca5418`; `docs/plans/rows/` and open pull requests checked): `REFER-queue-routing-unknown` (D-996) is the failed routing read (unknown state) and its retry (`:444-449` branch); `REFER-queue-email-promise`, `REFER-queue-stale-request` (D-1390), `REFER-queue-decline-race-copy` and `REFER-queue-race-credit-copy` cover other queue paths; `myCompanyInbox.auth.test.tsx:61-68` and `myCompanyInbox.serverAccess.test.tsx:67` exercise only a successful `availability/open` POST; no row, packet, decision or open PR names the failed `availability/open` state or the `error && !requests.length` branch.

## What to build (`owns`)

`client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/myCompanyInbox.pendingStates.test.tsx`, this packet and its row file.

- Keep the open-capacity failure separate from the queue-load failure: for example a dedicated `capacityError` state (or equivalent) set only by `openReferralCapacity()`'s catch and cleared when the action starts or succeeds, so the `:427` "We could not load your queue" state is entered only by `loadFailed`; an empty at-capacity queue stays in its "Ready to help?" state after a failed POST.
- Show the server's error sentence beside/in the at-capacity state (e.g. `role="alert"`) with a retry that calls `openReferralCapacity()` again, while the "Open referral capacity" action remains available (or is itself the retry); clear the message when the action starts or succeeds.
- Keep `loadInbox()`'s failed-load state (title "We could not load your queue", Try again → `loadInbox`), the paused / active / at_capacity / unknown-routing states, the success notice (`allocatedCount` line) and the `openingCapacity` busy label unchanged.
- Red-first tests in `client/src/pages/myCompanyInbox.pendingStates.test.tsx`: at `at_capacity` with an empty queue and `POST /api/company-referrals/availability/open` answering 500 then 200 — after the failed press the page still shows "Ready to help?" (never "We could not load your queue"), an alert carries the server's sentence, and the retry action issues a second `POST /api/company-referrals/availability/open`; on success the existing notice shows; a failed inbox read still renders "We could not load your queue" with Try again re-reading `/inbox`; keep the existing paused/active/at_capacity/unknown cases and both existing open-capacity tests green.
- **Not in scope:** no change to the API, server, copy outside this state, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** a failed capacity POST says the capacity request failed and leaves the at-capacity state and action in place; a failed inbox read keeps its own "We could not load your queue" message.
- **Any referrer, any device:** 390, 320 and 1280 at `/queue` in at_capacity with an empty queue; the retry re-posts the action and a second press works.
- **Accessibility and phone rules:** the alert is `role="alert"` with plain words; the action keeps its existing 44px phone box; no layout overflow added.
- **Empty, error, offline:** the failed POST, its retry and a failed inbox read are each distinct and truthful; nothing else in the queue's states changes.

## Acceptance

- Red-first test in `client/src/pages/myCompanyInbox.pendingStates.test.tsx` fails before (it renders "We could not load your queue" after the failed open-capacity POST) and passes after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/myCompanyInbox.pendingStates.test.tsx client/src/pages/myCompanyInbox.auth.test.tsx client/src/pages/myCompanyInbox.serverAccess.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/queue` with an at-capacity empty queue and a failing `availability/open`: the page stays on "Ready to help?", shows the failure sentence, and the retry re-posts the action; 0 horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `e22ca5418`: `client/src/pages/MyCompanyInbox.tsx:313-321,366,427,437-442,444-449`.
- Local probe: Vite dev server from main, mocked `/api/referrer/home` at `at_capacity`, empty inbox, `POST /api/company-referrals/availability/open` 500, at 390x844 and 1280x900.
- Related rows: D-996 (`REFER-queue-routing-unknown`), D-1390 (`REFER-queue-stale-request`), D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-queue-open-capacity-error: done — 2e379eaad — ZCode · 7c39 — 2026-12-28 — branch agent/queue/refer-queue-open-capacity-error. Built: `openReferralCapacity()` now records its failure in a dedicated `capacityError` state shown as a `role="alert"` inside the `at_capacity` empty state with a `Try again` that re-posts `/api/company-referrals/availability/open`; `loadFailed` is the only "We could not load your queue" path. Evidence: red-first `myCompanyInbox.pendingStates.test.tsx` 1 failed before / 28 pass after; pendingStates + auth + serverAccess 44/44; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; local readback 390x844 and 1280x900 on `/queue` with an at-capacity empty queue and a failing `availability/open` keeps "Ready to help?", shows the server sentence, Try again re-posts (2 POSTs) and the success notice shows, 0 horizontal overflow. Full local `pnpm vitest run` not completed (machine load; unrelated `branchHygiene`/`syncClone`/`syncTidy` suites fail on untouched main in this environment); required CI on exact head is the full-suite gate. Live readback after release unverified.
