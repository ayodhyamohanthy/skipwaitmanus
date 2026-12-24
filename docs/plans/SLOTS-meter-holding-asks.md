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
