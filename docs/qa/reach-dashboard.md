# REACH-dashboard release proof receipt

## December 18, 2026: release proof with collection on

`Claude Code · db76` took over the quiet claim on `agent/queue/reach-dashboard-acceptance`.
Every dependency has landed (REACH-backend; REACH-ui in PR #2304 as `b74e6497a`;
REACH-invite-ui). The release branch sets `REACH_TELEMETRY_ENABLED = true` in
`shared/reach.ts`; the rollback is `false`. It lands only after the owner approves one
Privacy sentence (packet §6, owner question), because the published Privacy Policy does
not yet describe counting company picks or the daily signed-in searcher code.

**Real server, real bundle, real MySQL.** `e2e/reach.e2e.ts` now ends with a browser
journey against the e2e server built from this branch (collection on) and the local
MySQL 8 e2e database, with dev and seeded sessions only; no provider, payment, email or
production data. Local run, December 18, 2026: `8 passed` (the six HTTP/MySQL cases,
the browser journey and the invitation-arrival savepoint case below), and the browser
journey passed 3 of 3 with `--repeat-each 3`.
What it proves, with database counts read before and after each step:

| Step | Result |
|---|---|
| Signed out, no cookie choice yet, mouse pick of Wipro from the Explore suggestions | one POST, `202`, `private, no-store`; body keys exactly `actionAt, actionId, company, distinctAllowed, version`, `distinctAllowed:false`; +1 resolution, +1 no-referrer, +1 receipt, no searcher row |
| "Accept all", typing only, then opening `/explore/wipro` directly | zero POSTs |
| "Essential only", real pick | navigates, zero POSTs, counts unchanged |
| Signed in, "Accept all": keyboard pick (ArrowDown, Enter), then a mouse pick | two POSTs with different action ids, `distinctAllowed:true`; +2 resolutions, +1 daily searcher (same person, same day) |
| `/api/admin/reach` signed out / as the seeker | `401` / `403` with `private, no-store` |
| Seeded administrator's own pick | `202`, counts unchanged (administrators are excluded) |
| Administrator report | `outreachState:"ok"`, `directory:wipro` in the outreach list, `invitationArrivals` present, no email, person or searcher code in the JSON |
| `/admin/flow-health` at 1280 and 390 | Search reach section, formula, Weekly invitation arrivals; desktop lists the outreach gap inline, the phone opens it in the "Search reach details" sheet and closes on Escape; no horizontal overflow, no page error, no 5xx |

Captures (inspected, synthetic local data): `design/goal-ui/captures/reach/release-1280-page.png`,
`release-390-page.png`, `release-390-details.png`. Invitation arrivals show "Unavailable"
with both channels "not covered", the honest state before any coverage marker exists.
`reachable` evidence is proven at the HTTP/MySQL level in the same file; the e2e database
has no directory company with a verified employee, so the browser journey records `none`.

**Invitation arrivals inside a real MySQL savepoint.** With collection on, joining
through an invitation records its arrival in a nested transaction (savepoint) inside the
invitation's own transaction. The last case in `e2e/reach.e2e.ts` runs the shipped switch,
the real canonical-person resolver and the real 0164 table: a joiner the database cannot
find is `skipped` and reported once while the outer transaction's own write survives; a
real joiner is `recorded`; a second arrival for the same person is `replayed` with one
row kept; the whole case then rolls back, leaving the shared e2e database unchanged.
Production applied `0164_reach_invite_arrivals.sql` in deploy-api run 50044767755
(December 17).

**Tests that pinned "off" now pin the release.** `server/reachRoutes.test.ts` asserts the
shipped default admits and reports, and keeps the off path as the rollback test;
`server/jobsCoverage.test.ts`, `server/jobsCoverageStore.test.ts`,
`server/reachInviteStore.test.ts` and `server/reachRetention.test.ts` do the same through
their switch seams. Two unrelated files keep collection off through a mock because their
fakes do not model it: `server/db.referrerAcceptReward.test.ts` (D-055 rewards) and
`server/supplyReward.test.ts` (supply rewards), whose in-memory transactions have no
savepoint, and
`client/src/pages/goal/admin-ops/unmatchedCompanyDomains.test.tsx` (the panel beside it).

**Still to do after landing:** canonical web/API identity and `/api/admin/reach` answering
`401` instead of `404` signed out; the owner's own signed-in look at the panel (D-430,
repo-safe text receipt only); the 24-hour Sentry watch, which follows the flip and holds
nothing (D-497 (3)).

## December 7, 2026 receipt (history)

Release acceptance was incomplete then and `REACH_TELEMETRY_ENABLED=false`.

## Read receipt and user outcome

