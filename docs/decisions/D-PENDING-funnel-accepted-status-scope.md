---
id: D-PENDING
date: 2027-01-02
status: active
affects: FUNNEL-accepted-status-scope
---
**Register `FUNNEL-accepted-status-scope`: the activation funnel's current-status fallback must not count an acceptance whose recorded approval evidence comes only from excluded actors. Retain eligible and actor-less approvals and the legacy fallback where no approval history is available.**

CEO review under D-085 and D-515, money and funnel focus, on main `2cd45e47db5bce0e17fdcc94a96e6d9a82025340` (2 January 2027). This is a repair of the existing FUNNEL-ref-scope contract (PR #8146, merge `95ea793a9`), D-054, D-807, D-1000000000 and D-40000000000. It adds a packet and one Tier 2 queue row; implementation needs a separate picker assignment.

`shared/activationFunnel.ts:417` skips an excluded actor's transition, but `:513` independently counts every request with status `approved`, `intro_made`, `interview` or `offer`. The current status therefore overrides the actor exclusion. The four actor-scope tests at `shared/activationFunnel.test.ts:1011-1064` use pending requests, so they do not exercise this fallback.

A temporary source probe outside the repository, fixed at `2027-01-02T00:00:00Z` with one eligible request created one day earlier, ran 26 synthetic cases. For each of four current accepted statuses, an approval by an admin, suspended user, suspended canonical person or operator-domain actor returned Accepted 1 and Seen 0: **16/16 excluded cases failed the expected Accepted 0**. The eight normal/actor-less approval controls returned Accepted 1 and Seen 1; two history-free controls retained pending 0 and approved 1. This is source-level evidence, not a production business count or device proof.

Coverage was checked against all 2,168 JSON files in `docs/plans/rows/` (including the metadata file), the decision files and packets, and all 189 open pull requests returned by paginated GitHub reads. Every PR's changed-file list was complete (zero truncated lists); none changes `shared/activationFunnel.ts` or its tests. FUNNEL-ref-scope is done and remains done; the new row covers its current-status bypass. QA-FIXTURE-count-exclusion (#8163) concerns fixed reviewer identities, and ADMIN-flow-health-net (#8164) concerns failed reads. Neither addresses this calculation.

Repair scope: collect the presence of in-window approve/review-to-approved evidence before actor exclusion; eligible or actor-less approval evidence still counts. A current accepted status supplies a legacy fallback only when that request has no such approval evidence. Mixed valid and excluded histories remain accepted once, independent of transition order. Missing history is not proof of an excluded actor. Keep existing request scope, Seen, Referred, labels, response schema and privacy unchanged. See [the packet](../plans/FUNNEL-accepted-status-scope.md) for the red-first matrix and release proof.

Rated **7/10**: a deterministic false positive affects the owner-facing conversion instrument. Target on the same synthetic instrument is **0/16 false Accepted counts**, with **10/10 controls retained**. Strongest counterargument: historical imports need the status fallback, and a current admin/suspension flag can differ from the actor's state at the event. The existing FUNNEL-ref-scope contract already uses current account eligibility; the repair preserves history-free counts and does not redefine that policy.

No owner-only money, pricing, login, identity, legal or privacy decision is requested. No runtime, database, switch, provider or production change is made by this registration.
