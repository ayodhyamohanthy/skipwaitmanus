# ADMIN-supply-domain-family: the D-064 corridor list and flow-health coverage gaps split a multi-domain company by email domain — count waiting demand, verified coverage and gaps across a listed company's whole domain family

| Field | Value |
|---|---|
| Task / tier | `ADMIN-supply-domain-family` / Tier 2 |
| Lane / branch | `admin-supply-domain-family` / `agent/queue/admin-supply-domain-family` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `d665dfc2f`, D-828 |

## Why

The admin flow-health baseline is the founder's D-064 corridor list: `Waiting demand by company`,
`Verified coverage by company`, `Company coverage gaps` and the weekly `No coverage` column. It keys a
company by one exact email domain. The rest of the product already treats a listed company's registered
domains as one company:

- **Delivery** resolves a listed company's full domain family (`resolveListedCompanyDomainFamily`,
  `server/companyDomainRouting.ts:8-25`, D-363): an ask carrying `neutrinos.com` reaches a verified
  employee whose work email is `@goneutrinos.com`, and the reverse.
- **The public demand list** counts distinct people "per listed company, over all of that company's
  domains" (`shared/companyDemand.ts:99-116`).
- **The directory presence** joins every registered domain to its company (`server/companyDirectory.ts:26-49`).

The baseline does not. `server/flowBaseline.ts` builds `waitingByDomain` from `jobs.company` (`:98-116`)
and `coverageByDomain` from `profiles.workEmailDomain` (`:86-95`), marks an ask `uncovered` by
exact-domain coverage (`:123`), and builds `coverageRows`/`demandRows` from those exact-domain maps
(`:195-207`). `server/flowBaselineSource.ts:58` loads `companyDomains` only for the unmapped-domains
data-quality row, without `isPrimary` and without a listed-company filter. `shared/flowBaseline.ts:194-210`
(`computeCoverageGaps`) also compares exact domains, and `server/db.ts:4578` calls it that way.

### Evidence (main `d665dfc2f`, 20 Dec 2026)

1. **Live directory:** `GET https://skipwait.me/api/companies?limit=1000` returns 749 companies; exactly
   one has more than one domain: `go-neutrinos` (`Neutrinos`, domains
   `["neutrinos.com","goneutrinos.com"]`, primary `neutrinos.com`). `shared/companyDirectorySeed.ts:11,32`
   records the Oct 21 rebrand and keeps `goneutrinos.com` as an alias.
2. **Live company read:** `GET https://skipwait.me/api/companies/go-neutrinos` returns
   `referrerPresence: "present"` — a verified, unsuspended employee has joined the company. The D-064
   shortlist still lists that company's email domain as `goneutrinos.com` (`docs/SUPPLY_SPRINT.md:47`),
   while the primary listed domain is `neutrinos.com`.
3. **Fixture proof (main `d665dfc2f`, fixed clock 2026-12-20 12:00 UTC; temporary `tsx` script, then
   deleted):** one listed company `companyId 3` with `neutrinos.com` (primary) + `goneutrinos.com`
   (alias); one fresh, available referrer verified at `neutrinos.com`; 2 pending unassigned asks at
   `goneutrinos.com` + 1 at `neutrinos.com`:

   ```
   demand: [{"companyDomain":"goneutrinos.com","waitingAsks":2,"oldestWaitingDays":2,"verifiedReferrers":0},{"companyDomain":"neutrinos.com","waitingAsks":1,"oldestWaitingDays":2,"verifiedReferrers":1}]
   coverage: [{"companyDomain":"neutrinos.com","verifiedReferrers":1,"availableReferrers":1,"pausedOrFull":0,"waitingAsks":1}]
   coverageSummary: {"totalCompanies":1,"shownCompanies":1,"atOrAboveOneAvailable":1,"atOrAboveTwoAvailable":0,"atOrAboveThreeAvailable":0}
   latest week: {"weekStart":"2026-12-14","asks":3,"accepted":0,"passed":0,"expired":0,"declined":0,"withdrawn":0,"waiting":3,"uncovered":2}
   coverageGaps: [{"companyDomain":"goneutrinos.com","waitingRequests":2,"verifiedCoverage":0}]
   ```

   One company with one available referrer and 3 waiting asks is reported as two demand rows
   (`goneutrinos.com` shows `verifiedReferrers 0`, `neutrinos.com` shows 1 waiting instead of 3), one
   coverage row (`waitingAsks 1` instead of 3), `uncovered 2` in the weekly table, and a false coverage
   gap for `goneutrinos.com` with `verifiedCoverage 0`.

