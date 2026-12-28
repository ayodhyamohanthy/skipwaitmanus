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


## Unblock ruling (D-618, December 19, 2026)

The P0 release row's blocked report (`DeepSeek V4.1 Flash 1214 · 247a`) names a scope block: flipping
`REFERRER_CONTINUITY_ENABLED=true` fails `server/referrerEmploymentAccess.test.ts:98` and
`server/referrerEmploymentCallers.test.ts:188`, both outside owns and both pinning the switch false. The
CEO review (D-618, under D-200/D-378) widens this row's owns with those two test files so the release PR can
update only the `REFERRER_CONTINUITY_ENABLED` pin in each file (assert true and its wording), keeping
`REFERRER_EMPLOYMENT_CHANGE_ENABLED` false and every other assertion; no production source change.

This clears the scope block only. Every evidence gate above stays required and unwaived: the migration
checksum/schema proof, the composed QA/MySQL race and privacy results, both real WorkOS password/inbox and
Google method attestations, same-account subsequent sign-ins, error/revocation/response-loss recovery, the
signed-in 1280/390 captures with the real Find route, exact release verification and the 24-hour watch. A
partial QA matrix still blocks the flip and is reported through the normal picker.

## Re-sync (D-618, D-619 and D-620, December 19, 2026)

`D-057-referrer-continuity.release` was stamped at D-553 while decisions D-554 through D-620 landed. Each was
read against this packet (D-202):

- **D-618 changes this row:** the unblock ruling above widens owns with
  `server/referrerEmploymentAccess.test.ts` and `server/referrerEmploymentCallers.test.ts`; the release PR may
  update only the `REFERRER_CONTINUITY_ENABLED` pin in each file (assert true and its wording), keeping
  `REFERRER_EMPLOYMENT_CHANGE_ENABLED` false and every other assertion. The scope block is cleared only:
  every evidence gate in this packet stays required and unwaived, and a partial QA matrix still blocks the
  flip. The row returns to normal P0 pick order on `agent/queue/d057-continuity-release` (PR #1836).
- **D-554 to D-617 do not change this packet:** they cover copy, search/jobs, landing, analytics/admin-ops,
  other rows' unblock or owns rulings (D-560, D-569, D-574, D-575, D-577, D-579, D-580, D-587, D-596, D-613,
  D-615), and standing process rules already reflected here (D-555 release rows count done only when the
  switch is verified live, matching steps 1-3; D-497 removes no required proof; D-520/D-547 leave every
  evidence gate and the 24-hour watch as written). None changes this release's switch, owns beyond D-618,
  prerequisites or acceptance gates.
- **D-619 does not change this packet:** the CEO review registers four unrelated release rows
  (`FIRSTVISIT-email-steps-release`, `FIRSTVISIT-preference-routing-release`,
  `ADMIN-unmatched-domains-release`, `ADMIN-skippy-release`) for other dark switches. This row's switch,
  owns, prerequisites and acceptance gates are unchanged.
- **D-620 does not change this packet:** the CEO review registers Tier 2 row `AGENT-ACT-withdraw` for the
  missing withdraw route on the agent grant REST surface (D-443). It touches no switch, owns, prerequisite
  or acceptance gate of this release.

No code or behaviour change: `REFERRER_CONTINUITY_ENABLED` remains false until the release flip.

## Owner ask (D-746, December 19, 2026)

The row moves to `owner` (waits for the owner) while the remaining QA matrix is built under
`D-057-referrer-continuity.qa-matrix` on a fresh branch with both creation switches off. The owner's part is the
evidence that needs his own WorkOS/provider accounts and production access: the real WorkOS password/inbox and
Google method attestations under the configured integration, same-account later sign-ins, exact-release
verification and the 24-hour Sentry watch. `REFERRER_CONTINUITY_ENABLED` and
`REFERRER_EMPLOYMENT_CHANGE_ENABLED` stay false until then; simulated provider attestations stay explicit and
are not release proof.

## Status

D-057-referrer-continuity.release: registered — GPT-6.1 Sol · 1d65 — 2026-12-01 — personal continuity remains off/unbuilt; real provider, canonical release, captures and 24-hour watch remain unverified.
- D-057-referrer-continuity.release: owner — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — CEO review D-746 moves the row to `owner` (waits for the owner) with the owner ask above; the remaining composed QA matrix is registered as `D-057-referrer-continuity.qa-matrix` on a fresh branch; both creation switches stay false.
- D-057-referrer-continuity.release: QA matrix evidence — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — `D-057-referrer-continuity.qa-matrix` ran 13 composed real-MySQL tests (13 passed, 4.5s) covering the remaining matrix items 3-10 and 12 and the D-433 hand-back; focused Vitest continuity suites 9 files / 199 tests pass; `pnpm check` clean; proof `design/goal-ui/captures/d057-continuity/qa/PROOF.md`. Remaining release gates: the owner's real WorkOS password/inbox and Google attestations, same-account later sign-ins, exact-release verification and the 24-hour Sentry watch; Find/Settings/record switch-on browser captures at 1280/390/320 remain a named gap. Both creation switches stay false.
- D-057-referrer-continuity.release: unblock ruling — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 3baf — 2026-12-19 — D-618 widens owns with server/referrerEmploymentAccess.test.ts and server/referrerEmploymentCallers.test.ts so the release PR can update the two REFERRER_CONTINUITY_ENABLED switch pins; all packet evidence gates unchanged; switch stays false until the flip, CI and live proof.
- D-057-referrer-continuity.release: re-sync — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — D-554..D-618 reviewed against the packet; D-618 recorded above (owns now includes the two REFERRER_CONTINUITY_ENABLED pin tests, every evidence gate still blocks the flip); syncedTo set to D-618; docs only.
- D-057-referrer-continuity.release: re-sync — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 8260 — 2026-12-19 — D-619 reviewed against the packet (CEO review of four unrelated release rows; no change here); syncedTo set to D-619; docs only, no code or switch change.
- D-057-referrer-continuity.release: re-sync — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 05a4 — 2026-12-19 — D-620 reviewed against the packet (CEO review registering AGENT-ACT-withdraw; no change here); syncedTo set to D-620; docs only, no code or switch change.
