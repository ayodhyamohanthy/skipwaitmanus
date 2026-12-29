# AUTH-device-prompt-fallback-return: the One Tap failure toast's "Other ways to sign in" drops the page the seeker is on

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1451.md) · `agent/queue/auth-device-prompt-fallback-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-out seeker on a phone opens `/ask?jobUrl=https://…` (or `/explore?q=stripe`); the device offers its saved Google account and the One Tap prompt fails (unavailable, script blocked, verify refused or a flaky network). The toast says "Other ways to sign in" and takes them to bare `/sign-in` with no destination, so after signing in they land on `/explore` instead of the job link or search they started from. The page destination is already computed and validated in the same function; only this recovery action drops it.

## Evidence (28 Dec 2026; main `cabec7c52ea65deb812b0731807dbbbff323aaa3`)

- **Bare `/sign-in` in the failure toast.** `client/src/components/auth/DeviceAutoPrompt.tsx:263-265` — `function notifyOneTapFailure(message, navigate) { toast.error(message, { action: { label: "Other ways to sign in", onClick: () => navigate("/sign-in") } }); }`.
- **The validated destination is in scope.** `runGoogleOneTap(returnTo, storage, options)` (`:271`); `maybeRunDeviceAutoPrompt` computes `const returnTo = devicePromptReturnTo(input.pathname, input.search, origin)` (`:388`) and passes it at `:409`. `devicePromptReturnTo` (`:68-71`) uses `seekerSignInReturnTo` (`client/src/pages/goal/sign-in/seekerReturnTo.ts`, default `/explore`), keeping `/ask?jobUrl=…` and `/explore?q=…`.
- **All failure paths call `notify(...)` without the destination.** `:281` builds `notify = options.notify ?? (message => notifyOneTapFailure(message, navigate))`; `:293` ceremony refused, `:299` Google script load failed, `:327` verify refused, `:329` verify network failure, `:343` One Tap failed fallback. The success path at `:318` already uses the server `redirectTo` or `returnTo`.
- **A bare `/sign-in` lands on `/explore`.** `signInPagePath` (`shared/authReturnTo.ts:47-50`); `safeSignInReturnTo` (`:33-40`) allows `/ask?jobUrl=…` and `/explore?q=…`, rejecting only auth pages, root and `/pricing`. `DeviceAutoPrompt` mounts once in `client/src/_core/auth.tsx:173`, so the toast appears on every signed-out page.
- **Tests.** `client/src/components/auth/deviceAutoPrompt.test.tsx:421-435` injects `notify`/`navigate` spies; `:105-113` pins `devicePromptReturnTo`; no test asserts the default toast action's target.
- **Not covered:** no row, packet, decision or open PR names this toast destination (checked 28 Dec 2026); `AUTH-one-tap-auto-silent` (D-925), `TECH-one-tap-sign-in-fix` and `AUTH-device-auto-prompt` cover other parts of One Tap; D-1369 fixed the public header Sign in.

## What to build (`owns`)

- **`client/src/components/auth/DeviceAutoPrompt.tsx`** — in `runGoogleOneTap`, build `const signInHref = signInPagePath(returnTo, "https://skipwait.me")` from `@shared/authReturnTo` and make the default `notifyOneTapFailure` action navigate to `signInHref` instead of `"/sign-in"` (pass it as an argument or build the toast in the default notifier). Injected `options.notify` stays unchanged. `runGoogleOneTap` only runs on the seeker plane (`maybeRunDeviceAutoPrompt` handles `surface === "referrer"` before Google), so the seeker sign-in path is correct.
- **`client/src/components/auth/deviceAutoPrompt.test.tsx`** (red first) — add a case that reproduces a default-notifier failure path (no injected `notify`), spies on `toast.error` and asserts its action `onClick()` calls `navigate` with `/sign-in?returnTo=%2Fask%3FjobUrl%3Dx` for that page returnTo, and a valid seeker destination for `/explore?q=…`; keep the injected-`notify` and `devicePromptReturnTo` pins green.
- **`docs/plans/AUTH-device-prompt-fallback-return.md`** and its row file **`docs/plans/rows/1654-AUTH-device-prompt-fallback-return.json`** — row state only.

Not in scope: `devicePromptReturnTo`, `seekerSignInReturnTo`, the passkey or referrer paths, the One Tap success navigation, the toast copy, the prompt policy or quiet period, routes, login rule, API shape, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker, any device:** a seeker on `/ask?jobUrl=…` or `/explore?q=…` whose One Tap fails and who taps **Other ways to sign in** is taken to `/sign-in?returnTo=…` and comes back to that page after signing in; `/explore` (the default) still lands on `/explore`.
- **Keyboard and screen reader:** the same toast label, role and action; only the navigation target changes.
- **Truth (D-153):** no copy change; the destination is validated by `signInPagePath` (`safeSignInReturnTo`), so unsafe paths never reach the URL.
- **Failures stay honest:** the failure toast still names the failure and offers the same recovery action; nothing is swallowed.

## Acceptance

- Red-first: the new default-toast test fails before the change (navigation target `/sign-in`) and passes after; `pnpm vitest run client/src/components/auth/deviceAutoPrompt.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- A default-notifier One Tap failure from `/ask?jobUrl=https://example.com/job` navigates to `/sign-in?returnTo=%2Fask%3FjobUrl%3Dhttps%3A%2F%2Fexample.com%2Fjob`; an injected `notify` still receives the message only; no other behaviour changes.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/components/auth/DeviceAutoPrompt.tsx:68-71,263-265,271,281,293,299,318,327,329,343,388,409`; `client/src/_core/auth.tsx:173`; `client/src/pages/goal/sign-in/seekerReturnTo.ts`; `shared/authReturnTo.ts:33-40,47-50`.
- Tests: `client/src/components/auth/deviceAutoPrompt.test.tsx:105-113,421-435`.
- D-1451, D-1369, D-1349, D-1322, D-925, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- AUTH-device-prompt-fallback-return: registered by CEO review (D-085, D-515 stand-in, seeker journey focus: search, request, pay) on `docs/ceo-review-device-prompt-fallback-return-20261228`; `todo`, no implementation yet.
- AUTH-device-prompt-fallback-return: in progress — DeepSeek V4.1 Flash 1214 · b5c8 — 2026-12-28 — branch agent/queue/auth-device-prompt-fallback-return
- AUTH-device-prompt-fallback-return: done — 701892c2e — DeepSeek V4.1 Flash 1214 · b5c8 — 2026-12-28 — `runGoogleOneTap` builds `signInHref = signInPagePath(returnTo, "https://skipwait.me")` and the default `notifyOneTapFailure` toast action navigates there instead of bare `/sign-in`; injected `options.notify` unchanged. Red-first `deviceAutoPrompt.test.tsx` default-notifier cases assert `/sign-in?returnTo=%2Fexplore%2Facme%3Ftab%3Djobs`, `%2Fexplore%3Fq%3Dstripe` and the `/explore` default; 34/34 pass; `pnpm check`/`build`, token audit, migration lint and deploy triggers pass on merged head `76861102a`. Finding: `/ask` is a `QUIET_ROOTS` entry in `shared/deviceAutoPrompt.ts`, so the One Tap prompt does not run there; the toast's real seeker surfaces are `/explore`, `/explore/:slug` etc., and the same `returnTo` now survives. Live readback pending release.
