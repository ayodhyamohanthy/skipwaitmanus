# D-057 employer/gap release: preserve the private record without inventing old-work policy

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), employment and QA packets.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.employment-release` / 1 |
| Lane / branch | `d057-continuity-employment-release` / `agent/queue/d057-continuity-employment-release` |
| Depends on | `D-057-referrer-continuity.release` |
| Initial status | `owner`: only the old-employer referral/document decision below |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |

## Owner question and exact release condition

D-057 says a new verified employer ends the former company's access and a gap preserves the person's private record. It does not settle how to dispose of work already allocated, claimed or accepted for the old company, or a document grant that is still active. D-038/D-076 timers, D-147 charges and the existing source-specific refund rules cannot be replaced by an architecture assumption.

**Question:** on an employer change or gap, should old-company allocations/claims be released through the existing company-return transition, and should accepted work require the referrer to finish or step back through the existing flow first? When should its document grants and private conversation access end, and what notice goes to each party? Include historical accepted requests with active grants, live old-company opportunity posts, capacity allocations and pending/leased email/Slack dispatch; do not silently retire or reassign them. No answer is inferred from "keep my record".

**Recommended direction, 8/10, not permission:** finish or explicitly step back from accepted work before changing employer; release unaccepted assignments using existing transitions, revoke old-company access/grants and send truthful notices, with no newly invented debit/refund. Strongest counterargument: a person who already left the employer might be unable to finish work, and ordinary step-back may not fully settle the desired document/charge treatment. Close that gap with the owner's exact disposition for each state and its existing refund source, then add deterministic lifecycle tests. Until then, the implemented action refuses all affected states without changing anything. Personal linking/private history/Find ship independently.

**Return to `todo` only when** the owner's exact answer is recorded in `docs/DECISIONS.md`, affected contract/implementation/QA packets are re-synced and any required normal fix rows are registered, and the composed tests prove that answer. Do not clear this owner hold with a coordinator preference, generic D-057 wording or an unrelated dependency merge. Registration itself starts no code, mail, migration, credential change or production action.

## Scope and activation contract

Own `shared/referrerContinuity.ts` (only `REFERRER_EMPLOYMENT_CHANGE_ENABLED`), the parent/employment/QA/release packets, `docs/plans/assignments.json` (this row's status/sync only), `docs/PRD.md`, `docs/BRIEF.md`, `AGENTS.md`, `docs/KIT_V4_BUILD_PLAN.md`, `docs/BUGFREE_GATE.md`, and `design/goal-ui/captures/d057-continuity/employment-release/**`. No new business logic in a flag PR; prerequisite repairs get their owning normal packet. No price, login method, legal text, spending, Group or D-421 mobile switch changes.

After the release condition and every dependency are met, inspect production migration/ownership acceptance, real current/new work-email proof, old credential/step-up/passkey denial and the same private personal record in a gap. Demonstrate no resurrection from an old inbox/login, all-company-domain own-employer protection, immutable chosen names, no data or credit transfer, and exact owner-approved old-work disposition. A simulated OTP ceremony is not live inbox acceptance. Do not change or bypass provider/secret settings to obtain proof.

One protected PR turns this switch on after focused controls/runtime gate and exact required CI. Then verify canonical web/API SHAs, readiness/active revision, actual 1280/390 employer/gap states and a 24-hour release/route Sentry watch. On failure stop new changes, retain committed employment events, retired-credential denials, source-owned history, identity ownership and recoverable results. Rollback never restores former-employer powers or deletes evidence.

## Done and review checklist

Only when the owner answer, composed acceptance and exact live proof exist may this child and the full D-057 product outcome be called released. Record what was actually inspected; no new users, real payments, founder/admin QA, private public captures or shared passwords. An owner question is a hold on this release and the affected mutations, not on independent contract/linking/history work.

## Build-ahead prerequisite readback (December 1, 2026)

On main `82c990073`, `shared/referrerContinuity.ts` does not exist. The prerequisite
personal-release [#1836](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1836)
at `51a9261f88d7a6af007d163b38633819cf29906a` and QA
[#1835](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1835) at
`932295b4444360134f9a1ce78ba92c14fccbb143` each change only their own packet.
Their inspected file lists establish documentation handoffs, not implemented
continuity, composed QA or permission to activate employer/gap changes.
Keep this carrier draft without auto-merge; the exact owner answer and all
implementation, provider, lifecycle, canonical and 24-hour watch proof remain owed.

## Status

D-057-referrer-continuity.employment-release: draft held — GPT-6.1 Sol · 580c — 2026-12-01 — [claim 876ed9dc9](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/876ed9dc9); inspected missing activation module and docs-only prerequisite heads. Owner question in §1 remains unanswered; implementation and production acceptance are unverified, with no switch change.
