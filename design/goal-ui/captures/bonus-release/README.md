# D-099 bonus release local verification

This harness exercises the actual frontend and bonus/admin routes against the existing E2E server. It has not yet been executed in a browser. Test discovery and TypeScript validation are separate from journey, capture, production activation and monitoring evidence.

The configuration imports the shared Playwright config, retaining its worker-environment initialization. It starts a new API server on `127.0.0.1:3182` and an actual Vite frontend on `127.0.0.1:4382`; occupied ports fail rather than reuse another session's server. Only the child API environment sets `BONUS_PAGES_ENABLED=true`; only the temporary Vite preview defines `VITE_BONUS_PAGES=true`. No checked-in production flag is changed. WorkOS client sign-in and browser telemetry are disabled for this preview. Existing local dev-auth and the E2E seeder's native administrator/referrer sessions are used; no authentication implementation or bypass is added.

The database must already be prepared by the primary session using the existing E2E setup, with a fresh local build of the integrated source. This step does not prepare or reset a database. The isolated local fallback is `mysql://root:e2e@127.0.0.1:53382/skipwait_bonus_82ea` (disposable test credentials only), not the shared MySQL port. The configuration refuses any non-local MySQL host or database name other than `skipwait_bonus_82ea`. Supply any private connection override through `E2E_DATABASE_URL`; never put real credentials in evidence, command output or this directory. The existing E2E seeder writes `e2e/.auth/seed.json`; serialize this run with other E2E runs in this worktree so that file cannot be replaced mid-run.

Discovery only (starts no server and makes no database connection):

```sh
NODE_ENV=test BILLING_ENV=test pnpm exec playwright test -c design/goal-ui/captures/bonus-release/playwright.config.ts --list
pnpm check
```

After the primary has prepared the dedicated disposable database and built the source, run from the repository root with the private database environment already set:

```sh
NODE_ENV=test BILLING_ENV=test E2E_PORT=3182 pnpm exec playwright test -c design/goal-ui/captures/bonus-release/playwright.config.ts
```

The three serial journeys use 1280/390/320 px viewports and INR/USD/JPY respectively. Each creates its own uniquely named fictional `.example` employer through the existing administrator API. The actual admin UI rejects a lookalike source, publishes a dated employer-subdomain figure, decides a member's report and withdraws the figure. Visitor, genuine dev-signed-in seeker and seeded verified-referrer views check the neutral fact, employer currency, source link, UTC checked date, shared disclaimer and accessible report names. Keyboard Enter opens the signed-out sign-in return path and the member report form; this does not claim a real WorkOS callback or a screen-reader audit. The directory has no fact. Anonymous/member admin denials and the real five-per-person report limit are checked. An intentionally aborted optional bonus read hides the fact while the original referral composer still opens; this is a failed-request simulation, not a whole-device offline test. Public reads parse the strict shared schemas; withdrawal is checked through both public APIs and a fresh full-page navigation.

Network routes abort browser requests outside the local preview, block optional discovery/careers reads that can contact upstream services, and refuse provider/auth/payment mutations. Employer source links are inspected, never fetched. The harness submits no referral request, email or payment. It adds no provider or dependency. This is local evidence only; it is not proof of production provider configuration or an OS-level server egress audit.

Cleanup always attempts withdrawal and hiding of only the created company via native admin routes. Its private reports, audit receipts and the fresh dev-auth member remain in the dedicated disposable database for diagnosis; no global sweep, database reset or seeded-account deletion occurs. A failed cleanup fails the test. Use a newly prepared dedicated database for a fully empty baseline, not a shared database.

Screenshots are explicit crops of the controlled fictional company surface or that company's admin row, saved here as `absent`, `admin-published`, `published`, `referrer`, `reported`, `report-limit`, `optional-read-failed` and `withdrawn`, each suffixed by viewport width. Traces, videos, automatic screenshots, HTML reports and auth-state exports are disabled. Runner artifacts and the temporary Vite environment use the private system temp `opencode/bonus-release-82ea/` directory, outside the repository. Inspect captures before staging them; never copy seed cookies or trace/auth files here.

Companion deterministic checks, to be run by the primary with the integrated candidate:

```sh
pnpm vitest run shared/referralBonus.test.ts server/referralBonusRoutes.test.ts client/src/components/bonus/reportBonusFigure.test.tsx client/src/pages/adminBonuses.test.tsx client/src/pages/explore.bonusLine.test.tsx
```

These suites own exact freshness boundaries, flags-off reads, source/domain rejection variants, malformed public data and failure rendering. Discovery does not execute those suites. Remaining release proof: passing real browser journeys and reviewed captures, exact candidate checks/required CI, migration acceptance, canonical web/API release identity, an approved real employer source where a production fact is entered, both production switches' read-back, `/bonuses` remaining absent, and 24 hours of feature-scoped Sentry monitoring after activation. Rollback sets both production switches false and re-verifies the original company/referral flow.

## Takeover preflight 2026-12-06