4. **Code on main `d665dfc2f`:** `server/flowBaseline.ts:26,86-123,195-216`;
   `server/flowBaselineSource.ts:26,58`; `shared/flowBaseline.ts:175-210`; `server/db.ts:130,4578`;
   `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:60-97`; `server/companyDomainRouting.ts:8-25`;
   `shared/companyDemand.ts:103-116`; `server/companyDirectory.ts:26-49`.

### Duplicate check

Board and open pull requests checked 20 Dec 2026: `ADMIN-supply-counts` (D-805, PR #3829) adds the
1+/2+ availability counts beside the 3+ bar; `ADMIN-demand-summary` (D-799) adds `demandSummary` and
its note; `ADMIN-coverage-gaps-summary` (D-820) adds the coverage-gaps total and note;
`ADMIN-supply-bar-count` (D-729), `ADMIN-baseline-active-reverify` (D-794),
`ADMIN-baseline-weekly-scope` (D-800) and `ADMIN-flow-health-funnel-scope` (D-807) are done;
`AUDIT-domain-family-routing` is done (delivery routing). No open row or pull request groups the
baseline or flow-health gaps across a listed company's domain family.

## What to build (`owns`)

- **`shared/flowBaseline.ts`**:
  - Add one pure helper (for example `companyDomainFamily`) that maps every registered domain of a
    listed company to one company key (the company's primary domain), using only exact registered
    domains: an unlisted or hidden company and an unregistered sibling stay their own exact key, and a
    suffix or subdomain never matches (the `resolveListedCompanyDomainFamily` rule, D-363).
  - Give `computeCoverageGaps` an optional company-domain input (registered rows
    `{ companyId, domain, isPrimary? }`) and count verified coverage and waiting requests across the
    listed family; key each gap by the company's primary domain (exact domain for an unlisted company).
    Keep the existing 3-argument call behaving exactly as today (every domain a singleton), so every
    current caller and test stays valid.
- **`server/flowBaselineSource.ts`**: `loadCompanyDomains` returns `{ companyId, domain, isPrimary }` for
  listed companies only (`companies.status = "listed"`), matching `resolveListedCompanyDomainFamily`.
  Widen the `FlowBaselineSource` type accordingly (`isPrimary?: boolean | null` in the helper input so
  older fixtures stay valid).
- **`server/flowBaseline.ts`**: map referrer domains and request domains through the one company key
  before building `waitingByDomain`, `coverageByDomain`, `coverageRows`, `demandRows`, the weekly
  `uncovered` flag and `coverageSummary`; sum verified, available, paused-or-full and waiting counts
  and take the oldest waiting time across the family; every row's `companyDomain` is the company key
  (the primary listed domain). Keep the operator-domain exclusion, the D-800/D-704/D-710 real-ask
  scope, the D-794 reverify freshness, the D-729/D-805 summary counts, the D-799 `demandSummary`,
  `MAX_COMPANY_ROWS`, the sorts and every other metric unchanged.
- **`server/db.ts`**: in `getReferralFlowHealth`, load the listed company-domain rows and pass them to
  `computeCoverageGaps` so the `Company coverage gaps` table matches the baseline's family rule; keep
  the database-less fallback, the request query and every other field unchanged.
- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`**: add one short truthful note in the
  existing `text-g-meta text-g-ink-2` style under the coverage and demand tables (for example
  "A listed company's email domains count as one company.") so a domain shown under the company's
  primary domain is explained; no new control or API field.
- **Tests (red first):**
  - `server/flowBaseline.test.ts`: the Neutrinos fixture above → one `demand` row
    `neutrinos.com` with `waitingAsks 3` and `verifiedReferrers 1`, one `coverage` row with
    `verifiedReferrers 1`, `availableReferrers 1`, `waitingAsks 3`, latest-week `uncovered 0`, and
    `coverageSummary.totalCompanies 1`; an unlisted-domain control and the operator-domain exclusion
    stay unchanged; existing fixtures on main stay green.
  - `server/flowHealth.test.ts` and `shared/flowBaseline.test.ts`: `computeCoverageGaps` with the
    family input returns no gap for a request at `goneutrinos.com` when the referrer is verified at
    `neutrinos.com`, keys a real gap by the primary domain, sums waiting across the family, and
    returns exactly today's result when the company-domain input is omitted.
  - `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`: the note renders with the baseline;
    existing 3+ and demand-summary pins stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `shared/flowBaseline.ts`, `server/db.ts`, `server/flowBaseline.test.ts` and
`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` with the open
`ADMIN-coverage-gaps-summary` (D-820) and `ADMIN-supply-counts` (D-805) rows; whoever lands second
merges current main and keeps both changes.

No schema, migration, API shape break (additive optional input; the three-argument call keeps its
result), switch, environment key, dependency, provider call, price, money, login, identity, privacy,
legal-text or ranking-order change. The panel stays aggregate only: company domains already shown, no
new identifying field.

## 10/10 precheck (D-437)

- **Any admin (the founder):** the corridor list names one row per company across all its listed email
  domains, so a multi-domain company with an available employee is never shown as a zero-coverage gap
  and its waiting demand is not split or undercounted.
- **Truth:** the grouping uses exact registered domains from the directory, never a suffix guess; an
  unlisted or hidden domain keeps today's exact-domain row; operator domains remain excluded; the
  panel note says the rule in plain words.
- **Device and inputs:** the note uses the existing `text-g-meta text-g-ink-2` style, wraps at 1280 and
  390, and adds no interactive control.
- **Failure stays honest:** an unreadable or missing company-domain read falls back to the existing
  exact-domain rows (the helper treats absent rows as singletons), never a guessed family; the
  database-less baseline keeps its zeros.
- **No new cost or risk:** pure grouping over rows the baseline and flow-health read already load, plus
  one listed-company domain read; no provider call, schema, migration, switch, dependency or
  environment key.

## Acceptance

- Red-first `server/flowBaseline.test.ts`, `server/flowHealth.test.ts`, `shared/flowBaseline.test.ts`
  and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`; `server/companyDomainRouting.test.ts`,
  `shared/companyDemand.test.ts` and existing admin-ops/flow-health suites stay green; `pnpm check`,
  `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; an admin
  `GET /api/admin/flow-health` readback after deploy confirms the grouped `go-neutrinos` row and the
  panel note at 1280 and 390.

No schema change, no migration, no API shape break, no switch, no environment key, no dependency, no
provider call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `d665dfc2f` (temporary `tsx` script `/tmp/flow-family-proof.ts`, then
  deleted): one listed company `companyId 3` with `neutrinos.com` + `goneutrinos.com`, one referrer at
  `neutrinos.com`, 2 asks at `goneutrinos.com` + 1 at `neutrinos.com` → the output quoted above.
- Live 20 Dec 2026: `GET https://skipwait.me/api/companies?limit=1000` returns 749 companies, exactly
  one multi-domain (`go-neutrinos`: `["neutrinos.com","goneutrinos.com"]`); `GET
  https://skipwait.me/api/companies/go-neutrinos` returns `referrerPresence: "present"`.
- Code on main `d665dfc2f`: `server/flowBaseline.ts:26,86-123,195-216`;
  `server/flowBaselineSource.ts:26,58`; `shared/flowBaseline.ts:175-210`; `server/db.ts:130,4578`;
  `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:60-97`; `server/companyDomainRouting.ts:8-25`;
  `shared/companyDemand.ts:103-116`; `server/companyDirectory.ts:26-49`;
  `shared/companyDirectorySeed.ts:11,32`; `docs/SUPPLY_SPRINT.md:47`.
- Decisions: D-064, D-018, D-610, D-363, D-704, D-710, D-729, D-794, D-799, D-800, D-805, D-820, D-174,
  D-153, D-437, D-434, D-515, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-828 (D-515 stand-in, D-064 supply focus); docs-only carrier.
- ADMIN-supply-domain-family: done — cb88f681c — DeepSeek V4.1 Flash · 8575 — 2026-12-20 — branch agent/queue/admin-supply-domain-family.
- Evidence: `shared/flowBaseline.ts` adds `companyDomainFamily` (exact registered domains of a listed company map to its primary domain; unlisted/hidden/ambiguous domains stay singletons) and an optional company-domain input on `listCoverageGaps`/`computeCoverageGaps`/`summarizeCoverageGaps` (the 3-argument call is unchanged); `server/flowBaselineSource.ts` `loadCompanyDomains` returns `{companyId, domain, isPrimary}` for listed companies only; `server/flowBaseline.ts` groups waiting demand, coverage, rows, weekly `uncovered` and `coverageSummary` by company key; `server/db.ts` `getReferralFlowHealth` passes the listed family rows to the coverage-gaps list; `GoalFlowBaselinePanel.tsx` shows "A listed company's email domains count as one company." under the coverage and demand tables. Red-first (10 failing before the fix; the unlisted control passes): focused `shared/flowBaseline.test.ts`, `server/flowBaseline.test.ts`, `server/flowHealth.test.ts`, `flowHealth.goal.test.tsx`, `companyDomainRouting.test.ts`, `companyDemand.test.ts` 162/162; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 26,546 passed / 70 skipped with 8 unrelated host/load flakes (3 macOS git-template/`/private/var` script tests and 5 route tests passing alone 149/149). Live `/api/admin/flow-health` readback and 1280/390 panel check pending deploy and admin sign-in.
