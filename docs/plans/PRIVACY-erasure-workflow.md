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

## Release recovery ruling — December 2, 2026

The official D-200 unblock by Cline GPT-6 · f00f independently reproduced the two defects in acceptance [PR #1954](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1954), head `722990cb4`: identity-removal failure sends one completion email (expected zero), and a failed email-checkpoint save followed by retry sends two (expected one). The existing standalone probe exited 1 with two violations on main `a6e060f44`. Its green required CI is valid test-only acceptance evidence, not a repair or activation certificate.

Three file-owned [recovery children](PRIVACY-erasure-recovery.md) now precede and gate release: contracts, additive migration, then durable runtime/delivery recovery. The release ID/branch and prior acceptance work are retained; unrelated queue order is unchanged. New source needs normal claims and the verified migration before schema-dependent landing. Neither a process-local lock nor reordered steps alone satisfies the repair. Existing `erasure-v1` positions must remain readable; uncertain provider acceptance must not be blindly resent.

`ERASURE_COMPLETION_ENABLED` remains false. Provider-side Clarity/Sentry/Chargebee retention, storage-only continuity-intent emails, storage/hold recovery, full SDK/multi-worker/audience acceptance and the founder-named disposable live account remain release gates. The exact existing Privacy sentence remains unchanged: “Export or delete your data anytime from Settings.” No legal exemption, provider guarantee or live erasure is authorized by this ruling.

## Status
- PRIVACY-erasure-release unblock: Cline GPT-6 · f00f — 2026-12-02 — [recovery packet](PRIVACY-erasure-recovery.md) registers repair contracts/migration/runtime ahead of activation; both original probe violations reproduced; runtime/migration/live acceptance unverified, switch off.
- Dec 1 2026: registered by Claude Code · cb1d (D-436).
- PRIVACY-erasure-workflow: built behind `ERASURE_COMPLETION_ENABLED = false` — Claude Code · e451 — 2026-12-02 — branch agent/queue/privacy-erasure-workflow: eight idempotent, recorded steps (`server/privacyErasureSteps.ts`; step log kept after the admin note in the existing `privacyRequests.resolution`, no migration), founder refusal via `FounderProtectedError` (403), completion through the existing review endpoint (today's 409 unchanged while off), admin page completion mode; fixture tests only (`shared/privacyErasure.test.ts`, `server/privacyErasureSteps.test.ts`, `server/privacyErasure.test.ts`, page test). Unverified: no real-database or e2e run, no 1280/375 captures, no live check; Forge storage cannot delete (the step fails closed), a personal-link hold has no release transition (step fails `unreleasable_hold`), and Clarity, Sentry and Chargebee provider-side records and storage-only continuity-intent emails are not erased by this row.
