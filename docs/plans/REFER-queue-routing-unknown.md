# REFER-queue-routing-unknown: the /queue empty state treats a failed routing read as at-capacity

| Field | Value |
|---|---|
| Task / tier | `REFER-queue-routing-unknown` / Tier 2 |
| Lane / branch | `refer-queue-routing-unknown` / `agent/queue/refer-queue-routing-unknown` |
| Packet | `docs/plans/REFER-queue-routing-unknown.md` |
| Checked | main `528555206`, D-996 |
| Depends on | none |

## Why

`MyCompanyInbox` (`/queue`) loads the queue and the referrer's routing state together
(`client/src/pages/MyCompanyInbox.tsx:151-168`):

```ts
const [fresh, saved, home, prefs] = await Promise.all([
  companyFetch<InboxPayload>("/api/company-referrals/inbox?scope=new"),
  companyFetch<InboxPayload>("/api/company-referrals/inbox?scope=saved"),
  companyFetch<ReferrerHomePayload>("/api/referrer/home").catch(() => null),
  companyFetch<ReferrerPrefsPayload>("/api/referrer-preferences").catch(() => null),
]);
const state = home?.home?.routing?.state;
setRoutingState(state === "paused" || state === "active" || state === "at_capacity" ? state : null);
```

The two routing reads swallow every failure to `null` (`:158-159`), and `routingState` becomes
`null` for a failed, malformed or missing answer (`:162`). The empty-queue branch (`:348-361`)
then falls through to the at-capacity nudge:

- `routingState === "paused"` → "New requests are paused" + "Open settings";
- `routingState === "active"` → "No requests right now.";
- **anything else (including `null`)** → "Ready to help?" with **Open referral capacity**, which
  POSTs `/api/company-referrals/availability/open` with `slotCount: 1` (`:240-247`).

So a referrer who paused new requests (or is active) and opens `/queue` while
`/api/referrer/home` fails transiently — or answers malformed — sees "Ready to help?" and a
button that allocates a referral slot, contradicting their pause, with no error or retry for the
failed routing read. That is a silent failure and a real mutation offered on unknown state
(AGENTS.md: "Silent failure is a defect"; D-153: promise only what works).

The tests pin the three known states (`client/src/pages/myCompanyInbox.pendingStates.test.tsx:156-204`:
paused, active with/without email, at-capacity) but not the failed read.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`**: track the routing read separately from the queue
  read — e.g. `routingState: RoutingState | "unknown"` (or a `routingFailed` flag) set when
  `/api/referrer/home` rejects or answers no valid state; keep the queue rows and the queue error
  state unchanged. When the queue is empty and the routing state is unknown, do not show "Ready to
  help?" or the "Open referral capacity" button; show an honest retryable state (e.g. a
  `GoalErrorState`/`GoalEmptyState` with "We couldn't check your referral capacity" and a "Try
  again" that re-reads `/api/referrer/home` without re-fetching the whole queue, or a plain "We
  couldn't check whether you are accepting requests" line with retry). Keep paused → "New requests
  are paused" + "Open settings", active → "No requests right now." with the email promise rules,
  at_capacity → "Ready to help?" + "Open referral capacity" exactly as today. Keep the
  `notifyNewAsk` unknown-preference rule (`:354-357`, test at `:194-199`) unchanged.
- **`client/src/pages/myCompanyInbox.pendingStates.test.tsx`** (red first): add cases for
  `/api/referrer/home` rejecting and answering malformed/empty — the empty queue shows the honest
  unknown-state message and retry, never "Ready to help?" or "Open referral capacity"; retry
  re-reads and then shows the paused/active/at_capacity state; the existing
  paused/active/at-capacity tests stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1335-REFER-queue-routing-unknown.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price,
money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone:** a paused or active referrer whose `/api/referrer/home`
  read fails sees an honest "couldn't check" state with retry, never a "Ready to help?" nudge or
  an "Open referral capacity" button that contradicts their pause.
- **Truth:** the empty state only offers the capacity action when the server actually answered
  `at_capacity`.
- **Known states unchanged:** paused, active (email on/off/unknown) and at_capacity keep today's
  copy and actions.
- **Failure stays honest:** the failed routing read is visible with a retry; the queue rows and
  the queue error state are untouched.
- **No new cost or risk:** one client state and its tests.

## Acceptance

- Red-first `client/src/pages/myCompanyInbox.pendingStates.test.tsx`; affected queue suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a signed-in referrer on `/queue` with an empty queue and a failed
  `/api/referrer/home` read sees the honest unknown-state message and retry, and never the "Open
  referral capacity" button; paused/active/at_capacity states unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login method,
  identity, privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `528555206`): `client/src/pages/MyCompanyInbox.tsx:81-83,137,151-168,240-247,348-361`;
  `client/src/pages/myCompanyInbox.pendingStates.test.tsx:156-204`;
  `client/src/pages/myCompanyInbox.auth.test.tsx:65-66`;
  `client/src/pages/myCompanyInbox.serverAccess.test.tsx:66`.
- D-055, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-queue-routing-unknown: done — d4436cdf6 — DeepSeek V4.1 Flash · a41f — 2026-12-21 — branch agent/queue/refer-queue-routing-unknown. `MyCompanyInbox` now tracks the routing read separately (`applyRouting` for the initial `/api/referrer/home` read and `retryRouting` for the retry); when the queue is empty and the routing state is unknown (HTTP failure, empty answer or malformed state), it renders the retryable `GoalErrorState` "We couldn't check your referral capacity" with "Try again" reading only `/api/referrer/home`, never "Ready to help?" or "Open referral capacity"; paused, active (email on/off/unknown) and at_capacity are unchanged and the queue error branch still takes precedence. Red-first: the 6 new cases failed before the change; after, `myCompanyInbox.pendingStates.test.tsx` passes 22/22 and the 13 affected queue suites pass 150 tests. Two existing at-capacity fixtures outside the packet's owns list (`myCompanyInbox.auth.test.tsx:62`, `myCompanyInbox.serverAccess.test.tsx:44`) now return an explicit `at_capacity` home payload so their unchanged assertions still test that state; no assertion was weakened. Full gate on merged branch head `4f6f90495` (main `379cf475d`): `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full Vitest 28,888 passed, 5 failed, 70 skipped, with all 5 failures outside this diff: the 3 macOS `/var` script tests (`branchHygiene`, `syncClone`, `syncTidy`) and 2 load flakes (`referrerSlackRoutes`, `skippieSeekerRoutes.purchase`) that pass 17/17 in isolation. Required CI is tracked on the pull request; after-deploy live check pending, landing held by live release incident #4262 (D-212/D-520(5)).
