# ADMIN-baseline-off-directory-scope: the D-018 baseline "Company domains not in the directory" row counts every request ever, including admin, suspended and out-of-window asks

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-off-directory-scope` / Tier 2 |
| Lane / branch | `admin-baseline-off-directory-scope` / `agent/queue/admin-baseline-off-directory-scope` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `25ea719e0`, D-910 |

## Why

The D-018 baseline's **Data quality** panel says "Rows that are impossible or degraded in the data itself.
Empty means every check passed." and its empty state says "Every data-quality check passed in this window."
(`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:107-109`). The panel subtitle says "The last 28
days by UTC week" (`:37`).

One of its three rows is not windowed and not real-ask scoped (`server/flowBaseline.ts:241`):

```ts
const unmappedCompanies = new Set(requests.map(request => request.companyDomain.trim().toLowerCase()).filter(domain => domain && !companyByDomain.has(domain)));
```

`requests` is every non-sandbox request row ever (`loadRequests` has no time bound,
`server/flowBaselineSource.ts:35-40`), and the filter never applies the baseline's own `isRealAsk` predicate
(`!operatorSet.has(domain) && isDemandEligibleSeeker(request)`, `server/flowBaseline.ts:110`, D-704/D-710/D-800).
So the row counts:

- **admin accounts and suspended users/persons** at unlisted domains — excluded from the weekly table and
  waiting demand by `isDemandEligibleSeeker` (`shared/companyDemand.ts:83-87`, D-086/D-710);
- **asks created before the 28-day window** — the weekly table and every other windowed figure ignore them;
- **operator-domain asks** at an unlisted domain (e.g. the admin mailbox domain) — excluded by `operatorSet`.

D-727 (`ADMIN-flow-no-transition-window`) made the sibling row `asks_without_transition` windowed and
sandbox-excluded "so the row means 'asks in this window' rather than every request row ever written"; this
row was left as-is.

### Fixture run (main `25ea719e0`, temporary tsx script, then deleted)

Clock `nowMs` 2026-12-20 12:00 UTC; `operatorDomains: ["skipwait.me"]`; listed company `acme.com`; five
requests:

1. `acme.com`, pending, ordinary seeker, created 2026-12-15 — real ask, listed;
2. `unlisted.example`, pending, ordinary seeker, created 2026-12-15 — real ask, unlisted;
3. `admin-unlisted.example`, pending, `role: "admin"`, created 2026-12-15 — admin account;
4. `suspended-unlisted.example`, pending, `userSuspended: true`, created 2026-12-15 — suspended user;
5. `old-unlisted.example`, pending, ordinary seeker, created 2026-06-03 (200 days ago) — outside the window.

```
FIXTURE dataQuality: [{"id":"companies_off_directory","label":"Company domains not in the directory","count":4,"hint":"Asks carry a domain the company directory does not list, so availability cannot be derived for them."}]
FIXTURE latest week: {"weekStart":"2026-12-14","asks":2,"accepted":0,"passed":0,"expired":0,"declined":0,"withdrawn":0,"waiting":2,"uncovered":2}
```

The latest week counts **2** real asks (`acme.com` and `unlisted.example`); the data-quality row says **4**
unlisted company domains. The correct windowed real-ask answer is **1** (`unlisted.example`).

## What to build (`owns`)

- **`server/flowBaseline.ts`**: compute `unmappedCompanies` over the baseline's real-ask cohort inside the
  window — the same rows the weekly table counts (`isRealAsk(request, domain)` and
  `weekKeyFor(toMs(request.createdAt), weeks) !== null`, `:110,125-128`) — instead of every request row ever.
  Keep the row's id, label, hint and the other two data-quality rows unchanged; keep the weekly table,
  expiries, latency, north-star share, waiting demand, external referrers, coverage, coverageSummary,
  demandSummary and subscribers unchanged.
- **`server/flowBaseline.test.ts`** (red first): the fixture above gives `companies_off_directory` count 1;
  an admin, suspended-user, suspended-person or out-of-window ask at an unlisted domain adds nothing; a real
  in-window ask at an unlisted domain still counts; existing fixtures (including the fixed 2026-10-16 clock
  and the `surfaces data-quality rows` test) stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/flowBaseline.ts` and `server/flowBaseline.test.ts` with the open rows
`ADMIN-baseline-hired-outcome`, `ADMIN-baseline-weekly-scope` and `ADMIN-baseline-expiries-scope`; whoever
lands second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any admin:** the "Company domains not in the directory" row counts the same real asks in the window as
  the weekly table beside it; the panel's "Every data-quality check passed in this window." is true; loading,
  empty and error states unchanged.
- **Truth:** one scope predicate already defined in the builder (`isRealAsk` + the weekly bucket lookup); no
  invented or dropped domains; admin, suspended and out-of-window asks never inflate the row.
- **Failure stays honest:** existing fixed-clock fixtures and every other baseline metric behave as before;
  the scope is read from the request rows `loadRequests` already returns.
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **Reversible / no new cost:** one filter in the builder; no schema, migration, API shape, panel copy,
  switch, environment key, dependency or provider call.

## Acceptance

- Red-first tests fail before the change (the row counts the excluded asks) and pass after; existing
  `flowBaseline`, flow-health and admin-ops suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; a live
  `/admin/flow-health` readback after deploy confirms the row matches the windowed real-ask cohort.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no dependency, no
provider call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `25ea719e0` (temporary tsx script, then deleted): clock 2026-12-20 12:00 UTC,
  `operatorDomains: ["skipwait.me"]`, listed `acme.com`, five asks (real listed, real unlisted, admin unlisted,
  suspended unlisted, 200-day-old unlisted) → `companies_off_directory` count 4; latest week `asks: 2`; the
  windowed real-ask answer is 1.
- Code on main `25ea719e0`: `server/flowBaseline.ts:110,125-128,241-246`; `server/flowBaselineSource.ts:35-40`;
  `shared/companyDemand.ts:83-87`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:37,107-109`;
  `server/flowBaseline.test.ts:450-477`.
- Decisions: D-018, D-086, D-393 (a), D-593, D-704, D-710, D-727, D-800, D-153, D-437, D-528, D-085.

## Status

- ADMIN-baseline-off-directory-scope: done — e66ad0d83 — new-provider-19/deepseekv4.1-flash-1214 · 74b1 — 2026-12-20 — branch agent/queue/admin-baseline-off-directory-scope. Built: `server/flowBaseline.ts` computes `unmappedCompanies` over the real-ask cohort inside the window (`isRealAsk(request, domain)` and `weekKeyFor(toMs(request.createdAt), weeks) !== null`), keeping the row id, label, hint and the other two data-quality rows unchanged.
- Evidence: red-first `server/flowBaseline.test.ts` — the D-910 fixture (real listed, real unlisted, admin unlisted, suspended-user unlisted, suspended-person unlisted and a 200-day-old unlisted ask) failed with `companies_off_directory` count 5 before the change and passes with count 1; existing fixtures unchanged. Focused suites 7 files / 130 tests pass; `pnpm check`, `pnpm build`, design-token audit, migration lint and deploy-trigger check pass. Live `/admin/flow-health` readback after deploy is reported separately.