- Source base: `988985cf2efea84ee11795eb4b9fd0242fbaedae`.
- Primary: `GPT-6.1 Sol · 0771`; claim `d22a692f3`, branch `agent/queue/reach-dashboard`.
- Read: [AGENTS.md](../../AGENTS.md), [collaboration rules](../../COLLABORATION.md),
  [BRIEF](../BRIEF.md), [PRD](../PRD.md), [execution packet](../plans/REACH-dashboard.md),
  [decisions D-430 through D-478](../DECISIONS.md) and the relevant source/history.
  No newer decision changes this evidence-only scope; no decision or activation is recorded here.
- **Human:** the founder choosing where to recruit verified employees wants real demand,
  fears mistaking failed supply reads for no referrers, and expects inspectable counts
  without exposing seekers. Uncertainty reduction ([PSYCHOLOGY](../PSYCHOLOGY.md),
  Hirsh, Mar & Peterson, 2012) means explicit denominators, collection dates and unknowns.
  Seekers and referrers should welcome the same transparent, private mechanism.
- **10/10 precheck:** within 30 seconds the administrator can identify a genuine supply
  gap and understand its uncertainty. Every existing search entry path works for
  keyboard, screen-reader and touch users; counting never delays navigation or Send.
  At 320/390/1280, from any country, slow/offline, loading, empty, partial-week and error
  states remain truthful and recoverable. Preserve the existing English surface,
  UTC-labelled periods, consent and account isolation. Trust requires no search text,
  private identity or invented zeroes. These are acceptance criteria, still unproved.
- **Gauge:** unscored; missing UI and journey proof cannot support an 8/8 claim.

## Existing evidence

These prior source/run receipts come from the packet and the primary's handoff.
They are not fresh test runs by this documentation step.

