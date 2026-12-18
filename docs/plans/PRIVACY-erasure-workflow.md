# PRIVACY-erasure-workflow: a deletion request can actually be completed (D-436)

> Read `docs/BRIEF.md` first. One Tier 1 row (`PRIVACY-erasure-workflow`), claimed through the picker; completion stays behind `ERASURE_COMPLETION_ENABLED` (off) until its release check.

## Why
On Dec 1 2026 the owner's live captures of `/admin/privacy-requests` and a read of the code showed the following:
- A signed-in person can request account deletion in Settings (`DeleteAccountPanel`), and an administrator can start the review.
- Completing the review is refused: `server/privateReferralRoutes.ts` returns 409 "Completion is blocked until a verified erasure workflow…".
- No queued task built that workflow.

Meanwhile the Privacy page (`TrustPrivacy.tsx`) tells people "Export or delete your data anytime from Settings". That promise has to be true before launch (D-430, D-153).

## What to build
An administrator completes a reviewed deletion request in one audited action. It runs these steps in order, each recorded with its outcome:
1. **Access ends:** revoke every session of every alias of the canonical person (the existing revocation path), and disable future sign-in for those aliases.
2. **Personal data removed:** the name, emails, screen name and public profile; resumes and documents in storage, with each deletion confirmed by the storage provider; direct messages the person wrote, replaced by "deleted message" for the other party; notification and email preferences; and analytics identifiers.
3. **Open work closed honestly:** open referral requests are withdrawn through the existing withdrawal transition, so the existing refund rules apply unchanged. A referrer's open claims are released through the D-038 lapse transition (as in D-433). No new debit or refund is invented.
4. **Legally kept records stay, without the identity:** ledger, payment, refund and invoice rows stay for financial records and fraud prevention, which is what the Privacy page already says. They are linked to an opaque erased-person id, never to a name or email. A counterpart's own history (for example "you referred someone") keeps the fact and loses the person.
5. **The founder is never erasable.** The super administrator account (D-400) refuses with `FounderProtectedError`.
6. **The provider account is deleted:** the WorkOS user, where one exists. A failure is recorded and retried, never reported as done.

Every step must be safe to run twice. A partial failure leaves the request `in_review`, with the failed step named on the admin page and a retry. The admin page shows each step's state. The person gets one truthful completion email only after every required deletion, including identity removal, is confirmed. The [recovery packet](PRIVACY-erasure-recovery.md) requires a minimized durable recipient obligation captured before removal, uncertain-send reconciliation, and purge before full completion; no plaintext address is kept in the progress log. The old email-before-removal sequence is a reproduced defect, not release authority.

## Unchanged
- No change to the Terms or Privacy text (founder-reserved, D-434 (3)).
- If the build finds the current text cannot be met, report the exact sentence and stop. Do not change the text.
- No price or money rule changes. No real data is deleted in QA: use fixtures only.

## Acceptance
- Red-first tests for each step, for replay and for partial failure.
- A fixture journey: request → review → complete, then confirm the person cannot sign in, has no files in storage, and the ledger rows survive with no identity attached.
- Captures of the admin page at 1280 and 375.
- Required CI. Then the release flips `ERASURE_COMPLETION_ENABLED` with a live check on a test account.

## Release acceptance (`PRIVACY-erasure-release`)

