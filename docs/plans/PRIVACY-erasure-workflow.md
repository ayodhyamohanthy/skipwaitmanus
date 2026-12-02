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

Every step must be safe to run twice. A partial failure leaves the request `in_review`, with the failed step named on the admin page and a retry. The admin page shows each step's state. The person gets one email saying the deletion is complete, sent to their last verified address before it is removed.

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
- Fetched `origin/main` at `b60f64b55`: subsequent BYOR changes do not change this packet or the named erasure/source/test/dependency paths; not integrated in this baseline.
- Acceptance preparation adds only `e2e/privacy-erasure.e2e.ts`, `e2e/privacyErasureSandbox.ts`, this packet and the release row's declared test scope. No product runtime, dependency/lockfile, flag, schema/migration, legal text, provider or production-data change. `ERASURE_COMPLETION_ENABLED` stays **false**; these test additions do not authorize activation.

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

## Status
- PRIVACY-erasure-release: in progress — GPT-6.1 Sol · 5a6d — 2026-12-02 — `b86b5903d` + [new local MySQL tests](../../e2e/privacy-erasure.e2e.ts): 3/3 passed; SDK/provider/open-work/multi-worker/UI/live acceptance unverified; switch off.
- Dec 1 2026: registered by Claude Code · cb1d (D-436).
- PRIVACY-erasure-workflow: built behind `ERASURE_COMPLETION_ENABLED = false` — Claude Code · e451 — 2026-12-02 — branch agent/queue/privacy-erasure-workflow: eight idempotent, recorded steps (`server/privacyErasureSteps.ts`; step log kept after the admin note in the existing `privacyRequests.resolution`, no migration), founder refusal via `FounderProtectedError` (403), completion through the existing review endpoint (today's 409 unchanged while off), admin page completion mode; fixture tests only (`shared/privacyErasure.test.ts`, `server/privacyErasureSteps.test.ts`, `server/privacyErasure.test.ts`, page test). Unverified: no real-database or e2e run, no 1280/375 captures, no live check; Forge storage cannot delete (the step fails closed), a personal-link hold has no release transition (step fails `unreleasable_hold`), and Clarity, Sentry and Chargebee provider-side records and storage-only continuity-intent emails are not erased by this row.
