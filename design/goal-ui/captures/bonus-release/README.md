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
