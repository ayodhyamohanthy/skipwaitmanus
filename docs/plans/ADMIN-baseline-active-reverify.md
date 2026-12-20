# ADMIN-baseline-active-reverify: the D-018 baseline's "External referrers active" counts stale and bounced work emails as active supply

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-active-reverify` / Tier 2 |
| Lane / branch | `admin-baseline-active-reverify` / `agent/queue/admin-baseline-active-reverify` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `a3e7c045a`, D-794 |

## Why

The admin flow-health D-018 baseline counts supply in two places on the same panel:

- **"Verified coverage by company"** builds its `verified` set with the D-494 freshness predicate:
  `isVerifiedReferrerProfile({ ...row, reverifyCurrent: isReferrerReverifyCurrent(row.workEmailVerifiedAt, nowMs, row.workEmailBouncedAt) })`
  (`server/flowBaseline.ts:79`), then `isExternalReferrerDomain(...)`.
- **"External referrers active, 7 days"** (detail: "N in the whole window. Operator domains excluded.",
  `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:48`) loops over the window's `claim`, `approve`,
  `pass` and `review` transitions (`server/flowBaseline.ts:171-183`) and calls
  `isVerifiedReferrerProfile(referrer)` with the raw profile row — no `reverifyCurrent`.

`isVerifiedReferrerProfile` treats a missing `reverifyCurrent` as current (`row.reverifyCurrent !== false`,
`shared/flowBaseline.ts:163`; the field's own comment at `:149-150`: "Caller-computed D-494 freshness predicate
(REVERIFY_ENFORCE on: verified in 30 days and not bounced)"). So the activity loop never applies the D-494 rule.

In production `REVERIFY_ENFORCE` is on: `wrangler.jsonc:101` sets `"REVERIFY_ENFORCE": "true"`, `src/worker.ts:29`
forwards it to the container, `.env.example:329` keeps the local default `false` and `server/configContract.test.ts:559-566`
pins both. With the switch on, `isReferrerReverifyCurrent` (`shared/reverify.ts:46-53`) fails a referrer whose work
email was verified more than 30 days ago or has bounced; routing refuses to hand them an ask
(`server/referrerAvailability.ts:79-84`), the coverage table excludes them (`server/flowBaseline.ts:79`) and the
flow-health coverage gaps exclude them (`server/db.ts:4577`). But the activity loop counts them, so the same referrer
can be excluded from "Verified coverage by company" (no company row) yet increase "External referrers active, 7 days"
and "in the whole window" — the panel contradicts itself.

`shared/flowBaseline.test.ts:1-17` pins the intent: "matching routing so coverage counts never include supply that
cannot act." The activity count is the other half of the same D-018 supply read.

### Fixture run (main `efbf0817f`, temporary vitest, then deleted)

Clock `nowMs` 2026-12-20 12:00 UTC, `REVERIFY_ENFORCE=true`, `operatorDomains: []`, three transitions one hour ago:
`claim` by referrer 11 (verified 40 days ago, acme.com), `approve` by referrer 12 (verified 2 days ago, bounced
yesterday, beta.com) and `claim` by referrer 13 (verified 2 days ago, gamma.com, no bounce).

```
FIXTURE coverage domains: ["gamma.com"]
FIXTURE externalReferrers: {"activeLast7Days":3,"activeInWindow":3,"excludedOperatorDomains":[]}
```

The coverage table keeps only the fresh referrer, while the activity count reports **3 active** referrers (and **3 in
the window**) where the two fresh-only answer is **1** and **1**. The stale (40-day) and bounced referrers are counted
as active external supply.

### Why no test catches it

`server/flowBaseline.test.ts` uses the fixed clock `NOW = 2026-10-16T12:00Z`; its `referrer(...)` helper sets
`workEmailVerifiedAt = NOW - 30 * DAY`, which `effectiveVerifiedMs` grandfathers to `REVERIFY_EPOCH_MS`
(2026-10-16T00:00Z), so every fixture referrer is fresh, and the suite does not set `REVERIFY_ENFORCE` anyway
(`tests :25-28, :314-327`). `shared/flowBaseline.test.ts` only checks that `isVerifiedReferrerProfile` honours an
explicit `reverifyCurrent: false`; it does not exercise the activity loop.

### Duplicate check

The prior D-018 money/funnel rows are done: `ADMIN-baseline-sandbox-exclusion` (D-593, operator/sandbox domains),
`ADMIN-flow-health-coverage` (D-610, flow-health coverage gaps), `ADMIN-demand-operator-excluded` (D-704),
`ADMIN-supply-bar-count` (D-729), `ADMIN-waiting-coverage-flag` (D-733), `ADMIN-baseline-hired-outcome` (D-736),
`ADMIN-north-star-pct` (D-601), `ADMIN-activation-signin-plane` (D-644), `ADMIN-funnel-sandbox-exclusion` (D-712).
Board and open pull requests checked 20 Dec 2026: no open row or pull request applies the reverify freshness rule to
the baseline's active external referrer count.

## What to build (`owns`)

- **`server/flowBaseline.ts`**: compute the D-494 freshness predicate once per referrer profile with the same call
  the coverage filter uses —
  `isReferrerReverifyCurrent(row.workEmailVerifiedAt, nowMs, row.workEmailBouncedAt)` — and apply it in both places:
  the coverage filter (`:79`) and the active external referrer loop (`:171-183`, e.g. a map of `userId` to the
  reverified profile/boolean used in the `isVerifiedReferrerProfile` check). A stale (verified more than 30 days ago,
  grandfathered to `REVERIFY_EPOCH_MS`) or bounced referrer is never counted in `externalReferrers.activeLast7Days` or
  `activeInWindow`. Keep every other rule as it is: `ACTIVITY_ACTIONS` (`claim`, `approve`, `pass`, `review`), the
  operator-domain exclusion, the 7-day/28-day windows, the coverage table, demand and every other baseline number.
  `loadReferrerProfiles` already selects `workEmailBouncedAt` (`server/flowBaselineSource.ts:51`), so no source change
  is needed.
- **`server/flowBaseline.test.ts`** (red first): with `vi.stubEnv("REVERIFY_ENFORCE", "true")` and a clock after the
  grandfather epoch, a referrer whose work email was verified 40 days ago and a referrer with `workEmailBouncedAt` set
  are excluded from `externalReferrers.activeLast7Days` and `activeInWindow` (and stay out of the coverage table),
  while a fresh referrer's transition still counts; with the switch off (`REVERIFY_ENFORCE` unset/false) every
  verified external referrer still counts as today. Keep every existing fixture (including the fixed 2026-10-16 clock
  and the operator/sandbox exclusions) unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other file is in scope.

## 10/10 precheck (D-437)

- **Any admin:** the supply panel's active-referrer count and verified coverage table agree under the production
  `REVERIFY_ENFORCE=true` setting; loading, empty and error states unchanged.
- **Truth:** one freshness rule — the same `isReferrerReverifyCurrent` call routing and the coverage table already use —
  so a referrer the table excludes is never shown as active supply. No invented referrers or counts.
- **Failure stays honest:** an explicit `reverifyCurrent: false` and the legacy `REVERIFY_ENFORCE` off path behave
  exactly as today; existing fixtures and the fixed-clock tests stay green.
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **Reversible / no new cost:** one boolean computed per referrer profile the builder already loads; no provider
  call, schema, migration, switch, dependency or environment key.

## Acceptance

- Red-first tests fail before the change (stale and bounced referrers counted active) and pass after, with
  `REVERIFY_ENFORCE=true`; with the switch off the previous behaviour is unchanged; the existing `flowBaseline`,
  flow-health and admin-ops suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; a live
  `/admin/flow-health` readback after deploy confirms the baseline's active external referrer count excludes stale
  and bounced referrers.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no dependency, no provider
call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `efbf0817f` (temporary vitest file, then deleted): clock 2026-12-20 12:00 UTC,
  `REVERIFY_ENFORCE=true`, referrers verified 40 days ago (acme.com) and bounced yesterday (beta.com) beside a fresh
  referrer (gamma.com) → coverage `["gamma.com"]`, `externalReferrers` `activeLast7Days: 3`, `activeInWindow: 3`.
- Code on main `efbf0817f`: `server/flowBaseline.ts:79,171-183,230`; `server/flowBaselineSource.ts:51`;
  `shared/flowBaseline.ts:149-163,167-170`; `shared/reverify.ts:29-31,46-53`;
  `server/referrerAvailability.ts:79-84`; `server/db.ts:4577`;
  `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:48,53,58`;
  `wrangler.jsonc:101`; `.env.example:329`; `src/worker.ts:29`; `server/configContract.test.ts:559-566`;
  `server/flowBaseline.test.ts:25-28,314-327`; `shared/flowBaseline.test.ts:1-17`.
- Decisions: D-018, D-494, D-724, D-593, D-610, D-704, D-729, D-733, D-736, D-153, D-437, D-528, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-794 under D-200; docs-only carrier.
- ADMIN-baseline-active-reverify: takeover — new-provider-19/deepseekv4.1-flash-1214 · 2680 — 2026-12-20 — branch agent/queue/admin-baseline-active-reverify — the red CI on 7a6c289cb was `server/jobExplorerStore.test.ts` ("never strips at from a company name or a query with no role word"), a main-branch failure fixed on main; merged origin/main (7964e0a7d) and the focused flowBaseline + jobExplorerStore suites pass 207/207; full gate and exact-head CI follow.
- ADMIN-baseline-active-reverify: done — 692373ced — new-provider-18/deepseekv4.1-flash-1214 · 6604 — 2026-12-20 — branch agent/queue/admin-baseline-active-reverify. `server/flowBaseline.ts` now computes the D-494 freshness predicate once per referrer profile (`isReferrerReverifyCurrent(workEmailVerifiedAt, nowMs, workEmailBouncedAt)`) and applies it in both the coverage filter and the active external referrer loop, so a stale (verified over 30 days ago) or bounced referrer is never counted in `externalReferrers.activeLast7Days` or `activeInWindow` while `REVERIFY_ENFORCE=true`; with the switch off every verified external referrer still counts as before. Red-first tests in `server/flowBaseline.test.ts` failed 1 (3 active instead of 1) before the change and pass 35/35 after; related suites (`flowBaselineNoTransition`, `flowBaselineSource`, `flowHealth`, `flowHealthFunnel`, `shared/flowBaseline`) 66/66 and admin flow-health client suites 36/36; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green. Live `/admin/flow-health` readback after deploy is unverified (admin sign-in not available in this session).
