# FUNNEL-password-email-step: count completed password sign-ins in activation

**Registration only · 3 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-money-funnel-361c.md). Branch `agent/queue/funnel-password-email-step`; no dependencies. Implementation requires a separate priority-picker assignment. This registration changes zero runtime or test files.

An administrator needs the completed seeker sign-in cohort to identify where people leave before asking for a referral. A password flow's successful “check your email” response currently counts as a sign-in even though it establishes no signed-in session. It enlarges the denominator and can establish an earlier account-cohort witness for a later draft or request. Correct counts help direct friction fixes toward getting a real referral sooner.

## Evidence and measured target

Code baseline: `09bff72660b2aba94f9f6585f3a2cc02c6ac0bf7`. The reporting and password-response source files below are unchanged at review head `a6202ffacd95b905b84e1b2cb7573b8e5dfa1bb5`, where the probe was independently repeated with identical results in 3/3 runs. Resolve named functions on the implementation head because line numbers move.

- `server/_core/passwordSignIn.ts:108–110` records `auth.password_sign_up`, `outcome: success`, `code: check_email`, answers with the email step, and defers password setup. The activity precedes the deferred provider work and is not evidence that a session or email delivery completed.
- `answerCheckEmail` in `server/_core/passwordSteps.ts:17–19` records the same successful step for either `auth.password_sign_in` or `auth.password_sign_up` when inbox proof is required. `respondSignedIn` in the same file records a genuine completed password success only after `finishPasswordLogin` succeeds.
- `recordPasswordActivity` in `server/_core/passwordResponses.ts:149–151` maps the closed code to metadata `reason: check_email` and sets `plane: seeker`. These events belong in the operational log; their funnel interpretation is the defect.
- `createAuthEventRecorder` in `server/authEvents.ts:174–177` resolves a supplied email to its verified account when no explicit user id was passed, then records that result as `actorUserId` (`:187`). An existing account can therefore enter the account denominator even when the password response supplied no `detail.userId`; new/unlinked addresses can still enter the people count through an email or anonymous key. Neither case establishes a session.
- `buildActivationFunnel` in `shared/activationFunnel.ts:359–361` excludes `check_email` only for `auth.seeker_email_code`. Password email-step events reach `people.add` (`:381`) and `firstSignInByAccount` (`:388`), feeding the sign-in count (`:516`), draft cohort (`:508–511`), sender cohort (`:392–396`) and observed-account request conversion (`:536–540`). The legacy seeker-only list (`:259–263`) also admits no-plane password sign-up events, so the correction must cover that case.

**Instrument:** the real `buildActivationFunnel` called read-only through the repository's `tsx`, 3 identical runs on 3 Jan 2027. Fixture time is `2027-01-03T00:00:00.000Z`, default 30-day window. Account 1 completes a seeker password sign-in two days before the fixture time. Account 2 gets a password sign-up `check_email` response at the same time. Account 1 sends one request one day before the fixture time. All identities and values are synthetic; no provider or database is called.

| Same fixture, same builder | Current value, 3/3 runs | Correct target |
|---|---:|---:|
| Signed-in people | 2 | 1 |
| Observed signed-in accounts | 2 | 1 |
| Sending accounts | 1 | 1 |
| Observed-account request conversion | 50% | 100% |

The comparator is this fixture's one completed sign-in, not a competitor or business benchmark. In three additional single-event controls, a lone password sign-up email step counts 1 sign-in, a lone password sign-in email step counts 1, and the analogous seeker-email-code send correctly counts 0. The target for all three email-step controls is 0. The permanent regression must reproduce the before/after numbers on the same instrument. Production incidence, real conversion and live UI behavior remain unmeasured.

The review's complete open-PR changed-file inventory found zero edits to `shared/activationFunnel.ts` and no matching packet. Existing PR #8294 covers acceptance-status actor scope, not password sign-in completion. Preserve adjacent funnel changes when integrating current main.