### Scope and read receipt — 2026-12-02
- New claim `GPT-6.1 Sol · 5a6d`; no verified prior session identity. Read `AGENTS.md`, `docs/BRIEF.md`, `docs/PRD.md`, this packet and decisions through D-438, including D-434/D-436/D-437/D-438, against base `f247678831dcfde89b7be8232a5d21750e4dba15` (implementation PR #1941); release branch tip `678d5cf2b`.
- Incoming `origin/main` `07458e70e` was integrated in merge `793469172`; its changes do not alter the erasure runtime or its tests, and the decision register remains through D-438.
- Acceptance preparation includes `e2e/privacy-erasure.e2e.ts`, `e2e/privacyErasureSandbox.ts`, the standalone `e2e/privacyErasureRecoveryProbe.ts`, the synthetic UI harness/captures in `design/goal-ui/captures/privacy-erasure/`, this packet and the release row's declared test scope. No product runtime, dependency/lockfile, flag, schema/migration, legal text, provider or production-data change. `ERASURE_COMPLETION_ENABLED` stays **false**; this evidence does not authorize activation.

### 10/10 user moment and precheck (D-434/D-437)
- A seeker/referrer choosing deletion wants every alias/device's access, identity and personal files gone; fears leftover identity or false completion; expects accurate completion with financial records retained without identity and counterpart data untouched. An administrator needs the exact failed step and safe retry. Trust worth recommending means no hidden retention, dead end, false success or duplicate notice/money move.
- Cover seekers, referrers, both-role people, administrators, protected super administrator and counterparts, plus signed-out/non-owner refusals. Screen-reader and keyboard users must reach, understand and recover from every state. Prove supported English; Hindi remains separately unreleased under D-438, with no legal localization or Terms/Privacy edits.
- Prove desktop 1280 and phones 375/390 wide, browser and installed-app entry where supported: Settings deletion, signed-out sign-in return, admin navigation/direct `/admin/privacy-requests`, refresh/back and retry. Existing supported seeker sign-ins and work-email referrer sign-in must converge on the same canonical subject; no login-rule change.
- From any country, slow/offline networks must not lose the typed note or imply success. Cover loading, empty queue/no files/no provider account, failed reads, every failed erasure step, partial progress, replay, concurrent administrators/workers and response loss. Re-read uncertain outcomes before retry; one truthful completion notice only, never before the completion claim is true.

### Release checklist — not yet proven
- [ ] Disposable fixture/sandbox request → review → complete journey, including linked aliases/both roles: old sessions and future sign-in refused, files confirmed absent, messages/profile/preferences/identifiers removed, identity-free financial records and counterpart history preserved; founder refusal before any write.
- [ ] Each step's failure/retry plus empty, slow/offline, replay, concurrency and lost-response recovery proven durably; no duplicate completion notice, withdrawal refund or lapse. Passing process-local mocks alone is not multi-worker/database proof.
- [ ] Signed-in audience journeys, keyboard/screen-reader checks and sanitized admin captures at 1280/375/390, including failed-step retry and recovery; no secrets, tokens, real names/emails, private file paths or other PII in committed evidence.
- [ ] Confirm active-storage deletion support and the personal-link `unreleasable_hold` recovery. Obtain the founder's disposition of Clarity/Sentry/Chargebee provider-side records and storage-only continuity-intent emails; report any unmet Privacy sentence verbatim without changing legal text.
- [ ] Exact required CI and canonical web/API SHA/readiness proof, then the separately authorized switch/pin release and live check only on the disposable test account the founder names. Missing provider disposition or a named account holds release only, not fixture/sandbox proof. Neither this claim nor standing demo credentials authorize erasing standing demo accounts or anyone else's live data.

### Focused baseline — 2026-12-02
- `pnpm install --frozen-lockfile`: succeeded in 2m 9.6s with pnpm 10.34.7; lockfile up to date, 1,129 packages added. Existing install policy ignored build scripts for `@tailwindcss/oxide` and `esbuild`; no build-script approval or dependency/lockfile change made.
- `LANG=en_US.UTF-8 pnpm vitest run shared/privacyErasure.test.ts server/privacyErasureSteps.test.ts server/privacyErasure.test.ts server/privacyRoutes.test.ts client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx`: **5 files passed, 70/70 tests passed, 0 failed**, duration 24.10s. Per-file counts in command order: 8, 23, 16, 1, 22.
- Fixture/component baseline only: no browser journey/captures, real-MySQL persistence or multi-worker recovery, real storage/provider/email deletion, canonical release or live-erasure proof claimed. The release checklist remains unverified and `ERASURE_COMPLETION_ENABLED` stays false.

### Local MySQL fixture acceptance — 2026-12-02
- Source base `b86b5903d` plus the new [three-test suite](../../e2e/privacy-erasure.e2e.ts) and [sandbox fixture](../../e2e/privacyErasureSandbox.ts): `pnpm check` passed; a temporary TypeScript configuration explicitly including both E2E files passed; Playwright discovery found **3 tests**.
- An actual run on a new isolated local **MySQL 8.0.46** instance passed **3/3 tests in 49s**, using the real Express request/review routes and default erasure database adapter, not an injected completion implementation.
- Proven for fictional fixtures: both linked accounts' personal data and database blobs removed; identity-free ledger/payment records and counterpart data preserved; completion replay adds no notice or audit event; signed-out/non-admin denials leave the request unchanged; the founder address on a fictional linked alias refuses before erasure writes. Missing WorkOS configuration persists `in_review` with `provider_account_deleted` / `provider_unavailable` on retry, without a completion notice.
- Schema preparation applied **65** existing migrations, then **0** on the second pass. The drift check reported **extra-only warnings: 22 tables and 2 columns**, not a no-drift result. No schema change was introduced. Post-run cleanup readbacks found **all 12 checked fixture tables back at zero**.
- The fixture requires an explicit local `E2E_DATABASE_URL` and no live provider credentials. It injects `erasureCompletionEnabled: true` only into its in-process routes; the shared default flag remains **false**. Identity is a synthetic header, email is captured, and storage is database blobs.
- Not proof of SDK/session revocation or future sign-in denial, open-work transitions, external storage/WorkOS/email/analytics/billing-provider deletion, multi-worker recovery, UI/accessibility/network journeys, required CI or a canonical/live release. All release checklist and founder gates above remain open.

### Integrated focused validation — 2026-12-02
- On integrated source `793469172`, the validation worker reported the same five focused suites **70/70 passed**, `pnpm check` passed, and the temporary TypeScript configuration explicitly including both database E2E files and the UI fixture passed in **216.854s**. A subsequent supplemental check on that base plus the new probe's async `main()` entry point explicitly included all three E2E source files and the UI fixture: `pnpm exec tsc --noEmit --project .tsconfig.privacy-erasure-validation-ses-dc9a115b.json` **passed in 39.19s**, retaining the original compiler options/exclusions and reusing the private incremental cache; the temporary config was removed afterward. The clean-environment probe rerun still exited **1 with two intended-contract violations**, not a passing recovery result.
- `pnpm build` passed; `node scripts/design-token-audit.mjs` passed across **511 files**. These results are not a full-repository Vitest run, exact required CI, or canonical web/API release proof; those remain unverified.

### Synthetic admin UI evidence — 2026-12-02
- The [capture manifest](../../design/goal-ui/captures/privacy-erasure/manifest.json) records **3/3 synthetic journeys**, at **1280×900, 375×812 and 390×844**, with four states each: **12 captures**. Source `0a754416b` renders the actual [GoalAdminPrivacyRequests component](../../client/src/pages/goal/admin-people/GoalAdminPrivacyRequests.tsx) through a [source fixture](../../design/goal-ui/captures/privacy-erasure/fixture.tsx), not the signed-in live application. Authentication and API responses are synthetic; only the component's completion prop is enabled, not the product flag.
- Recorded capture command ([harness](../../design/goal-ui/captures/privacy-erasure/capture.mjs)); not rerun for this documentation update:
  ```sh
  env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/privacy-erasure/capture.mjs
  ```

| State | 1280 | 375 | 390 |
| --- | --- | --- | --- |
| Confirmation before consent | [Capture](../../design/goal-ui/captures/privacy-erasure/confirmation-before-1280.png) | [Capture](../../design/goal-ui/captures/privacy-erasure/confirmation-before-375.png) | [Capture](../../design/goal-ui/captures/privacy-erasure/confirmation-before-390.png) |
| Confirmation ready | [Capture](../../design/goal-ui/captures/privacy-erasure/confirmation-ready-1280.png) | [Capture](../../design/goal-ui/captures/privacy-erasure/confirmation-ready-375.png) | [Capture](../../design/goal-ui/captures/privacy-erasure/confirmation-ready-390.png) |
| Failed step and retry | [Capture](../../design/goal-ui/captures/privacy-erasure/failed-step-1280.png) | [Capture](../../design/goal-ui/captures/privacy-erasure/failed-step-375.png) | [Capture](../../design/goal-ui/captures/privacy-erasure/failed-step-390.png) |
| Completed | [Capture](../../design/goal-ui/captures/privacy-erasure/completed-1280.png) | [Capture](../../design/goal-ui/captures/privacy-erasure/completed-375.png) | [Capture](../../design/goal-ui/captures/privacy-erasure/completed-390.png) |

- Exactly **3 expected auth-fallback diagnostics** were recorded, one per viewport: `[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth`. There were **0 unexpected console errors/warnings, 0 page errors, 0 failed requests, 0 non-loopback requests and 0 unexpected API calls**. Each journey had one queue read and two completion writes; unconfirmed/disabled activation added no write. No horizontal overflow was recorded in any of the 12 states.
- Programmatic keyboard focus plus **Enter/Space** exercised selection, confirmation and retry. This is not a full keyboard Tab journey, axe audit or screen-reader proof. Live sign-in/authorization and canonical release, actual server/storage/provider/email erasure, empty/read-error/offline/slow-network states, supported-language coverage and real-device/installed-app journeys remain unverified.

### Confirmed recovery blockers — 2026-12-02
- The [standalone deterministic probe](../../e2e/privacyErasureRecoveryProbe.ts) runs the real `runPrivacyErasure` against explicit typed in-memory ports with fixed inputs, empty open work and fictional addresses. It rejects production/database/provider configuration before importing the server graph; no database adapter, `getDb`, network, real email or money operation is invoked.
  ```sh
  env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 NODE_ENV=test pnpm exec tsx e2e/privacyErasureRecoveryProbe.ts
  ```
- Actual result on integrated source `793469172`: **exit 1, two contract violations**. Expected values below are the intended safe contracts, not assertions that the faulty behavior should pass.

| Injected fault | Expected completion emails | Actual completion emails | Preserved actual state |
| --- | --- | --- | --- |
| Identity removal fails | 0 | 1 | Request `in_review`; identity remains; `identity_removed` failed while `completion_email_sent` is already done. |
| Progress save fails after the email is sent but before its checkpoint persists; then retry | 1 total | 2 total | First failure: `in_review`, one email, identity remains, email/identity checkpoints pending. Retry: `completed`, identity removed, both checkpoints done, second email sent. |

- The first save rejection is checked against the exact injected exception; unrelated exceptions are rethrown. This is deliberately not a `*.e2e.ts` passing required test or an expected-failure wrapper. Existing tests and runtime are unchanged. These single-process synthetic reproductions establish the two defects, not durable database, restart, concurrent-worker or multi-replica recovery proof.
- Before activation, repair completion truthfulness: the completion notice must follow confirmed identity removal and all other required deletion steps, not precede a step that can fail. Safely reconcile last-address delivery with that requirement. Prove durable outbox/idempotency and reconciliation across failed progress writes, provider acknowledgement/response loss, retries, restarts and concurrent workers; a process-local guard or a happy-path replay is insufficient. No such repair or proof is claimed here; the source switch remains **off**.
- The current Privacy promise ([unchanged source](../../client/src/pages/TrustPrivacy.tsx)) is:
  > Export or delete your data anytime from Settings.
  It cannot be fully certified until Clarity/Sentry/Chargebee provider-side deletion/retention and storage-only continuity-intent email retention are resolved, alongside the recovery defects and remaining release checks. Local database/UI fixtures do not resolve those gaps. No Terms/Privacy text change, new decision, legal exemption or retention waiver is made.

### CI worker-environment repair — 2026-12-02
- [CI run 46869330722](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46869330722), head `f2bfc0ea21c3d0b88168b2f0aa3033e4abb78221`: **167 journeys passed, 1 failed**. The first erasure database test stopped at `Erasure QA refuses a non-test NODE_ENV`; the following two passed after Playwright restarted its worker. The child server's test environment does not initialize the runner, where earlier in-process Vite journeys can change an absent `NODE_ENV` to development/production.
- Red-first local command `LANG=en_US.UTF-8 pnpm vitest run scripts/e2eWorkerEnvironment.test.ts`: **1 test failed**, with the actual configuration import producing `{}` instead of `{"NODE_ENV":"test","BILLING_ENV":"test"}`. This was run before adding the helper or changing the configuration.
- The [runner configuration](../../e2e/playwright.config.ts) now calls [the helper](../../scripts/e2eWorkerEnvironment.mjs) before `defineConfig` and journey collection. Only `undefined` defaults to `test`; any explicit non-test value, including an empty string, refuses. Both modes validate before either assignment; explicit test values are not rewritten. No provider/configuration keys or database are read or changed by the helper.
- The [focused regression suite](../../scripts/e2eWorkerEnvironment.test.ts) covers atomic refusal, untouched configuration, real clean-process configuration imports, later in-process Vite development/build configuration and AST call ordering. Final focused Vitest validation passed **96/96 tests across six files** (**26 new + 70 existing**) in **58.64 seconds**; `pnpm check` passed, the clean-process configuration + Vite probe preserved `NODE_ENV=test` and `BILLING_ENV=test`, and `git diff --check` passed. The full ordered MySQL journey rerun and exact required CI remain pending and unverified. The sandbox guard, production build environment, runtime switches and provider settings are unchanged; activation stays blocked by the recovery and provider-retention findings above.

## Release recovery ruling — December 2, 2026

The official D-200 unblock by Cline GPT-6 · f00f independently reproduced the two defects in acceptance [PR #1954](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1954), head `722990cb4`: identity-removal failure sends one completion email (expected zero), and a failed email-checkpoint save followed by retry sends two (expected one). The existing standalone probe exited 1 with two violations on main `a6e060f44`. Its green required CI is valid test-only acceptance evidence, not a repair or activation certificate.

Three file-owned [recovery children](PRIVACY-erasure-recovery.md) now precede and gate release: contracts, additive migration, then durable runtime/delivery recovery. The release ID/branch and prior acceptance work are retained; unrelated queue order is unchanged. New source needs normal claims and the verified migration before schema-dependent landing. Neither a process-local lock nor reordered steps alone satisfies the repair. Existing `erasure-v1` positions must remain readable; uncertain provider acceptance must not be blindly resent.

`ERASURE_COMPLETION_ENABLED` remains false. Provider-side Clarity/Sentry/Chargebee retention, storage-only continuity-intent emails, storage/hold recovery, full SDK/multi-worker/audience acceptance and the founder-named disposable live account remain release gates. The exact existing Privacy sentence remains unchanged: “Export or delete your data anytime from Settings.” No legal exemption, provider guarantee or live erasure is authorized by this ruling.

## Status
- PRIVACY-erasure-recovery runtime: built behind `ERASURE_COMPLETION_ENABLED = false` — DeepSeek V4.1 Flash · e03e — 2026-12-17 — the v2 receipt runtime now captures the verified completion address before identity removal into a 24-hour encrypted envelope, confirms every deletion step before dispatch, checkpoints dispatch before network I/O, reconciles uncertain sends without blind resend, and purges expired envelopes through the 60 s recovery tick; original probe green, focused suites pass; exact-head CI, real-MySQL e2e (CI) and release gates pending, switch off.
- PRIVACY-erasure-release: blocked from activation — GPT-6.1 Sol · 5a6d — 2026-12-02 — [probe](../../e2e/privacyErasureRecoveryProbe.ts): two recovery violations; [0a754416b database evidence](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/0a754416b2dd4138c84f5d8940f77d444b34a0f3): 3/3 passed; [UI manifest](../../design/goal-ui/captures/privacy-erasure/manifest.json): 12 synthetic captures; provider/continuity retention and founder-named test account unresolved, durable/live/required-CI acceptance unverified; row `todo`, switch off.
- PRIVACY-erasure-release unblock: Cline GPT-6 · f00f — 2026-12-02 — [recovery packet](PRIVACY-erasure-recovery.md) registers repair contracts/migration/runtime ahead of activation; both original probe violations reproduced; runtime/migration/live acceptance unverified, switch off.
- PRIVACY-erasure-release: waiting for owner — DeepSeek V4.1 Flash · 1f72 — 2026-12-17 — recovery runtime and migration landed (PR #2745 merged `4b3a919cd`, probe green; #2788 flaky-test fix merged `f41801915`) and `ERASURE_COMPLETION_ENABLED` is still false on main. Activation is blocked by the two owner gates this packet names: the founder's disposition of Clarity/Sentry/Chargebee provider-side records and storage-only continuity-intent emails (report any unmet Privacy sentence verbatim without changing legal text), and the disposable test account the founder names for the live erasure check. Release condition: the owner records that disposition and names the account; the row returns to `todo` to flip the switch and run the live check. No switch, code or legal text changed.
- PRIVACY-erasure-release: takeover — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 3c8e — 2026-12-18 — inspected branch `agent/queue/privacy-erasure-release-flip` (only claim/takeover markers; no code commits or uncommitted changes) and main: `ERASURE_COMPLETION_ENABLED = false` in `shared/privacyErasure.ts`, recovery runtime and migration landed, and no further code or fixture work can proceed without the two owner answers already named above. Owner questions: (1) What is the founder's disposition of Clarity, Sentry and Chargebee provider-side records and storage-only continuity-intent emails, and does any existing Privacy sentence remain unmet (verbatim, without editing legal text)? (2) Which disposable test account does the founder name for the live erasure check? Row stays `owner`; nothing switched on, no code or legal text changed; build-ahead has nothing further to land.
- Dec 1 2026: registered by Claude Code · cb1d (D-436).
- PRIVACY-erasure-workflow: built behind `ERASURE_COMPLETION_ENABLED = false` — Claude Code · e451 — 2026-12-02 — branch agent/queue/privacy-erasure-workflow: eight idempotent, recorded steps (`server/privacyErasureSteps.ts`; step log kept after the admin note in the existing `privacyRequests.resolution`, no migration), founder refusal via `FounderProtectedError` (403), completion through the existing review endpoint (today's 409 unchanged while off), admin page completion mode; fixture tests only (`shared/privacyErasure.test.ts`, `server/privacyErasureSteps.test.ts`, `server/privacyErasure.test.ts`, page test). Unverified: no real-database or e2e run, no 1280/375 captures, no live check; Forge storage cannot delete (the step fails closed), a personal-link hold has no release transition (step fails `unreleasable_hold`), and Clarity, Sentry and Chargebee provider-side records and storage-only continuity-intent emails are not erased by this row.