`GPT-6.1 Sol · 2761` resumed the existing `agent/queue/d099-bonus-release` work at clean candidate `020e01697d974265e86fc4f103524709d0ecc36d`. Its second merge parent is the actual integrated main, `b6762a74475497c88ce30e4bbc6f882046492e15`; the earlier pre-claim main was `2b688ad88085e60e339b6dbf7ec03afd2fdce393`. [Checkpoint ca12359dc](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/ca12359dc10813198861e5ea729132cc74fd458b) and authored harness checkpoint `49d90cd5e` remain ancestors. The task's existing worktree had no `node_modules` directory or symlink; validation uses its own frozen-lockfile install with Node 22.23.2 and pnpm 10.34.7.

Read `AGENTS.md`, `docs/BRIEF.md`, `docs/PRD.md`, the decision register and this packet before the bounded takeover step. Decisions through D-477 preserve the goal: a trustworthy optional employer-source fact on the company page, with no bonus lead (D-374). This step changes only the release Status line and this receipt; no runtime/API exports, schema, dependency declarations or production switches change. Browser execution and database setup are outside this step.

Validation on this integrated candidate (2026-12-06):

| Command | Exit | Result |
|---|---|---|
| `CI=1 pnpm install --frozen-lockfile` | 0 | Pinned install completed in 3m 27.4s; worktree `node_modules` is a directory, not a shared symlink. Existing policy skipped dependency build scripts. |
| Focused Vitest command below | 0 | 9 files, 108 tests passed; reported duration 42.03s. |
| `pnpm check` | 143 | Intentionally interrupted on the primary's instruction after exact-candidate CI typecheck/build passed. Sent SIGTERM only to this worktree's compiler after verifying its exact command, parent PID and working directory; no TypeScript diagnostic was emitted. This is neither a local pass nor a type error. |
| `pnpm build` | 0 | Client/PWA, 21 prerendered pages, server bundle, gazetteer copy and postbuild completed; Vite build stage took 2m 34s and reported large-chunk warnings. |
| `git diff --check` | 0 | No whitespace errors in the two documentation changes. |

```sh
pnpm vitest run shared/referralBonus.test.ts server/referralBonusRoutes.test.ts client/src/components/bonus/reportBonusFigure.test.tsx client/src/pages/adminBonuses.test.tsx client/src/pages/explore.bonusLine.test.tsx server/configContract.test.ts scripts/seoRouteCoverage.test.ts server/sitemapCoverage.test.ts server/sitemapRoutes.test.ts
```

The primary reported successful typecheck and production build at exact checkpoint `020e01697d974265e86fc4f103524709d0ecc36d` in [PR #2174 CI run 47591442556](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47591442556), then requested interruption of the redundant local baseline compiler. Any subsequent source repair requires fresh validation.

The added existing suites cover configuration, route-table agreement and sitemap output. Private raw logs stay outside the repository. Browser/MySQL journeys and reviewed captures, remaining required CI, canonical activation/read-back and the post-activation 24-hour Sentry interval are still unverified.

## Migration diagnostic isolation

Concurrent local QA could overwrite the migration runner's shared diagnostic files; `scripts/apply-deploy-migrations.sh` now creates a private directory per invocation under `TMPDIR`, cleans only that directory on exit or HUP/INT/TERM, and preserves an unrelated sentinel in the tests. SQL, ledger/import behavior, inputs and migration gates, including exit codes 2/3/4, are unchanged; the original collision was established by inspection only, without executing the unsafe baseline. `bash -n scripts/apply-deploy-migrations.sh` and `git diff --check` passed, with 18 tests passing in `server/deployMigrations.test.ts` and 59 in `scripts/migrationGateCleanup.test.ts`, covering overlapping runs, diagnostics and cleanup. Dedicated local database preparation and real-browser QA remain pending at this receipt.

## Atomic report admission proof

On 2026-12-06, a route reproduction seeded four recent reports and held both count results at four: concurrent POSTs returned `[201, 201]`, persisted six reports and emitted two success activities. The repair makes `ReferralBonusStore.createReport(...)` return `"created" | "limited"` from one READ COMMITTED transaction. It locks the canonical person before their accounts in ascending ID order, rechecks the actor binding, and counts every company/status across those accounts at the inclusive app-time 24-hour cutoff. Legacy null-person accounts lock and recheck their own row. The handler captures time once and audits only creation, without the private note.

`pnpm vitest run server/referralBonusRoutes.test.ts server/referralBonusStore.test.ts` passed **36/36**. The private database-only Playwright config collected and ran `e2e/referral-bonus-reports.e2e.ts`: **7/7 passed in 10.1s** against native MySQL 8.0.46 on the explicitly verified loopback port 53384. Separate pools/stores prove the four-report race, eight-call burst, alias/company/status/cutoff boundaries, null-person serialization, both rebinding waits and failed-insert recovery. Each test applied unchanged migration 0127 in its own UUID-named database and cleaned it; a read-only check found zero remaining `sw_bonus_reports_*` databases. The shared preparation databases were not reset by this suite. No app server or browser was started.

Raw reproduction, unit, collection, database identity/run/cleanup logs stay in private `opencode/` storage (`d099-bonus-report-*-2761.log` and `bonus-release-2761/referral-bonus-db-*.log`). This E2E file is outside `pnpm check`; collection and database execution are separate evidence. Browser journeys and reviewed captures, fresh final-candidate checks/required CI, canonical activation/read-back and the post-activation 24-hour Sentry interval remain pending. Both production bonus switches remain off.