## Closed implementation scope

Owned paths: `shared/activationFunnel.ts`, `shared/activationFunnel.test.ts`, this packet and `docs/plans/rows/202701030026-FUNNEL-password-email-step.json`. D-018, the retained server-count portion of D-054/D-204(3), D-644, D-1154, D-1530 and D-153 govern this bounded reporting correction under D-200.

1. In the auth-event loop, ignore `auth.password_sign_in` and `auth.password_sign_up` when parsed metadata has `reason: check_email`, before adding a person or an account sign-in timestamp. Preserve the existing seeker-email-code send exclusion. This single early exclusion must prevent these events from becoming any people, account, draft or sender-cohort witness. Do not alter the raw in-window `request_sent` count or discard actual request rows.
2. Keep genuine password successes with no reason or `reason: signed_in`, subject to the existing plane and account rules. Keep the current legacy no-plane policy, including real password sign-ups; no-plane password sign-in/passkey events remain excluded. Do not replace the existing action/plane rules with a new broad success allowlist.
3. Preserve the time window, first genuine in-window sign-in, account eligibility, operator/admin/suspension/sandbox rules, identity-key precedence, distinct-person/account deduplication, aggregate-only output and draft absent/null = not measured behavior. A filtered email step must not move a real account's first sign-in earlier.

## Red-first regression contract

- For each password action, a successful `check_email` event contributes 0 signed-in people and 0 observed signed-in accounts. Cover an eligible linked account and unlinked events with an `emailKey`, a masked email, or neither; the latter must not become an anonymous person. Cover legacy password sign-up metadata with `reason: check_email` and no plane.
- With an email step as an account's only auth event, an in-window draft counts 0 and its request contributes 0 sending accounts. Its genuine request still contributes to the raw `request_sent` count.
- With an email step before a genuine sign-in, a draft/request between those events gets no cohort witness; at/after the genuine sign-in the same account's draft/request can count. Assert deduplication when there are repeated email steps and repeated real successes.
- Reproduce the table: one completed account, one other account's email step and one request gives 1 signed-in person, 1 observed account, 1 sender and 100%, instead of 2/2/1/50%.
- Positive controls retain genuine password successes with no reason / `signed_in`, actual seeker-email-code verification, seeker social and passkey successes. The existing seeker-email-code `check_email` exclusion stays at 0. Retain legacy real password sign-up and every existing plane/window/operator/admin/suspension/sandbox exclusion and deduplication pin.

Do not change auth writers, authentication/session behavior, login rules, routes, schema, migrations, API shape, panel labels/copy, prices or money rules, identity/privacy, legal text, switches, environment keys, dependencies or ranking order. A distinct defect needs its own evidence and assignment.

## Acceptance and handoff

- Permanent regressions fail before the correction and pass after, recording the table's before/after values with the same fixture. The existing activation-funnel and adjacent flow-health/sandbox suites stay green.
- Run focused tests, `pnpm check`, required repository gates and `pnpm build`; required CI must pass on the exact integrated head with current main green before landing. The implementation PR records the actual source head and results.
- A builder fixture establishes arithmetic and cohort membership only. Live protected admin readback is a separate proof. BrowserStack remains the default for any user-facing verification and its report must carry the actual session/build id. The existing device journey lane does not check this protected admin funnel, so a seeker/referrer journey pass cannot establish this count's live correctness. If protected admin proof cannot run on a real device, name the reason and leave that device proof unverified.
- This registration has 0 runtime/test changes, 0 production writes and 0 claimed UI or device sessions. No repair, release or live verification is claimed.

**Rating: 7/10.** The deterministic fixture shifts the completed-account conversion from an incorrect 50% to 100% by excluding one intermediate event. **Strongest counterargument:** the success outcome describes a completed check-email response step and belongs in the activity log; it does not promise a completed sign-in. The repair therefore belongs only in the activation funnel's interpretation. Production reach remains unmeasured.
