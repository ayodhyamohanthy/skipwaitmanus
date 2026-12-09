# MOBILE-both-prompt-release evidence

Proof pending. Local journey and captures remain pending because this host has no MySQL server or container runtime for the required isolated disposable database; no release capture or browser case ran here. `BOTH_ROLES_PROMPT` remains false in source. The [packet](../../../../docs/plans/MOBILE-app-flow.md#release-precheck-proof-pending) owns acceptance; this directory records evidence scope, not activation authority.

## Sources and planned scope

- `shared/bothRolesPrompt.ts`: switch, strict contracts, first-request predicate and current prospective privacy copy.
- `server/bothRolesPrompt.ts` and `server/bothRolesPromptStore.ts`: authenticated eligibility, canonical-person aliases and durable serialized dismissal receipts.
- `client/src/pages/explore/useAskComposer.tsx`: prompt mounted only in the sent state; `client/src/components/requests/BothRolesSheet.tsx` and `bothRolesPromptApi.ts`: sheet, focus, dismissal and verification UI.
- `client/src/components/verify/verifyApi.ts`: existing in-portal code and enrollment calls; `e2e/both-roles-prompt.e2e.ts`: isolated-MySQL alias, concurrency, replay and business-state checks.
- `scripts/live-qa-journeys.mjs`, `scripts/liveQaJourneyBrowser.mjs` and `server/_core/reviewerLogin.ts`: canonical journey cleanup, admitted browser routes and fixed reviewer identities.

The planned local journey simulates email sending and job-link preview. It will exercise the composer, prompt read/dismiss and in-portal verification handlers with isolated sandbox state. A simulated send cannot establish inbox delivery, and a simulated preview cannot establish a live job lookup. No successful browser run is claimed by this plan.

Planned real route sequence, with canonical execution still pending:

1. Send the first referral request through the existing composer and `POST /api/company-referrals`; query `GET /api/account/both-roles-prompt?requestId=` for that signed-in person.
2. Choose "Not now" through `POST /api/account/both-roles-prompt/dismiss`; check durable suppression after reload and a linked login, including an acknowledgement-loss replay.
3. On a separate eligible sandbox case, use `POST /api/work-email/otp/send`, `POST /api/work-email/otp/verify` and `POST /api/company-referrals/verify-work-email`. Enrollment must use the existing receipt on the same signed-in account. No standalone `/api/auth/otp/*` login substitutes for it.

## Tooling validation, 2026-12-07

This c363 checkpoint preserves the false source flag. `e2e/both-roles-prompt-release.release.ts` requires literal true source during execution and belongs only to `e2e/bothRolesPromptRelease.config.ts`. The dedicated config serializes all six cases, disables retries and automatic traces/video/screenshots, refuses an existing API on port 33163, and requires an explicit prepared loopback database. It starts the existing harness in `start` mode only; it never prepares or resets a database. The helper hashes the suite, config and API bundle before browser work and checks them again afterward. Controlled captures occur only at explicit steps; private failure traces are not collected. Temporary Vite configuration is created beside this assigned worktree under the approved OpenCode scratch root and removed when preview closes.

| Command | Observed result |
| --- | --- |
| `pnpm exec playwright test -c e2e/playwright.config.ts --list both-roles-prompt-release` before the rename | Incorrectly collected all 6 release cases with the source flag false; discovery defect reproduced without starting a server. |
| `pnpm exec playwright test -c e2e/bothRolesPromptRelease.config.ts --list` | Collected all 6 cases: dismissal and verification at 1280x800, 390x664 and 320x568. Discovery only; no browser journey ran. |
| `pnpm exec playwright test -c e2e/playwright.config.ts --list` after the rename | Collected 303 tests in 45 files, including the 8 existing `both-roles-prompt.e2e.ts` cases and excluding the release suite. No server started. |
| `pnpm vitest run shared/bothRolesPrompt.test.ts server/bothRolesPrompt.test.ts server/bothRolesPromptStore.test.ts server/privacyErasureSteps.test.ts client/src/components/requests/bothRolesSheet.test.tsx --maxWorkers=1` | 4 files passed, 1 failed; 61 tests passed, 2 failed in 214.67 s. The client composer-mount cases at lines 402 and 448 each hit the existing 20 s timeout. No timeout or assertion was changed. |
| `NODE_ENV=test BILLING_ENV=test node --import tsx --input-type=module` with a config-import assertion script | All 7 checks passed without a connection or server: missing database, remote host, wrong protocol, unnamed database, query options and wrong port were refused; explicit loopback configuration preserved one worker, no retries, no server reuse and automatic artifact capture off. |
| Direct TypeScript compiler API check below | Passed with strict repository options; checks the E2E files excluded by ordinary `pnpm check`. |
| `pnpm check` | Passed (`tsc --noEmit`). |

Reproduce the strict tooling check without creating another tracked config:

```sh
node --input-type=module <<'NODE'
import ts from 'typescript';
const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
const parsed = ts.parseJsonConfigFileContent({
  ...config.config,
  compilerOptions: { ...config.config.compilerOptions, incremental: false, allowJs: true, checkJs: false },
  include: ['e2e/bothRolesPromptRelease.ts', 'e2e/both-roles-prompt-release.release.ts', 'e2e/bothRolesPromptRelease.config.ts'],
  exclude: ['node_modules', 'dist'],
}, ts.sys, process.cwd());
const program = ts.createProgram(parsed.fileNames, parsed.options);
const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.length) {
  console.log(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => process.cwd(), getCanonicalFileName: file => file, getNewLine: () => '\n',
  }));
  process.exitCode = 1;
} else console.log('Strict typecheck passed for the release suite, helper and config using repository compiler options.');
NODE
```

After preparing a separate local candidate with the source switch truly on, building its API and preparing the disposable schema through the existing harness, execute `pnpm exec playwright test -c e2e/bothRolesPromptRelease.config.ts`. Supply `E2E_DATABASE_URL` privately; leave `E2E_PORT` unset or set it to 33163. That browser execution has not run in this checkpoint. Credentials, fixture identifiers and private API logs do not belong in this evidence directory. The canonical fresh-seeker/code-delivery gap below is unchanged, and no release Gauge is assigned.

### Integration diagnostics after checkpoint c91db7527

`git merge --no-commit --no-ff origin/main` integrated main `7b4914615` without conflicts. The merge is left uncommitted for the primary, with `c91db7527` as the first parent and `7b4914615` as the second. Main still ends at numbered decision D-478; the prompt task's scope, carrier and acceptance are unchanged. Its test file, `Explore`, `useAskComposer`, `AskDrawer`, `GoalDrawer`, `BothRolesSheet`, Vitest configuration and dependency lockfile have no integration delta. Previous tooling checks above predate this merge and were not rerun here.

| Diagnostic | Observed result |
| --- | --- |
| `pnpm vitest run client/src/components/requests/bothRolesSheet.test.tsx -t "(with the switch on, the first request opens the sheet once with the packet's words; Not now closes it for good\|never shows when the server says no: a verified work email, a later request, or a failed read)$" --reporter=verbose --maxWorkers=1` | Both selected tests failed at the unchanged 20 s timeout: 20.693 s and 21.904 s; 17 other tests filtered out. Total 86.21 s. This reproduces the earlier failures after main integration; it does not establish their cause. |
| First selected case only, same command options plus Node `--cpu-prof` and a private scratch output directory | 1 failed, 18 filtered out; 22.519 s for the case, 75.74 s total. No profile file was produced, so no CPU attribution is claimed. |
| Temporary in-memory phase-logging diagnostic startup | Initial programmatic runner failed to start a forks worker (60.05 s, no tests); the first CLI attempt was cancelled by a server restart before test output. Neither establishes a test result. No tracked test, runtime source, assertion or timeout was changed. |
| First selected case, original assertions with phase logging through a private Vite config | 1 failed, 18 filtered out; 25.943 s for the case, 91.66 s total. Rendering Explore took 3.317 s; finding/selecting the company took 15.401 s. Cleanup started before Send, with no sent-state or prompt-read phase reached. The body continued after timeout into detached DOM queries; those later operations are not successful assertions. |
| Second selected case only, same private config with lookup and click logged separately | 1 failed, 18 filtered out; 25.901 s for the case, 89.62 s total. Initial render took 3.887 s; document-wide `screen.findByRole("link", { name: /^Wipro / })` took 14.261 s; the selection click took 2.190 s. These phases total 20.338 s before finding the drawer; Send and prompt-read were never reached before cleanup. |
| Separate worker's existing `e2e/both-roles-prompt.e2e.ts` run against prepared loopback MySQL on port 33364 | Retained private log reviewed: 8 tests passed, 0 failed, 46.0 s. This covers only the existing isolated-MySQL suite, not the six release browser cases or canonical activation. No database connection, schema change or process action was performed by this diagnostic worker. |

The phase commands used `pnpm vitest run client/src/components/requests/bothRolesSheet.test.tsx -c <private-diagnostic-config> -t "<the exact selected case name>$" --reporter=verbose --maxWorkers=1`. The scratch config adds before/after timestamps in memory only; it preserves the original test bodies, network stubs, assertions and repository timeout. Both successful diagnostic executions are failed tests, not acceptance passes. The trace demonstrates a test-harness bottleneck before business logic; it supplies no production defect or successful prompt behavior.

The December 8 continuation applies this narrowly scoped test repair: company-link queries retain their role/name matcher inside `goal-company-wipro`, and all three negative-response cases run independently with the same assertions and timeout. No runtime behavior or acceptance threshold changes. Current validation results are recorded on PR #2282 once observed.

December 8 observed verification, `GPT-6.1 Sol · b3e0`, current-main `b34b0e806`:
the five focused shared/server/store/erasure/client suites pass **65 tests**;
the first-request/dismissal case takes 11.489 s under the unchanged 20 s limit,
and all three negative cases pass. Strict repository-option TypeScript passes
for the release helper, suite and config. Dedicated discovery exits `0` with
six cases at 1280/390/320; ordinary CI discovery exits `1` with zero release
cases, as intended. Token/migration/deploy-trigger audits pass. These are no
enabled browser execution, screenshot, screen-reader, canonical or Sentry proof.
Source stays false and the required release evidence below remains open.

### 5651 takeover: temporary Vite cache, 2026-12-08

`GPT-6.1 Sol · 5651` retains PR #2282 with main `2241271122` integrated. The sole
helper delta is `cacheDir: join(envDir, "vite-cache")`: preview no longer selects
the symlinked shared `node_modules` cache, and `finally` still removes the whole
temporary env/cache. The actual true-source prerequisite and network guards are
byte-identical to the predecessor. No source switch or runtime behavior changes.

| Bounded command | Observed result |
| --- | --- |
| `node --input-type=module` compiler-AST / isolated-function checks | Original source: expected RED for absent explicit `cacheDir`. Updated source: four GREEN cases (normal close, create failure, listen failure, close failure), each proving cache containment within `envDir` and cleanup. No real Vite server, database or browser started; private scratch removed. |
| `env -u E2E_DATABASE_URL -u E2E_PORT pnpm exec playwright test -c e2e/bothRolesPromptRelease.config.ts --list` | All 6 release cases discovered; no journey executed. |
| Strict TypeScript compiler API command above, incremental disabled / no emit | Initial combined command hit its 120 s deadline during typecheck; standalone bounded retry passed in 116.95 s for helper, suite and config. No shared compiler cache write. |

Observed takeover [CI 48000884274](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48000884274),
head `5a16960624`, passes typecheck, all unit shards/aggregate and production build;
E2E fails at **Base schema, deploy migrations applied twice, drift check**, before
journeys. The repair is BUG-2366 / GPT-6.1 Sol · 5415 per the
[ownership transfer](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366#issuecomment-7507079021),
not earlier collation-only PR #2356. This new cache checkpoint has no exact CI yet.
No browser or root `pnpm check` / `pnpm build` ran here; enabled-browser/captures,
canonical and full 24-hour release evidence remain unverified. Source stays false.

## Local release attempt, 2026-12-09

Read-only preflight inspected the dedicated six-case suite/config, `e2e/fixtures.ts` dev sign-in helper, `scripts/e2e-server.mjs` and `scripts/seed-test-accounts.ts`. The suite uses fresh dev-plane seekers and per-run fictional company domains. The server's `start` mode seeds three local E2E accounts and writes `e2e/.auth/seed.json`; its `prepare` mode drops/recreates the configured test database and a reference database. Neither mode was run because no local MySQL server or container runtime is available. No shared or remote database was used or prepared, no fixture account was created, and no seed file was generated by this attempt.

| Command | Observed result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed in the assigned worktree with pnpm 10.34.7; 1,154 packages linked from the existing package store, no downloads. |
| `env -u E2E_DATABASE_URL -u E2E_PORT pnpm exec playwright test -c e2e/bothRolesPromptRelease.config.ts --list` | Discovered all six configured cases: dismissal and verification at 1280x800, 390x664 and 320x568. Discovery only; zero browser cases ran. |
| `env -u E2E_DATABASE_URL -u E2E_PORT pnpm exec playwright test -c e2e/bothRolesPromptRelease.config.ts` | Failed closed at config import with `Set E2E_DATABASE_URL to an already prepared disposable loopback MySQL database`; no web server or browser journey started. |
| `command -v mysql; command -v mysqld; command -v docker; command -v podman; lsof -nP -iTCP:3306 -sTCP:LISTEN` plus loopback checks for 3306, 33363, 33364 and 33401 | No MySQL executables, container tools, Docker socket/Desktop or listeners found. Safe disposable DB preparation was unavailable. |
| `gh run view 48071336548 --job 147494671354 --log-failed` | Required `e2e journeys` failed during schema preparation before app startup: immutable `drizzle/deploy/0137_board_discovery.sql:313`, MySQL 3141 (`json_extract`, invalid JSON). Journeys were skipped; the exact shared repair remains with BUG-2366 / GPT-6.1 Sol · 5415. |

No PNG/layout artifacts were produced, so there are no local screenshots from this attempt to inspect. Earlier stubbed-layout captures are not release evidence. `BOTH_ROLES_PROMPT` remains false; no activation, canonical journey, or post-release monitoring is claimed. The browser suite can be retried once the shared E2E preparation repair is available and a named disposable loopback MySQL server can be safely provisioned.

## Evidence still required

- At 1280x800, 390x664 and 320x568: sheet, code, verified, dismissed and already-verified states; every supported language with the actual current copy and country context identified.
- Actual keyboard focus and screen-reader output: dialog on open, trapped Tab order, labels/errors, code field, Done and focus after close. Slow/offline/error and dismissal-retry behavior must be observed.
- Canonical-person first-send and alias eligibility, cross-user isolation, durable choice and no request/ledger mutations from reading or dismissing the prompt. Existing requests stay unchanged; new verified-own-employer requests are blocked.
- Canonical web/API release identity, the preserved demo seeker's authenticated `show: false` contract without 5xx, 1280/390/320 release captures and a full 24-hour watch after release. Positive first-request and controlled in-portal verification belong to the dedicated local MySQL journey under D-480; do not create a fresh production identity or delete request history.

Existing captures in `design/goal-ui/captures/mobile-both-prompt/` are prior local stubbed layout evidence. They do not complete any pending canonical check above. No Gauge score is assigned without verified evidence.

## Canonical QA disposition

The demo seeker's preserved history makes it ineligible. Cleanup withdraws rather than deletes requests, while `firstRequests` in `server/bothRolesPromptStore.ts` reads all statuses across the canonical person. D-480 (2)(c) resolves the earlier fresh-production-actor question: use run-scoped ephemeral seekers only in the isolated local MySQL release journeys for positive first-request/OTP proof. Canonical acceptance verifies the deployed flag, authenticated honest `show: false`, zero 5xx, the required captures and full post-release watch. No production identity, request-history deletion, relaxed eligibility or new login method is authorized or needed. The existing local helper simulates email delivery only; its actual verification/enrollment handlers and durable request/dismissal state remain authoritative. Neither positive local journey nor canonical acceptance is claimed by this receipt.

## Monitoring baseline

The parent session supplied a valid read-only pre-release Sentry baseline: backend production, `lastSeen:-24h`, areas `both_roles_prompt` and `both_roles_prompt_dismiss` each returned no matches; the web query for both-roles URLs also returned no matches. This is a pre-release zero. It does not prove 24 clean hours after activation; the release-scoped watch remains unverified.

Separate environment baseline supplied by the primary: at `2026-12-06 21:15:41–42 UTC`, one read-only GET each to canonical `/`, `/api/health/ready` and the both-roles eligibility URL returned HTTP 403. Those responses establish no deployed commit, service state or flag-off 404 behavior. The environment baseline is inconclusive; it establishes neither a site incident nor a clean 24-hour watch. No retry, authentication or write was performed for this receipt.
