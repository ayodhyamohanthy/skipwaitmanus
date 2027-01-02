---
id: D-PENDING
date: 2027-01-03
status: active
affects: ADMIN-revenue-settlement-review, FUNNEL-password-email-step, MONEY-check-purchased-plan-ids
---
**Register three reporting repairs: preserve proven employer settlement during later refund review, count completed password sign-ins in activation, and keep purchased-lot references out of plan-grant reconciliation.**

Decided under D-200; changeable. This is the D-085/D-515 money-and-funnel CEO review assigned to `GPT-6 · 361c`. It registers evidence-backed work under D-018, the retained server-count portion of D-054/D-204(3), D-065 and D-153. It introduces no new product, price, entitlement, auth or refund policy. Implementation follows the normal priority picker; the registration does not claim a build or live verification.

## Read receipt and existing work

Preflight read `docs/BRIEF.md`, `AGENTS.md`, `docs/DECISIONS.md` and the newer decision files, `docs/PRD.md`, `docs/BUILD_CONTINUITY.md`, `docs/KIT_V4_BUILD_PLAN.md` §3b/§6, `docs/DELEGATION.md`, `docs/SYSTEM_MAP.md`, the payments test runbook and relevant packets. Initial main was pulled clean; the isolated review branch was fast-forwarded from `09bff72660b2aba94f9f6585f3a2cc02c6ac0bf7` to `a6202ffacd` before final reproduction. The latter adds supply-demand email work and two registrations/rulings; none changes the functions below.

Previous outcome: `ADMIN-revenue-employer` is already done, PR #8185 / `77a9df265f`; its revenue slice exists. `MONEY-check-supply-reward` already excludes supply-grant references, while its purchased-lot counterpart is absent. Existing PR #8294 registers Accepted-status scope and banded daily-check snapshot work; neither is repeated. The assigned review is independent of the held `REL-light3` landing. No owned runtime row is taken over.

Duplicate check: enumerate every open PR with `gh pr list --state open --limit 1000`, then read each PR's complete changed-file list: **190 PRs, zero failed file-list reads/parses** at the original inventory. Refreshing the inventory still returned 190; inspect the five new/changed heads (#8367–#8369, #8358, #8096). Inspect all seven PR patches touching `server/db.ts` (#8357, #8221, #7895, #6458, #6410, #3588, #8367); none changes the revenue queries or plan-grant sum. No open PR changes `shared/activationFunnel.ts`. Full current row/decision/packet searches found no carrier for these three defects. Shared filenames require integration, not a fabricated dependency.

## 1. ADMIN-revenue-settlement-review — 8/10

An administrator cannot reconcile settled receipts if a later suspect refund removes them from the panel. `getRevenueSummary` (`server/db.ts:7799–7800`) selects only credited employer fulfillments. `applyEmployerUnlockRefund` (`:9286–9297`) retains a receipt's `creditedAt`, captured amount and earlier applied refund but sets `status: requires_review` for a later amount/currency mismatch.

Actual writer → actual summary, mocked in-memory database, at `a6202ffacd`: one synthetic INR 2900 receipt, one valid INR 1000 refund. After a separate USD 1 refund is parked, gross 2900/count1 and recorded refund 1000/count1 both become empty aggregates. A separate INR 1901 over-refund produces the same disappearance. **Two lifecycle tests fail six desired aggregate assertions; two never-settled controls pass.** The target is unchanged proven gross/refund facts with zero contribution from the parked request.

The bounded correction includes already credited rows and review rows proven previously settled by non-null `creditedAt`; never-settled review rows remain excluded. It qualifies only the original `ADMIN-revenue-employer` packet's blanket exclusion of review rows. Keep all writers, amounts, API shape and daily review findings intact. [Packet](../plans/ADMIN-revenue-settlement-review.md).

Strongest counterargument: quarantining disputed payments can be deliberate and production incidence is unmeasured. A later invalid event has not undone the earlier settlement or valid refund; erasing those facts is the defect.

## 2. FUNNEL-password-email-step — 7/10

`buildActivationFunnel` (`shared/activationFunnel.ts:361`) excludes `reason: check_email` only for seeker-email-code events. Password setup and inbox-proof routes record successful email steps with the same reason (`server/_core/passwordSignIn.ts:108–110`, `passwordSteps.ts:17–19`, `passwordResponses.ts:149–151`). They establish no signed-in session, but the builder adds them to people and account cohorts.

Synthetic builder probe at `09bff72660`, **3/3 identical runs**: one completed sign-in, one other account's password email step and one request from the completed account gives two signed-in accounts and **50%** request conversion. The actual completed-session cohort is one account and **100%** conversion. Each password action alone counts one sign-in; the analogous email-code control counts zero. Exclude these intermediate events before any people/account aggregation, retaining real successes and legacy account scope. No authentication behavior changes. [Packet](../plans/FUNNEL-password-email-step.md).

Strongest counterargument: the success outcome describes the completed check-email response step and need not mean a completed sign-in. Preserve that operational record and correct the funnel's interpretation.

## 3. MONEY-check-purchased-plan-ids — 7/10

`auditLedgerWallets` (`server/db.ts:5402`) sums plan-grant rows by `creditGrantId`, excluding only supply-reward sources. Banded purchased spends and purchased revocations use this field for an independently allocated purchase transaction id (`bandedSpend.ts:103–114`, `bandedGrants.ts:385–386`, `groupPlanGrantStore.ts:282–285`).

Real audit with one synthetic wallet, a historical +3 plan grant #20 and a separate purchased lot #20 spent once: remaining3 yields a false finding (expected2/actual3). Changing only remaining to2 hides the real missing unit (`mismatches: []`). **One test, two desired assertions fail**, independently repeated through repository Vitest at `a6202ffacd`. A separate temporary external-config attempt failed module mocking and was discarded; it supplies no product evidence. Target: zero false findings for the healthy grant and one correct one-unit-loss finding for the damaged grant, using the same fixture.

Exclude the known foreign `banded:purchased:` and `banded:refund:` sources from plan-grant sums, preserving signed plan effects, null/anomalous source evidence and negative-grant checks. Keep money writes and other bucket calculations intact. [Packet](../plans/MONEY-check-purchased-plan-ids.md).

Strongest counterargument: incidence needs matching ids and a historical grant on one wallet; production incidence and customer losses are unmeasured. Historical-grant reconciliation is explicitly supported, and independent id spaces must not cancel one another's evidence.

## Delivery and limits

Three `todo`, Tier 2 rows with no dependency are registered. D-509 computes their priority; no manual priority override or row reorder. Each packet owns a bounded reporting read and red-first tests, names its comparator/target, and requires before/after proof through the same instrument plus normal exact-head CI. These are deterministic accounting/cohort correctness comparisons, not claims about competitors or measured business performance.

All fixture values are synthetic. No production financial figures, private account data, provider call, real payment/refund, UI verification or BrowserStack session is claimed. The temporary probes are removed before committing this documentation-only registration. D-004, D-019(e), D-030, D-031, D-065, D-219 and D-434 reserved choices remain intact. No schema, migration, switch, environment key, dependency, price, login rule, identity, privacy, legal text or ranking changes.
