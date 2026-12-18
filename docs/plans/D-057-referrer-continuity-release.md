# D-057 release: personal-login continuity, private record and Find nudge

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md) and QA evidence.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.release` / 1 |
| Lane / branch | `d057-continuity-release` / `agent/queue/d057-continuity-release` |
| Depends on | `D-057-referrer-continuity.qa` |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |

## Bounded activation

Release only the already-approved D-057 personal email/password/Google linking, private aggregate history and D-414 Find nudge after proof. New employer/gap mutations stay off in their separate release row. This separation prevents an unresolved old-request money/document question from holding unrelated personal-login continuity. It does not call the whole D-057 feature shipped.

D-057 supplies the in-portal linking direction; D-406/D-408 methods, D-245 action step-up, D-398 chosen-name ownership and D-400 founder protection do not change. D-421's mobile and other excluded switches stay unchanged. D-370 requires protected green CI and exact-release verification; no independent-review/model gate.

## Owns and prerequisites

Own `shared/referrerContinuity.ts` (only `REFERRER_CONTINUITY_ENABLED` activation), `docs/PRD.md`, `docs/BRIEF.md`, `AGENTS.md`, `docs/KIT_V4_BUILD_PLAN.md`, `docs/BUGFREE_GATE.md`, `docs/plans/MOBILE-app-flow.md`, this packet, and sanitized `design/goal-ui/captures/d057-continuity/release/**`. Implementation sources, provider settings/secrets, legal text, prices and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` are read only.

Before flipping, inspect—not just quote—the migration checksum/schema proof; exact composed QA/MySQL race and privacy results; both actual password-setter/inbox and Google method attestations under the configured WorkOS integration; same-account subsequent password/Google/email-code sign-ins; error/revocation/response-loss recovery; and 1280/390 captures with the real Find route. Provider fixtures do not replace the real external capability check. Do not send mail, sign up, pay or act as the owner outside an explicitly authorized QA identity and action. Credentials remain in the approved secret pipeline, never chat or repository artifacts.

## Release and recovery steps

1. Confirm current decisions/claims, green required CI and current main. Set only `REFERRER_CONTINUITY_ENABLED=true` in one protected PR. Run focused contract/auth/continuity controls, token audit and runtime build/required CI; do not rewrite tests into literal switch pins.
2. Enable auto-merge with a merge commit. After deploy, verify the canonical web and API against their own expected SHAs and readiness/active revision. Inspect signed-in own state/private history, both personal methods, unchanged referrer sign-in/action gate and Find's preserved destination at 1280/390. Use existing QA workflow evidence only for paths it actually covers; do not equate generic navigation with a linking ceremony.
3. Watch the release/routes in production Sentry for 24 hours and the existing sign-in/identity/own-employer failure metrics. No secrets/addresses or private captures in public notes. A pending provider/inbox check or missing Sentry access remains unverified and is the remaining acceptance, not a fabricated global block.
4. On failure, stop new creation through the same switch/normal gated rollback. Preserve committed aliases/email ownership, password witnesses, proof/result receipts and ended-credential denials. No destructive alias rollback or account merge. Recovery/result reads and security revocation remain available; show a truthful unavailable state for new linking.

Update only this child to done when its exact proof exists. The shared product row must continue to name employer/gap activation and the owner's old-work answer as unfinished until that other release completes. Record public count-only funnel/annoyance measures if available; no invented business baseline.

## Review and stop conditions

Every listed prerequisite has an inspected run/capture/provider result; no other switch or login method changed; no private content in proof; rollback preserves ownership and recovery. A new provider setting, real-user action, legal wording or spending requirement goes to the owner through the established coordination route. Unavailable local browser/credential access is a session limit, not permission to fake acceptance or ask another session for passwords.

## Pre-activation evidence checklist

Read-only published-evidence audit inspected December 1, 2026: main snapshot `82c990073079013111ec8a5d5cbbfc6f0486609d`. This is **not release proof**. Planning PR #1812 merged; registration does not establish implementation or acceptance.

| Required evidence | Inspected artifact | State |
|---|---|---|
| Implemented activation contract | `shared/referrerContinuity.ts` is absent on inspected main; do not manufacture or flip a switch. | **Missing** |
| Published contracts | Contracts head `def72bcbc5189aa2200bf7b60d9e5220bf78b96b` adds no files. | **Not proof** |
| Migration/checksum and production schema | Migration head `9608428140f10eedd1faffbbed38925a01af46d7` changes only its packet; no SQL, checksum or production proof. | **Missing** |
| Linking service and UI | Linking #1824 at `82c6c12ac89d6355465d3ebde9e80b91afa512af` and UI #1826 at `6d528b61a0f7ee8e8ce0020a19054683d504d6b4` are packet/status-only. | **Not proof** |
| Real Find route/destination at 1280/390 | Find #1833 at `5c302dc869087de5a3b0e29375da908825891e73` is doc-only; no real Find captures or preserved-destination proof. | **Missing** |
| Executed composed QA and artifacts | QA #1835 head `932295b4444360134f9a1ce78ba92c14fccbb143`; CI run `46548083249`, job `142304007921`: docs-only exit green; schema replay, Journeys, browser install and capture upload skipped; zero artifacts. | **Not proof** |
| Actual continuity password-setter/inbox attestation | Existing `server/passwordWitness.ts` handles an already-owned WorkOS alias, never links a new one; it is not continuity setter/inbox attestation. | **Missing** |
| Configured-integration Google attestation and later sign-ins | No actual Google attestation or same-person subsequent password/Google/email-code ceremony published in inspected artifacts. | **Missing** |
| Composed privacy, MySQL races, revocation and response-loss recovery | No composed proof published in inspected artifacts for these prerequisite paths. | **Missing** |
| Canonical exact-release verification and 24-hour watch | No canonical continuity release or 24-hour watch proof published in inspected artifacts. | **Missing** |

Implementation/dependency owners supply their own outputs; this release branch must not edit dependency implementations or set them done. Reinspect their exact published outputs and all existing prerequisites before activation. Future activation is limited to `REFERRER_CONTINUITY_ENABLED` only after all prerequisites pass; `REFERRER_EMPLOYMENT_CHANGE_ENABLED` stays untouched. No activation is authorized by this audit.

## Status

D-057-referrer-continuity.release: evidence audit recorded — GPT-6.1 Sol · 2950 — 2026-12-01 — branch agent/queue/d057-continuity-release; draft handoff pending QA/provider/dependency outputs; not released or done, no activation.
D-057-referrer-continuity.release: takeover — DeepSeek V4.1 Flash · 098b — 2026-12-18 — merged current `origin/main` into the draft branch (`597ffc92f`, clean merge, both packet sides kept); the pre-activation evidence audit above still stands, no prerequisite is met and no activation is authorized. `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` untouched; draft only, never landed or marked done.
