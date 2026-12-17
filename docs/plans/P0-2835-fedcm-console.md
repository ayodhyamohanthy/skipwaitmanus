# P0-2835-fedcm-console: the release smoke reads Chrome's FedCM "no Google account" line as a page error

Fixes incident: #2835. Registered Dec 17, 2026 by Claude Code · db76 during hourly supervision; checked through D-545.

## What failed
`release-verify` (run 50032448771) could not verify web `fd1ce0fb` / API `3d3e39e6`. Every server check passed and
`/`, `/start` and `/post-opportunity` loaded clean. Seven pages (`/wall`, `/share`, `/privacy`, `/premium`, `/plans`,
`/settings`, `/components`) failed `page <route> loads clean` on one console line:

```
console: Provider's accounts list is empty.
```

The incident holds landings through light 7 (D-212, D-520 (5)). It will come back on every deploy until fixed:
later `release-verify` runs on main skipped with "Superseded or nothing to verify" because main CI is red, so nothing
newer has been checked yet.

## Cause
- `client/src/components/auth/DeviceAutoPrompt.tsx` `runGoogleOneTap` calls `google.accounts.id.prompt()` with
  `use_fedcm_for_prompt: true` (AUTH-device-auto-prompt, D-172; FedCM is Chrome's replacement for third-party cookies).
- When the visitor has no Google account signed in, **Chrome itself** prints `Provider's accounts list is empty.` as a
  console error. Page code cannot catch or suppress it; it is the browser reporting that the person has no Google
  account to offer.
- `scripts/release-smoke.mjs` opens every route in a fresh signed-out headless context with no Google account, and
  `evaluatePage` in `scripts/releaseSmokeCore.mjs` fails on any console error except `isExpectedConsoleError`, which
  today allows only the browser's own line for an expected 401.

So the product behaves as designed (One Tap offers a saved Google account; with none, nothing shows), and the smoke
reads the browser's "none" line as a defect.

## Fix (Tier 2, verification-only, no product change)
1. Red first in `scripts/releaseSmoke.test.ts`: `evaluatePage` with `consoleErrors: ["Provider's accounts list is empty."]`
   passes, and a console line that only resembles it (other text before or after, another FedCM error such as a
   network or configuration failure) still fails.
2. In `scripts/releaseSmokeCore.mjs`, extend `isExpectedConsoleError` with exactly that line, anchored at both ends,
   and say in its comment why: the browser's own FedCM line for a signed-out visitor with no Google account, like the
   401 line. Page errors, 5xx responses, failed requests and every other console error keep failing the page.
3. After landing and the next deploy, `release-verify` must pass on the new release and close #2835 by itself; link
   that run in the pull request and the report.

Rejected: switching One Tap off in automation (the product would behave differently under test), turning FedCM off
(Chrome is removing the third-party cookies the old prompt used), or a looser rule such as ignoring every FedCM or
`accounts` line (would hide a real One Tap configuration failure).

## Owns
`scripts/releaseSmokeCore.mjs`, `scripts/releaseSmoke.test.ts`, this packet, `docs/plans/assignments.json`.

## Acceptance
- Focused tests: `scripts/releaseSmoke.test.ts` red then green; required CI green on the pull request.
- Live: the first `release-verify` after the landing deploy passes all ten pages, and incident #2835 closes.

## Status

- P0-2835-fedcm-console: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 782e (takeover from DeepSeek V4.1 Flash · 0cde) — 2026-12-17 — branch agent/queue/p0-2835-fedcm-console — red-first tests and exact FedCM no-account line in scripts/releaseSmokeCore.mjs; focused 46/46 and check green; full gate, PR and live release-verify pending.
