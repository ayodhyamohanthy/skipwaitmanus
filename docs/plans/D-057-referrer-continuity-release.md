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

Read-only published-evidence audit re-inspected December 19, 2026: main snapshot `17bb8ddf0`. This is **not release proof**. Planning PR #1812 merged; registration does not establish implementation or acceptance.

| Required evidence | Inspected artifact | State |
|---|---|---|
| Implemented activation contract | `shared/referrerContinuity.ts` exists on main `17bb8ddf0` with `REFERRER_CONTINUITY_ENABLED = false` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED = false`; routes, personal-login service, UI and Find nudge are built behind the switch (rows contracts, migration, storage, linking, employment, routes, ui, find, integration done). | **Present, switch off** |
| Published contracts | Contracts row done; `shared/referrerContinuity.ts` and `server/referrerContinuityRoutes.ts` are on main. | **Present** |
| Migration/checksum and production schema | `drizzle/deploy/0129_referrer_continuity.sql` is on main; migration row done locally, but its packet Status says exact-head CI, production checksum/schema and runtime cutover remain unverified. | **Partial** |
| Linking service and UI | Linking, UI and Find rows done; account captures in `design/goal-ui/captures/d057-continuity/account/` and Find captures in `design/goal-ui/captures/d057-continuity/find/` (23 local 1280/390/320 captures). | **Built behind switch off** |
| Real Find route/destination at 1280/390 | Find row done with local captures; release-owned `design/goal-ui/captures/d057-continuity/release/**` is absent. | **Partial** |
| Executed composed QA and artifacts | PR #1835 merged (`9bfd0cffb`); `e2e/referrer-continuity.e2e.ts` 3/3 local pass on real MySQL (personal password link, refusals, Google link with simulated provider); `design/goal-ui/captures/d057-continuity/qa/PROOF.md`. Matrix is partial: real provider/callback framing, two-connection races, crash/rollback, response-loss recovery, employment move/gap/policy, own-employer, founder protection, Find/UI browser journeys at 1280/390/320, D-433 hand-back and captures remain unverified. | **Partial, not proof** |
| Actual continuity password-setter/inbox attestation | QA uses simulated WorkOS password client and mail capture at the dependency boundary; no real inbox/provider attestation. | **Missing** |
| Configured-integration Google attestation and later sign-ins | QA uses simulated `GoogleOAuth` attestation; no real Google attestation or same-person subsequent password/Google/email-code ceremony. | **Missing** |
| Composed privacy, MySQL races, revocation and response-loss recovery | Revoked-session refusal is tested; two-connection races, crash/rollback, response-loss beyond committed replay, employment move/gap/policy, own-employer, founder protection and D-433 hand-back are unverified. | **Partial, not proof** |
| Canonical exact-release verification and 24-hour watch | No canonical continuity release or 24-hour watch proof published in inspected artifacts. | **Missing** |

Implementation/dependency owners supply their own outputs; this release branch must not edit dependency implementations or set them done. Reinspect their exact published outputs and all existing prerequisites before activation. Future activation is limited to `REFERRER_CONTINUITY_ENABLED` only after all prerequisites pass; `REFERRER_EMPLOYMENT_CHANGE_ENABLED` stays untouched. No activation is authorized by this audit.

**Switch-flip blocker (December 19, 2026):** flipping `REFERRER_CONTINUITY_ENABLED` to `true` on this branch would fail two existing tests outside this row's `owns`: `server/referrerEmploymentAccess.test.ts:98` and `server/referrerEmploymentCallers.test.ts:188` each assert `expect(REFERRER_CONTINUITY_ENABLED).toBe(false)`. The packet says not to rewrite tests into literal switch pins, and this row owns only `shared/referrerContinuity.ts` (switch only), so the flip cannot pass required CI until those tests stop pinning the literal value (their owning rows are `D-057-referrer-continuity.employment-access.guard` and `.employment-access.callers`, both `todo` in `docs/plans/assignments.json`).

## Status

D-057-referrer-continuity.release: evidence audit recorded — GPT-6.1 Sol · 2950 — 2026-12-01 — branch agent/queue/d057-continuity-release; draft handoff pending QA/provider/dependency outputs; not released or done, no activation.
D-057-referrer-continuity.release: takeover — DeepSeek V4.1 Flash · 098b — 2026-12-18 — merged current `origin/main` into the draft branch (`597ffc92f`, clean merge, both packet sides kept); the pre-activation evidence audit above still stands, no prerequisite is met and no activation is authorized. `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` untouched; draft only, never landed or marked done.
D-057-referrer-continuity.release: takeover — DeepSeek V4.1 Flash 1214 · 247a — 2026-12-19 — merged current `origin/main` (`17bb8ddf0`) into the draft branch; refreshed the evidence checklist to the current state (implementation built behind the off switch, QA PR #1835 merged with a partial 3/3 real-MySQL slice, real provider attestations and most matrix cells still unverified). Blocked, not flipped: the switch flip would fail `server/referrerEmploymentAccess.test.ts:98` and `server/referrerEmploymentCallers.test.ts:188` (outside owns, both pin `REFERRER_CONTINUITY_ENABLED` false) and the packet's provider/QA prerequisites are unmet; no activation, no switch or legal change, draft only.
