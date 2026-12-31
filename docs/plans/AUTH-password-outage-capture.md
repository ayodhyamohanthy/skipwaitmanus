# AUTH-password-outage-capture: password sign-in and reset calls bypass apiFetch, so auth outages are not reported

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1341.md) · `agent/queue/auth-password-outage-capture` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer who returns to `/sign-in?intent=referrer` and uses the saved work-email password, or a seeker or referrer on `/forgot-password` or `/reset-password`, presses the form's one button while the API is answering a 503, serving an HTML gateway page or dropping the connection. The form already tells them plainly that it failed and lets them retry; what is missing is the server side of D-212: `apiFetch` reports that outage once, scrubbed, so the team can see an auth dependency failing before dozens of people retry. The three password/recovery forms are the last goal sign-in callers on raw `fetch`, while the work-email code form they sit beside is already covered.

## Evidence (27 Dec 2026, main `1717c92d0e42879b8e0d9b753f5de06e7f9a820a`)

- **`client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:33`** calls `await fetch(REFERRER_PASSWORD_SIGN_IN_PATH, …)` where `REFERRER_PASSWORD_SIGN_IN_PATH = "/api/auth/password/referrer/sign-in"` (`shared/emailSignIn.ts:62`). It is the password mode of `GoalReferrerCodeForm` (`:118-124`, live at `/sign-in?intent=referrer`). On a refusal it shows the server message or the generic sentence (`:41,44-45`); on a throw it shows "We couldn't reach skipwait.me. Check your connection and try again." (`:46-47`).
- **`client/src/pages/goal/sign-in/GoalForgotPassword.tsx:43`** calls `await fetch("/api/auth/password/forgot", …)`; it shows the server sentence on non-ok (`:49-50`) and `NETWORK_MESSAGE` on a throw (`:52-53`).
- **`client/src/pages/goal/sign-in/GoalResetPassword.tsx:97`** calls `await fetch("/api/auth/password/reset/confirm", …)`; it shows the server sentence or expired/consumed state (`:103-109`) and `NETWORK_MESSAGE` on a throw (`:113-114`).
- **The boundary that should record these already exists.** `client/src/lib/apiFetch.ts:60-89` reports `api_5xx`, `api_html_response` and `api_network_error` once per route via `captureClientError`, with a route template only (no query, id, body or message). `GoalReferrerCodeForm.tsx:13,72,85,102`, `GoalSeekerEmailCode.tsx:11,34`, `components/WorkEmailSignIn.tsx:3,36,56,61`, `components/ReferrerOtpSignIn.tsx:3,22,33` and `components/plans/PendingCheckoutReturn.tsx` use it; `REL-client-capture` (row `0461`, D-212, done) covered only the three components it named.
- **Recorded once, never registered.** `docs/plans/D-048-auth.md:214` (D-048-p3-signin findings, 17 Nov 2026) records the same raw-fetch gap in `goal/referrer/GoalOtpSignIn.tsx` as "reported, not edited"; the D-494 password form and the forgot/reset pages were added later with the same gap. No row in `docs/plans/rows/` (1,626 rows on main `1717c92d0`) and no open pull request covers adding `apiFetch` to these three files; open PR #3589 (`AUTH-reset`) touches `GoalResetPassword.tsx` only for its link preflight. The board and 100 open pull requests were checked on 27 Dec 2026.

## What to build (`owns`)

- **`client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx`** — call `apiFetch(REFERRER_PASSWORD_SIGN_IN_PATH, …)` instead of `fetch` (`:33`); same arguments, response handling, visible messages, `onSignedIn`/`onUseCode` behaviour and fields.
- **`client/src/pages/goal/sign-in/GoalForgotPassword.tsx`** — call `apiFetch("/api/auth/password/forgot", …)` (`:43`); same body, response handling, offline guard, copy and success state.
- **`client/src/pages/goal/sign-in/GoalResetPassword.tsx`** — call `apiFetch("/api/auth/password/reset/confirm", …)` (`:97`); same body, response handling, expired/consumed state, copy and success state.
- **`client/src/pages/goal/sign-in/signInFindings.test.tsx`** — red-first tests, following the existing F2 `apiFetch` + Sentry spy pattern: for each of the three forms a 503, an HTML gateway page and a dropped connection record one `captureClientError` call with `source: "api-fetch"`, the matching `kind`, `route` and `method: "POST"`, with no email, password, code or token in the context; the visible error sentence and retry remain; a successful sign-in / sent / reset path stays the same.
- **`docs/plans/AUTH-password-outage-capture.md`** and **`docs/plans/rows/1620-AUTH-password-outage-capture.json`** — row state only.

**Not in scope:** no login rule, API contract, server route, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change. Shared file: `GoalResetPassword.tsx` is touched by open PR #3589 (`AUTH-reset`); merge current main and keep both. `goal/referrer/GoalOtpSignIn.tsx` is not rendered by any live route today and is not in this row.

## 10/10 precheck (D-437)

- **Every sign-in and recovery path:** a referrer on password sign-in, a seeker or referrer on forgot-password and a seeker or referrer on reset-password each keep their honest visible error, retry and success states on 1280, 390 and 320; only the transport boundary changes.
- **Privacy:** reports carry the fixed route template and failure kind only; no email, password, reset token or code reaches Sentry.
- **Failures stay honest:** a 5xx, an HTML gateway page and a dropped connection each report once per route and never change what the caller sees; a 4xx stays un-reported as today.

## Acceptance

- Red-first tests in `client/src/pages/goal/sign-in/signInFindings.test.tsx` fail before the change (no capture) and pass after for all three forms; existing `signInFindings.test.tsx`, `signInGoal.test.tsx`, `referrerPasswordFormTouchTargets.test.tsx`, `passwordEveryone*.test.tsx` and `loginRule.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused Vitest files and `pnpm build` pass on the branch merged with current main; exact-head CI green.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `1717c92d0`: `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:29-50`; `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:37-57`; `client/src/pages/goal/sign-in/GoalResetPassword.tsx:92-118`; `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:13,72,85,102,118-124`; `client/src/lib/apiFetch.ts:60-89`; `shared/emailSignIn.ts:62`.
- History: `docs/plans/D-048-auth.md:214`; `docs/plans/REL-production-watch.md:334-353`; row `0461` (`REL-client-capture`, D-212); D-494.
- Checks: `docs/plans/rows/` (1,626 rows) and 100 open pull requests, 27 Dec 2026; open PR #3589 touches `GoalResetPassword.tsx` for its preflight only.

## Status

- AUTH-password-outage-capture: done — ZCode · 5772 — 2026-12-27 — three password/recovery forms now call `apiFetch` (red-first F3 tests 17/17; related 39/39; `pnpm check`, token audit, migration lint, deploy triggers, build pass); PR #6097; live readback pending release.
