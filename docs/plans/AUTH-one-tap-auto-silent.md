# AUTH-one-tap-auto-silent

**Row:** ROADMAP · **Tier:** 2 · **Lane:** auth-one-tap-auto-silent · **Synced to:** D-925

## Why

On a signed-out first visit the automatic Google One Tap attempt runs in the background (D-510) and posts to `/api/auth/one-tap/ceremony` (`client/src/components/auth/DeviceAutoPrompt.tsx:267-284`). When that request fails, `runGoogleOneTap` calls `notify(ONE_TAP_NETWORK_FAILED)` and the app shows an error toast: "We couldn't reach SkipWait to finish Google sign-in. Check your connection and try again." with an "Other ways to sign in" button (`ONE_TAP_NETWORK_FAILED` at `:255`, the ceremony catch at `:275-281`, the verify catch at `:318`).

The person never touched Google sign-in. A flaky or slow connection, an aborted request or a failed API call is shown to them as an error banner on arrival, blaming their connection. The 20 Dec 2026 live QA network run 50625460050 (release API `47fb0d20` / web `cb156940`) shows the banner in every captured public 390 slow-4G page (`/`, `/explore`, `/explore/wipro`, `/jobs`): the QA network guard aborts every same-origin POST except `/api/job-link/preview` (`scripts/live-qa-network.mjs:75-101`), so the ceremony POST throws at once. The banner is a late large element in the measured page and competes with the D-438 LCP and commit-usable budgets.

Issue #2850 ("One Tap fails silently after picking an account") required showing a failure the person can act on after they pick an account; a silent automatic attempt that never showed the person a Google prompt is a different case.

## What

- In `runGoogleOneTap`, keep the visible errors for every failure after the person can see and act on a Google prompt: a picked account's verify failure or server refusal, and the Google script failing after a prompt is offered. When the background `POST /api/auth/one-tap/ceremony` cannot reach SkipWait before any prompt or user action, do not call `notify`: fail quietly. Leave the visit-quiet and 14-day dismissal rules (D-510) unchanged.
- Do not change the device-passkey attempt, the referrer-route exclusion (D-408), sign-in behavior, or any other toast or banner.
- Flip the existing test at `client/src/components/auth/deviceAutoPrompt.test.tsx:414` ("shows why when the One Tap ceremony request cannot reach SkipWait") to expect silence in that automatic case, red first, and add one pin that a picked-account verify network failure still calls `notify`.
- No new dependency, environment key, service, price, schema, switch or layout change beyond the removed unprompted toast.

## Owns

`client/src/components/auth/DeviceAutoPrompt.tsx`, `client/src/components/auth/deviceAutoPrompt.test.tsx`, `docs/plans/AUTH-one-tap-auto-silent.md`, `docs/plans/assignments.json`

## Acceptance

- Red-first tests pass: the background ceremony network failure produces no toast; a picked-account verify network failure and the existing server reasons still notify; passkey and referrer paths are unchanged.
- Focused `deviceAutoPrompt`, auth and sign-in rule suites and `pnpm check` pass; required CI green on the pull request head merged with the latest main.
- Live check after the release: a signed-out public page under a throttled slow-4G connection with the ceremony request aborted shows no error toast on arrival; a real Google-pick verify failure still shows its message. The next signed-in live QA network run's public 390 captures show no "We couldn't reach SkipWait to finish Google sign-in" toast.

## Status

- AUTH-one-tap-auto-silent: done — 81a473045 — new-provider-19/deepseekv4.1-flash-1214 · 387c — 2026-12-21 — branch agent/queue/auth-one-tap-auto-silent — `DeviceAutoPrompt.tsx` `runGoogleOneTap` now returns quietly when the background `POST /api/auth/one-tap/ceremony` request cannot reach SkipWait before any prompt or user action; the server's ceremony refusal reason, the Google script load failure, an initialize failure, a picked account's verify refusal and a picked account's verify network failure still notify; visit-quiet, 14-day dismissal, passkey and referrer paths unchanged. Red-first `deviceAutoPrompt.test.tsx`: the ceremony network-failure test flipped to expect silence and a new pin covers the picked-account verify network failure (29 pass); focused `deviceAutoPrompt`, `loginRule` and `signIn` suites 52 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; full vitest 28,369 passed with the 3 known macOS script-harness failures and 1 parallel-load flake (`jobLinkPreviewSuggestion`) that passes in isolation; required CI and the live slow-4G check remain pending (the live release has red lights 7, so landings are held until it recovers).