| Slice | Receipt | Evidence boundary |
|---|---|---|
| Contracts | [PR #1863](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1863), merge `5004e6b3a` | Contract foundation; no feature release. |
| Migration | [PR #1882](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1882), merge `e3818548e61c99c898bf8dce2d5c90fb3caf8434`; [CI 46680529517](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46680529517); [production migration 46681873995](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46681873995) | Packet records CI passing and guarded application of 0132. No separate privileged production checksum-ledger read is claimed. |
| Backend | [PR #2028](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2028), merge `f926207a17851b8c18a61a93344440de217771f6`; [CI 47101844832](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47101844832) | Admission, report and retention foundation; composed release acceptance remains pending. |
| UI audit | [PR #2137](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2137), merge `2b688ad88085e60e339b6dbf7ec03afd2fdce393` | Actual merge adds only `reachTelemetry.ts`, its test and packet/assignment status changes. |

Migration file: `drizzle/deploy/0132_reach_telemetry.sql`; recorded source/PR/main SHA-256:

```text
d573048f9cd9f663ceecba910861f96c774dc39bb325073a5172815e7421accc
```

At the audited source base, the recorder has no production caller outside its own
helper, and `GoalReachPanel.tsx` is absent. Explicit selection wiring and the admin
panel still require implementation and proof; the merged PR title establishes neither.

## Canonical baseline supplied by the primary

Read-only production readback on December 7, 2026:

| Request | Observed response |
|---|---|
| `GET https://skipwait.me/api/health` | HTTP 200; `ok:true`, `commitSha:1de16ae7ea0a13b4161af8f8ec745b6ba21df70d`, `schemaReconciled:true`, `schemaReconcileState:ready`. |
| `GET https://skipwait.me/` | Homepage `git-commit` is `1de16ae7ea0a13b4161af8f8ec745b6ba21df70d`. |
| `GET https://skipwait.me/api/admin/reach` | HTTP 404; `{"error":"Not found"}`; `Cache-Control: private, no-store`. |

This is a baseline only. It does not prove administrator access, collection,
rendered UI, feature completion or a later release identity. Collection remains off.

## Pending release checklist

- [x] Complete explicit-action recorder callers and the independent Search reach panel
  in `/admin/flow-health`; preserve existing search/composer behavior and the off gate.
- [x] Add and run `e2e/reach.e2e.ts` against the actual Express routes and isolated
  MySQL: composed admission/report, replay/concurrency, aliases, UTC midnight/week,
  unknown supply, denial/no-store, retention while off and transactional recovery.
  All 22 migration/store/HTTP cases pass. Identity, supply and capture are injected
  fixtures; full application authentication/browser acceptance remains pending.
- [x] Prove consent, non-event exclusion, immutable retries and uninterrupted navigation
  on every company/job selection path. Inspect requests, persistence and sanitized
  errors for privacy canaries; no query, identity, witness or action-ID logs.
- [ ] Browser/keyboard/screen-reader proof at 320/390/1280: loading, zero denominator,
  partial week, unknown bounds, expired distinct data, unavailable outreach,
  malformed response, slow/offline, retry and account change/sign-out cache removal.
  Inspect actual captures using synthetic owned data.
- [ ] Attach exact integrated source, focused/type/build output and required CI before
  any release switch change; score the Gauge only from completed journey evidence.
- [ ] Record canonical web/API identities, readiness and active revision after the
  release, plus unchanged search and signed-out/non-admin denial.
- [ ] Obtain the owner's private authorized-administrator panel captures at desktop
  and phone widths. Record only a repo-safe receipt/date/release identities;
  never publish real admin data or enable a production demo administrator.
- [ ] After activation, observe 24 hours of scoped admission/report/retention Sentry
  and scheduled-job health. Record the actual window, release identities, collection
  start, sample/unknown counts and outcome; a zero sample cannot establish improvement.
- [ ] Update the packet and completion documents only from the accepted evidence.
  D-430's first-experience outreach gate remains separate.

## Tests and recovery

Fresh execution by `Cline GPT-6 · 629e`, December 7, 2026: official takeover
`3c6ddbdbb` preserves every published predecessor commit; `47468a843` integrates
main `00c8584a8`. The actual published #2278 head contained documentation but no
`e2e/reach.e2e.ts`, despite its description claiming that suite. This continuation
adds the missing test and replaces that claim with observed output. Current
instructions, D-430–D-478, #2278 and the actual #2137 merge were inspected. No
package/lockfile change or dependency installation occurred; dependencies use the
existing shared symlink. No old worktree or unpublished sidecar was modified.

The actual routes, signer, evidence reducer, report, transactional Drizzle store,
retention and immutable migration 0132 run together against task-owned local
MySQL 8.0.46. Identity resolution, directory supply and failure capture are explicit
fixtures; this is not production authentication, complete middleware or UI proof.
Each scenario creates/drops only its random local database and verifies a preserved
unrelated fixture. No provider, production database, payment or notification runs.

```text
NODE_ENV=test BILLING_ENV=test TZ=UTC E2E_DATABASE_URL=<task-owned localhost database>
pnpm exec playwright test -c <temporary database-only config>
  e2e/reach-migration.e2e.ts, e2e/reach-store.e2e.ts, e2e/reach.e2e.ts
22 passed (10.0m); no retries, skipped or unexpected cases
```

The six new cases cover concurrent identical-action delivery, distinct real repeats
with canonical aliases and anonymous traffic, discovered-domain promotion/current
presence without historical reclassification, UTC midnight/Monday, unknown evidence
and unavailable outreach with scrubbed failures, denial/off before data access,
switch-independent retention with expired replay, and transaction rollback followed
by once-only same-action recovery. Standard CI automatically collects the new file.
Test SHA-256: `b5248a034c02619a980e2195ef98d4def171bf4b739fe749cb58015e2ebee4d0`.

The first unit run passed all 192 server/shared REACH tests; the client helper
worker failed to start before Vitest's startup timeout on the busy host. An isolated
fork-pool rerun hit the same startup timeout without collecting a test, so the next
focused check uses a thread pool with the repository's pinned en-US locale and
passes all 10 client helper tests (82.24s, exit 0), for 202 focused REACH tests passed
across the two completed runs. The E2E-inclusive strict TypeScript check passes
(exit 0); the full project check is still running at this checkpoint. The temporary
E2E typecheck initially failed to resolve Vite types outside the repository; its
config was corrected without any source/dependency change. Required CI remains
pending on the final candidate.

Registry validation passes through D-478; only REACH-ui/REACH-dashboard rows change,
with all 772 IDs/order and unrelated rows preserved. Direct scope validation passes;
the normal scope CLI hit `ENOBUFS` reading the large registry and is not accepted as
passing evidence. `git diff --check` passes. No runtime/bundle change or production
build is claimed for this test/docs checkpoint. Browser captures, invitation counts,
canonical administrator acceptance, activation and scoped 24-hour observation remain
unverified; both retained rows stay `todo` and `REACH_TELEMETRY_ENABLED=false`.

Follow [packet §8](../plans/REACH-dashboard.md#8-acceptance-recovery-and-completion):
rollback sets `REACH_TELEMETRY_ENABLED=false`, stopping collection, witnesses and UI
together. Keep additive tables, historical counts and retention running. Never drop
tables, reset/reclassify counts, backfill private traffic or bypass authentication.
An impossible aggregate or privacy canary stops collection and requires repair through
the normal gates. Measurement failure must leave search usable.
