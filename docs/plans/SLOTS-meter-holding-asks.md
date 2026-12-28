# SLOTS-meter-holding-asks: the /requests meter counts asks the plan cap exempts

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L6.** [D-1202](../decisions/D-1202.md) · `agent/queue/slots-meter-holding-asks` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on `/requests` reads "Open requests 13 of 3" and fears their plan is broken or they owe something. The meter should tell them how many of their plan's slots are in use, matching the gate that actually enforces the cap. Uncertainty reduction (Hirsh) and honest money copy (D-153).

## Reproduce the finding

24 Dec 2026, issue [#5214](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5214): the QA seeker's `/requests` read **"Open requests 11 of 3 · Free plan"** (iOS run 51516528704, page build `0aaf60b55`), then **13 of 3** (run 51519200888), while the same account created another ask.

- `client/src/pages/MyRequests.tsx:166` prints `slots.open` of `slots.cap`; `shared/openAskSlots.ts` documents `open` as "The caller's own pending, unexpired asks".
- `server/db.ts:4261` `getOpenAskSlots` counts with `openAskCondition(userId, nowMs)` (`server/planGates.ts:40`), which counts pending, `waitingForCoverage = false` asks (with `ASK_NO_EXPIRY_ENABLED` true, all of them).
- The cap check (`server/db.ts:3284`) skips sandbox (`!sandbox`) and waiting (`!isWaiting`) asks, so the sandbox QA seeker (D-393 (a)) creates past the cap while the meter counts every ask.

The issue's own reading says the asks wait for coverage, but `openAskCondition` excludes waiting asks. Confirm from the live rows whether the QA seeker's asks are waiting or sandbox-covered before choosing the count.

## Owner decision (24 Dec 2026, #5214 comments)

1. First check the expiry reconciliation (`reconcileExpiredPendingReferrals` / `isAskExpired`): an ask whose expiry passed and was never swept must not inflate the number.
2. Then make the meter count slot-holding asks only. "3 of 3 used" is the number.
3. A separate line for asks waiting on a referrer is welcome if it costs nothing to add, but it is not a substitute for the plan-limit number, and the row must not be relabelled as something other than a plan limit.

## Future acceptance and rollback

1. Reproduce first in a test: a seeker with waiting asks (and the sandbox demo seeker) reads a meter that matches the plan gate.
2. Check expiry reconciliation before changing the count; an ask whose expiry passed and was never swept must not inflate the number.
3. The meter counts only slot-holding asks; a separate waiting line is optional.
4. No billing, price, cap, charge or refund change; the gate itself is unchanged.
5. Tests: waiting asks, sandbox asks, expired-unswept asks, cap reached, unlimited plan; `pnpm check`; exact-head CI.

**Rollback:** revert the meter/count change without touching the gate or stored asks.

## Status

- SLOTS-meter-holding-asks: todo — registered by CEO review (D-1202) — DeepSeek V4.1 Flash 1214 · b1ee — 2026-12-24 — no implementation yet.
- SLOTS-meter-holding-asks: in progress — deepseek-v4.1-flash · 27e4 — 2026-12-24 — the meter counts only slot-holding asks: `getOpenAskSlots` and the idempotent replay response report `open: 0` for the sandbox demo seeker (D-393 (a), zero slot limit, "slot meter never reads full"), matching the fresh-create response; waiting asks (D-061) and expired-unswept asks are already excluded by the same `openAskCondition` predicate the cap gate uses; red-first tests in `server/db.openAskSlots.test.ts`, `client/src/components/requests/requestModel.test.ts` and `client/src/pages/myRequests.goal.test.tsx`; [PR #5347](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5347) (commit 91dbeba94); exact-head CI and live `/requests` proof after landing still unverified.

### Check-first findings (24 Dec 2026, `deepseek-v4.1-flash · 27e4`)

- **Which asks the QA seeker has.** The QA seeker is the sandbox demo account `seeker@reviewer.skipwait.me` (D-393 (a), `shared/sandboxRequests.ts`). A sandbox request reaches only the demo referrer, so it is created covered (`waitingForCoverage = false`) and its creation skips the slot cap (`!sandbox`), while the fresh-create response already reports `slots: open 0` (commit `be87ed1c4`, "the slot meter never reads full"). The count of 13 therefore was not waiting asks: `openAskCondition` excludes `waitingForCoverage = true`, and only the sandbox exemption lets 13 covered asks exist on a Free wallet. `getOpenAskSlots` (and the replay branch) counted them, so `/requests` read "Open requests 13 of 3".
- **Expiry reconciliation.** With the ask clocks running (D-174 switch off), `openAskCondition` already excludes an ask past its 7-day visibility window (or a held personal-link/queue-allocation window) by the `nowMs` cutoffs even when no sweep has run; `GET /api/company-referrals/mine` also calls `reconcileExpiredPendingReferrals` first. With the clocks suspended (D-174, live) nothing expires and `isAskExpired` is always false, so `reconcileExpiredPendingReferrals` closes nothing and the gate counts the same asks as the meter. The new test pins the unswept expired ask case on the clocks-running path.
- **No gate or money change.** `openAskCondition`, the cap check, prices, plan limits, charges and refunds are untouched; only the read model's sandbox exemption and replay payload match what creation already did.
