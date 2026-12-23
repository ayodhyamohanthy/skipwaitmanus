# ADMIN-supply-people: count distinct referrers in the admin baseline

[D-1152](../decisions/D-1152.md) · ROADMAP · Tier 2 · L1 · `agent/queue/admin-supply-people`

**Human:** A seeker is waiting for an employee to review a request. An admin deciding where to recruit needs to know how many people can help. Counting one person three times can hide that need (uncertainty, [Hirsh et al.](../PSYCHOLOGY.md)).

**10/10 target:** On `/admin/flow-health`, coverage and waiting demand agree for each company. Each active person counts once per window. Empty results show zero, failed reads surface an error and all identities stay private.

## Evidence and limits

23 Dec 2026, main `ab7f81e24`: 48/48 existing baseline tests passed. The CEO review found no duplicate among 1,489 queue rows and 96 open PRs. `server/flowBaseline.ts:91-103,193-205` counts profiles for coverage and user IDs for activity.

Inline `buildFlowBaseline` test at 12:00 UTC on 23 Dec, `REVERIFY_ENFORCE=true`. Listed company 5 had primary `ember.example` and alias `ember-alias.example`. Accounts 11–13 used primary, alias, primary respectively. All were verified 20 Dec, unsuspended, unbounced and open, each with one allocated slot and capacity three. One eligible pending request was unassigned on the alias. Each account had an `approve` event on 21 Dec for a separate approved request.

The synthetic rows supplied `canonicalPersonId`, absent from the current SQL projection. Each fixture gave the same result in 3/3 runs. The last column counts companies with at least 1, 2 and 3 available people.

| Fixture | Verified / available / paused or full | Active 7 / 28 days | 1+ / 2+ / 3+ |
| --- | --- | --- | --- |
| 77/77/77 | 3/3/0 | 3/3 | 1/1/1 |
| 77/78/79 (control) | 3/3/0 | 3/3 | 1/1/1 |
| 77/77/77, 12 paused and 13 at capacity one | 3/1/2 | 3/3 | 1/0/0 |
| Target for both 77/77/77 cases | 1/1/0 | 1/1 | 1/0/0 |

**7/10.** The strongest objection is that normal sign-in refuses ambiguous sibling accounts. Live impact is unknown. The database allows several users per person (`drizzle/schema.ts:27,40`); `e2e/referral-circles.e2e.ts:469-470,497-502` already tests counting one person across two verified company domains. This is a small read-only correction under D-018, D-064 and D-067.

## Build and prove

1. Start with failing tests. In `server/flowBaselineSource.test.ts`, check the actual selected column and null handling. In `server/flowBaseline.test.ts`, reproduce the table, check both company rows and keep the three-person control unchanged. Use the existing fixture source and fixed clock.
2. In `server/flowBaselineSource.ts`, select the already joined `users.canonicalPersonId` into the internal `BaselineReferrerRow` only. Keep older fixtures that omit the field compatible. Require the column on live reads. Use separate keys such as `person:77` and `user:77`; only a legacy SQL null uses the user key in production. Propagate storage errors. Never substitute account counts or zeros on a failed read.
3. In `server/flowBaseline.ts`, apply existing verification, freshness, bounce, suspension, sandbox and operator exclusions per account first. Group eligible people by the existing exact listed domain family (D-828); hidden and unlisted domains stay separate. Count a person as available if any eligible account there passes unchanged `isOpenReferrer` with its own domain, slots and capacity. Paused or full = verified people minus available people.
4. Share these counts with waiting demand (D-1092). Preserve request volumes, oldest age, sort rules and summaries. Compute all three thresholds over every company before limiting display to 12 (D-805).
5. Check each actor by user ID first. Keep `ACTIVITY_ACTIONS`, exclusions and time boundaries. Count distinct people across companies separately for the last seven days and the full configured window. A pause or full capacity alone does not erase activity.
6. Test reversed account order, all paused/full, ineligible siblings, two companies, repeated actions, window edges, legacy nulls colliding numerically with person IDs, empty results and failed reads. Retain freshness, operator, pause and top-12 tests. Assert no user or person IDs enter responses or logs.

Run `pnpm vitest run server/flowBaselineSource.test.ts server/flowBaseline.test.ts`, then `pnpm check` and `pnpm build`. Record the red and green results and repeat the fixtures. Require exact-head CI and verify the deployed admin-only read without publishing business data.

Keep API contracts, UI, permissions, identity, sign-in, account routing, slots and money unchanged. No writes, migration, new dependency or configuration. Roll back by reverting the reporting change.
