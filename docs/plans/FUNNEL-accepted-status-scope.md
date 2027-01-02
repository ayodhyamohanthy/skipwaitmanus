# FUNNEL-accepted-status-scope

Registration only, 2 January 2027. Tier 2, ROADMAP. The matching decision is registered alongside this packet; its id is assigned at landing. Branch `agent/queue/funnel-accepted-status-scope`; no unfinished dependency. FUNNEL-ref-scope (#8146, `95ea793a9`) is already done.

The owner reads Accepted in the D-054 activation funnel to judge how many real requests progress. An approval by an excluded actor must not reappear through the request's current status.

## Evidence and target

Base: `2cd45e47db5bce0e17fdcc94a96e6d9a82025340`. `shared/activationFunnel.ts:417` skips excluded transition actors, then `:513` counts `ACCEPTED_STATUSES.has(row.status) || acceptedIds.has(row.id)`. `server/db.ts:5207-5210` already supplies the actor's account scope. Existing actor-scope tests at `shared/activationFunnel.test.ts:1011-1064` leave request statuses pending.

The temporary source probe used a fixed clock (`2027-01-02T00:00:00Z`), one eligible synthetic request created a day earlier and an in-window approve-to-approved event. Four actor exclusions (admin role, suspended user, suspended canonical person, operator email domain) multiplied by four current statuses (`approved`, `intro_made`, `interview`, `offer`) returned Accepted 1 and Seen 0 in 16/16 cases. The eight market/actor-less controls returned Accepted 1 and Seen 1; history-free pending and approved controls returned Accepted 0 and 1. All 26 cases repeated identically across three consecutive runs.

**Target:** use the same inputs before and after; excluded-only approval evidence yields Accepted 0 in all 16 cases, while all ten controls retain their results. Add review-to-approved, mixed-history, duplicate, out-of-window and out-of-cohort cases as regression coverage. These deterministic calculations do not need a peer-site benchmark: the target is the existing market-only count contract. No production business figure is asserted.

Complete duplicate-coverage set on 2 January: 2,168 row JSON files, decision files and packets; 189 paginated open PRs with complete changed-file lists, zero PRs changing the builder or its tests. FUNNEL-ref-scope is the implemented actor filter; QA-FIXTURE-count-exclusion (#8163) is reviewer-roster exclusion; ADMIN-flow-health-net (#8164) is network-error copy. This fallback repair is distinct.

## Build

Own `shared/activationFunnel.ts`, `shared/activationFunnel.test.ts`, this packet and the row file. No database-query change is needed.

1. Write failing tests first for both approve and review resulting in approved, every accepted current status and each excluded actor. The test must use the request's real resulting status, not leave it pending.
2. Record that approval evidence exists for an in-window cohort request before dropping excluded actors. Retain eligible and actor-less approval ids. Count Accepted from eligible approval evidence; use current accepted status only when that request has no approval evidence. This prevents the excluded-only history from reviving through the fallback.
3. Preserve history-free accepted statuses, actor-less events and valid approvals even if current status later changes. Pin all four history-free accepted statuses, not only the probe's approved control. A valid approval beside an excluded approval counts once in either input order. A view, claim or progress event by itself must not suppress history-free acceptance. Out-of-window/non-cohort events do not affect the evidence set.
4. Keep Seen, Referred, request/sign-in/draft cohorts, response schema, labels, conversion calculations and all privacy boundaries unchanged.

## Verification and release

- Record the exact red test result, then the before/after 16-case matrix and ten controls on the same instrument. Run `shared/activationFunnel.test.ts`, `server/flowHealth.test.ts` and `server/flowHealthFunnel.test.ts`, typecheck, build and the required repository gates/CI on the landing head.
- Verify the API deployment contains the implementation commit using canonical readiness and source ancestry under `docs/DEPLOY.md`. A docs merge or historical admin screenshot is not release inclusion.
- This changes only a server aggregate. No mobile/browser journey is proved by unit tests. If a user-facing screen is changed or its journey claimed, use BrowserStack by default and record its session id under AGENTS.md; an old resized viewport run supplies no device proof.
- Do not query or publish individual production histories to prove the count, and do not mutate production requests. Fixtures and aggregate source tests establish arithmetic correctness. Record any live-read limitation plainly.

## Precheck and limits

Truth: excluded-only approvals contribute zero; valid and history-free counts survive. Privacy: counts only; no new account fields or exposed identifiers. Empty/error/offline: no new I/O or client flow. No money, price, schema, migration, environment key, dependency, switch, login, identity or legal change. No owner decision is needed for this existing-contract repair.

Strongest counterargument: removing status fallback would lose imported/historical acceptance. This packet expressly retains that fallback where approval evidence is unavailable. The historical meaning of current account eligibility remains the parent row's rule.

## Status

- Registered by `GPT-6 · 0fb8`, CEO review (D-085/D-515), 2 January 2027; implementation unassigned. The 26-case source probe ran outside the repository; no runtime code was changed.
