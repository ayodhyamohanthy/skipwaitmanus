# MOBILE-both-prompt-release evidence

Proof pending. Local journey and captures are being prepared; no release captures or successful canonical journey are recorded here. `BOTH_ROLES_PROMPT` remains false in source. The [packet](../../../../docs/plans/MOBILE-app-flow.md#release-precheck-proof-pending) owns acceptance; this directory records evidence scope, not activation authority.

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

## Evidence still required

- At 1280x800, 390x664 and 320x568: sheet, code, verified, dismissed and already-verified states; every supported language with the actual current copy and country context identified.
- Actual keyboard focus and screen-reader output: dialog on open, trapped Tab order, labels/errors, code field, Done and focus after close. Slow/offline/error and dismissal-retry behavior must be observed.
- Canonical-person first-send and alias eligibility, cross-user isolation, durable choice and no request/ledger mutations from reading or dismissing the prompt. Existing requests stay unchanged; new verified-own-employer requests are blocked.
- Canonical web/API release identity, positive first-request journey, controlled code delivery and a full 24-hour watch after release. Keep credentials, account values, codes, receipts and private request content out of committed evidence.

Existing captures in `design/goal-ui/captures/mobile-both-prompt/` are prior local stubbed layout evidence. They do not complete any pending canonical check above. No Gauge score is assigned without verified evidence.

## Canonical QA disposition

The demo seeker's preserved history makes it ineligible. Cleanup withdraws rather than deletes requests, while `firstRequests` in `server/bothRolesPromptStore.ts` reads all statuses across the canonical person. The fixed reviewer credentials and existing runner supply no established fresh canonical seeker or controlled enrollment-code inbox path. See the [existing PR #2115 comment](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2115#issuecomment-7456802653).

The primary's latest read found no later comments after that acceptance comment (`2026-12-06 11:42:44 UTC`); the current-main packet still requires the canonical first-ever-request and code-delivery proof. This tooling checkpoint supplies neither.

Technical coordinator action requested: provision an isolated fresh canonical sandbox seeker with authorized sign-in and controlled code delivery under existing policy, with the enrollment routes admitted for that journey; or record the exact acceptance amendment. Request history and first-send eligibility must remain intact. Activation remains pending.

## Monitoring baseline

The parent session supplied a valid read-only pre-release Sentry baseline: backend production, `lastSeen:-24h`, areas `both_roles_prompt` and `both_roles_prompt_dismiss` each returned no matches; the web query for both-roles URLs also returned no matches. This is a pre-release zero. It does not prove 24 clean hours after activation; the release-scoped watch remains unverified.

Separate environment baseline supplied by the primary: at `2026-12-06 21:15:41–42 UTC`, one read-only GET each to canonical `/`, `/api/health/ready` and the both-roles eligibility URL returned HTTP 403. Those responses establish no deployed commit, service state or flag-off 404 behavior. The environment baseline is inconclusive; it establishes neither a site incident nor a clean 24-hour watch. No retry, authentication or write was performed for this receipt.
