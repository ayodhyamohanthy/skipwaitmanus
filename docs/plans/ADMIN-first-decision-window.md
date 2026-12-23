# ADMIN-first-decision-window: When did a referrer first decide?

**Status: `todo` · registration only, 23 Dec 2026.** [D-1159](../decisions/D-1159.md) · D-085/D-515 CEO supply review · ROADMAP · Tier 2 · L4 · no dependencies · `agent/queue/admin-first-decision-window`. Do not start runtime work until the picker assigns this row.

**Human:** A seeker waiting for a first reply faces uncertainty ([Hirsh, Mar & Peterson, 2012](../PSYCHOLOGY.md)). An employee can pass and leave the request open for a colleague. The admin reviewing supply needs to distinguish a long silence from a later acceptance, without identifying or pressuring either employee.

## Reproduce the error

A pass returns a request to `pending` (`server/db.ts:3689`). The source reads events from the cutoff onward (`server/flowBaselineSource.ts:47–48`). The builder then takes the earliest decision **among those events** (`server/flowBaseline.ts:141–159`). An earlier pass can disappear.

On `c81901947`, 23 Dec 2026, Node 22.21.1 with `tsx`: 3 identical runs, **4/7 mismatches per run** against an independent full-history minimum. Existing focused tests passed 59/59. Synthetic inputs only; production prevalence is unknown.

Call `buildFlowBaseline` with `nowMs` at noon UTC on Dec 23, 2026 and the default 28 days (cutoff Nov 25, noon UTC). Use eligible outside requests A and B created at noon UTC on Nov 18 and Dec 21 respectively. One employee passes on A on Nov 18 at 14:00 UTC unless noted. Another approves each included request Dec 22 at noon UTC. Return all pass IDs but only events at or after the supplied cutoff from `loadTransitionsSince`. Compare `decisionLatency` with the first decision per request over the unfiltered events, then filter those firsts by time.

| Requests and variation | Current: n / median h / p90 h | Expected: n / median h / p90 h |
|---|---:|---:|
| A + B | 2 / 420 / 816 | 1 / 24 / 24 |
| A only | 1 / 816 / 816 | 0 / null / null |
| A only, no pass | 1 / 816 / 816 | 1 / 816 / 816 |
| B only | 1 / 24 / 24 | 1 / 24 / 24 |
| A only, pass at cutoff | 1 / 168 / 168 | 1 / 168 / 168 |
| A only, pass 1 ms before cutoff | 1 / 816 / 816 | 0 / null / null |
| A + B, listed alias and no available referrers | 2 / 420 / 816 | 1 / 24 / 24 |

For the last case put A on the primary domain and B on its listed alias. Both employees verified three days ago. The passer on the alias is paused; the approver on the primary has both slots filled. Keep one company, 2 verified, 0 available, 2 paused or full and 1 active in both the 7- and 28-day counts.

## Contract for the future build

1. **D-018/D-064:** For each eligible request, take `MIN(createdAt)` across all recorded transitions in `REFERRAL_DECISION_ACTIONS` (`approve`, `review`, `pass`, `decline`, D-719/D-757), regardless of employee. A claim, expiry or progress update is not a decision. Include the minimum only in `[windowStartMs, nowMs]`, using the builder's existing rolling cutoff, not the Monday buckets. Subtract request creation, not first visibility. Keep genuinely late first decisions and valid zero waits. Reject invalid clocks, future decisions and decisions before creation. Keep `decisionLatencyHours` and `sampleSize: 0` with both hours `null` for no samples.
2. In `server/flowBaseline.ts`, take candidate IDs from the existing in-window decisions intersected with `createdById`. Keep D-800's `isRealAsk` rules: exclude sandbox, operator domains and their listed aliases, admins, suspended accounts and suspended canonical people. Current availability does not decide eligibility.
3. In `server/flowBaselineSource.ts`, add a required `FlowBaselineSource` read for those IDs only. Deduplicate and batch with a fixed bound; skip empty input. Query distinct IDs with a qualifying decision strictly before the cutoff, or group the full-history minimum by candidate ID. Use the shared actions in SQL too. No per-request queries or loading all events. Keep the original windowed stream for activity, expiries, outcomes and referral marks. Leave all other metrics unchanged.
4. **10/10 precheck (D-437):** Each request contributes at most once. The admin can distinguish no sample from an immediate reply or a failed read, on desktop or phone, with keyboard or screen reader, in every supported locale. Preserve loading, offline, error and retry behavior. A failed production history query must propagate to the existing error path, never substitute a partial sample, zero or the old calculation. Keep the admin response aggregate-only. No raw user data or request IDs in output, logs or evidence.

## Acceptance and rollback

- Red first in `server/flowBaseline.test.ts` and `server/flowBaselineSource.test.ts`. Update both typed fixtures, including `server/flowHealth.test.ts`. Pin the seven cases (target 0/7 mismatches), both inclusive edges and ±1 ms in unit tests. Exercise the real source on isolated MySQL at both edges and ±1 second (`drizzle/schema.ts:1460` stores whole seconds). Cover duplicate and shuffled events, ties, all four decision actions, an earlier claim that does not disqualify a first reply, invalid clocks, exclusions, empty and multi-batch reads, query failure and unchanged neighboring metrics.
- Run `pnpm vitest run server/flowBaseline.test.ts server/flowBaselineSource.test.ts server/flowBaselineNoTransition.test.ts server/flowHealth.test.ts shared/flowBaseline.test.ts server/configContract.test.ts`, `pnpm check`, `pnpm build` and required CI on the integrated head.
- After the exact API release, privately verify signed-in `GET /api/admin/flow-health` (`private, no-store`, 403 for non-admins) and `/admin/flow-health`. Compare sample size, median and p90 against an independent aggregate at the same cutoff. Keep before/after numbers and evidence private. Record the BrowserStack admin session ID or explain why device proof is unverified. Do not infer a live improvement from fixtures.
- **Rollback:** Revert the builder and source change together with their fixtures. Flag latency as unreliable until corrected. No client, API shape, schema, migration, flag, dependency, identity, money or legal change.
