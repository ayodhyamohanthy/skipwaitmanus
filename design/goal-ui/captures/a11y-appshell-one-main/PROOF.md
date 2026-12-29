# A11Y-appshell-one-main — one main landmark on 23 AppShell routes (2026-12-25)

Task `A11Y-appshell-one-main` (D-1273, D-437, D-153), branch `agent/queue/a11y-appshell-one-main`.

## What changed

Every listed page's inner `<main data-skipwait-screen=...>` is now a `<div>` keeping the same
`data-skipwait-screen`, `data-goal-page`, `data-testid`, `aria-*` and class names. The shell's
`<main id="main-content" tabIndex={-1}>` (`client/src/components/goal/GoalShell.tsx:378`) stays the
only main landmark and the skip-link target.

Files (23): `GoalVerify.tsx`, `GoalReferrer.tsx`, `GoalReferrerHome.tsx`, `GoalReferrerSetup.tsx`,
`GoalReferrerImpact.tsx`, `FindCandidates.tsx`, `GoalInbox.tsx`, `GoalInboxChunkLoading.tsx`,
`GoalVerifiedHistory.tsx`, `GoalSettings.tsx`, `GoalProfile.tsx`, `GoalWork.tsx`,
`GoalOnboarding.tsx`, `GoalAlerts.tsx`, `GoalInvite.tsx`, `MyRequests.tsx`, `GoalBilling.tsx`,
`GoalLanded.tsx`, `GoalRadar.tsx`, `GoalSuggestCompany.tsx`, `GoalReferralProof.tsx`,
`AssistantLayout.tsx`, `GoalWarmPaths.tsx`.

No visible change: only the landmark tag changed; classes, copy, data attributes and layout are
unchanged, and a `<main>` and a `<div>` are both block boxes with no styles attached.

## Red-first and automated proof

- New `client/src/components/goal/appShellOneMain.test.tsx`: renders each of the 23 pages (or its
  signed-out state) inside `GoalShell` and asserts exactly one `<main>` with id `main-content`, it
  contains the page `h1`, and the page's own `[data-skipwait-screen]` container is not a `<main>`
  and keeps its `data-skipwait-screen`, `data-goal-page` and `data-testid` attributes.
- Before the fix the test failed 23/23 (`expected [ <main …>, … ] to have a length of 1 but got 2`);
  after the fix 23/23 pass.
- `client/src/pages/myRequests.{empty,goal,invite,pendingStates}.test.tsx`: the four assertions that
  read `document.querySelector("main")` now read the page's own `[data-skipwait-screen="my-requests"]`
  container (the page's own main is gone; the shell's main now holds the page).
- Focused Vitest: `appShellOneMain.test.tsx` 23/23; the four MyRequests files + `claimedReview.test.tsx`
  79/79.
- `pnpm check`: clean. `pnpm build`: clean. Design-token audit, deploy-trigger check and migration
  lint: clean.

## Captures at 1280 and 390

`node design/goal-ui/captures/a11y-appshell-one-main/capture.mjs http://127.0.0.1:4173` drives
Chromium (Playwright) against a local static server serving `dist/public` with SPA fallback (the
throwaway server is not committed); cookie choice pre-set to `essential`, external requests blocked
and `/api/*` intercepted with a local 404. Each view waits for the hydrated app shell
(`main#main-content [data-skipwait-screen=...]`), then asserts one `main#main-content` holding the
`h1`, the page container is a `DIV` keeping its `data-skipwait-screen`, zero horizontal overflow,
zero page errors, and axe-core `best-practice` reports zero landmark violations
(`landmark-main-is-top-level`, `landmark-no-duplicate-main`, `landmark-unique`). Data:
`receipt.json` (46 views: 23 routes × 2 widths, all pass).

| Route | Width | `main` count / id | Holds `h1` | Page container | Overflow | Landmark violations | Capture |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/verify` | 1280 | 1 · `main-content` | yes | DIV · `verify-signed-out` | 0 px | 0 | `verify-1280.png` |
| `/referrer` | 1280 | 1 · `main-content` | yes | DIV · `referrer-sign-in` | 0 px | 0 | `referrer-1280.png` |
| `/referrer-home` | 1280 | 1 · `main-content` | yes | DIV · `referrer-home-sign-in` | 0 px | 0 | `referrer-home-1280.png` |
| `/referrer-setup` | 1280 | 1 · `main-content` | yes | DIV · `referrer-setup-sign-in` | 0 px | 0 | `referrer-setup-1280.png` |
| `/referrer/impact` | 1280 | 1 · `main-content` | yes | DIV · `referrer-impact-sign-in` | 0 px | 0 | `referrer-impact-1280.png` |
| `/referrer/find-candidates` | 1280 | 1 · `main-content` | yes | DIV · `find-candidates` | 0 px | 0 | `find-candidates-1280.png` |
| `/inbox` | 1280 | 1 · `main-content` | yes | DIV · `inbox-sign-in` | 0 px | 0 | `inbox-1280.png` |
| `/verified-history` | 1280 | 1 · `main-content` | yes | DIV · `verified-history` | 0 px | 0 | `verified-history-1280.png` |
| `/settings` | 1280 | 1 · `main-content` | yes | DIV · `settings` | 0 px | 0 | `settings-1280.png` |
| `/profile` | 1280 | 1 · `main-content` | yes | DIV · `profile-sign-in` | 0 px | 0 | `profile-1280.png` |
| `/work` | 1280 | 1 · `main-content` | yes | DIV · `work-sign-in` | 0 px | 0 | `work-1280.png` |
| `/onboarding` | 1280 | 1 · `main-content` | yes | DIV · `onboarding` | 0 px | 0 | `onboarding-1280.png` |
| `/alerts` | 1280 | 1 · `main-content` | yes | DIV · `alerts-sign-in` | 0 px | 0 | `alerts-1280.png` |
| `/invite` | 1280 | 1 · `main-content` | yes | DIV · `invite-sign-in` | 0 px | 0 | `invite-1280.png` |
| `/requests` | 1280 | 1 · `main-content` | yes | DIV · `my-requests-sign-in` | 0 px | 0 | `requests-1280.png` |
| `/billing` | 1280 | 1 · `main-content` | yes | DIV · `billing` | 0 px | 0 | `billing-1280.png` |
| `/landed` | 1280 | 1 · `main-content` | yes | DIV · `landed-sign-in` | 0 px | 0 | `landed-1280.png` |
| `/radar` | 1280 | 1 · `main-content` | yes | DIV · `radar` | 0 px | 0 | `radar-1280.png` |
| `/suggest-company` | 1280 | 1 · `main-content` | yes | DIV · `suggest-company-sign-in` | 0 px | 0 | `suggest-company-1280.png` |
| `/referral-proof` | 1280 | 1 · `main-content` | yes | DIV · `referral-proof` | 0 px | 0 | `referral-proof-1280.png` |
| `/approve` | 1280 | 1 · `main-content` | yes | DIV · `approve` | 0 px | 0 | `approve-1280.png` |
| `/assistants` | 1280 | 1 · `main-content` | yes | DIV · `assistants` | 0 px | 0 | `assistants-1280.png` |
| `/warm-paths` | 1280 | 1 · `main-content` | yes | DIV · `warm-paths` | 0 px | 0 | `warm-paths-1280.png` |
| `/verify` | 390 | 1 · `main-content` | yes | DIV · `verify-signed-out` | 0 px | 0 | `verify-390.png` |
| `/referrer` | 390 | 1 · `main-content` | yes | DIV · `referrer-sign-in` | 0 px | 0 | `referrer-390.png` |
| `/referrer-home` | 390 | 1 · `main-content` | yes | DIV · `referrer-home-sign-in` | 0 px | 0 | `referrer-home-390.png` |
| `/referrer-setup` | 390 | 1 · `main-content` | yes | DIV · `referrer-setup-sign-in` | 0 px | 0 | `referrer-setup-390.png` |
| `/referrer/impact` | 390 | 1 · `main-content` | yes | DIV · `referrer-impact-sign-in` | 0 px | 0 | `referrer-impact-390.png` |
| `/referrer/find-candidates` | 390 | 1 · `main-content` | yes | DIV · `find-candidates` | 0 px | 0 | `find-candidates-390.png` |
| `/inbox` | 390 | 1 · `main-content` | yes | DIV · `inbox-sign-in` | 0 px | 0 | `inbox-390.png` |
| `/verified-history` | 390 | 1 · `main-content` | yes | DIV · `verified-history` | 0 px | 0 | `verified-history-390.png` |
| `/settings` | 390 | 1 · `main-content` | yes | DIV · `settings` | 0 px | 0 | `settings-390.png` |
| `/profile` | 390 | 1 · `main-content` | yes | DIV · `profile-sign-in` | 0 px | 0 | `profile-390.png` |
| `/work` | 390 | 1 · `main-content` | yes | DIV · `work-sign-in` | 0 px | 0 | `work-390.png` |
| `/onboarding` | 390 | 1 · `main-content` | yes | DIV · `onboarding` | 0 px | 0 | `onboarding-390.png` |
| `/alerts` | 390 | 1 · `main-content` | yes | DIV · `alerts-sign-in` | 0 px | 0 | `alerts-390.png` |
| `/invite` | 390 | 1 · `main-content` | yes | DIV · `invite-sign-in` | 0 px | 0 | `invite-390.png` |
| `/requests` | 390 | 1 · `main-content` | yes | DIV · `my-requests-sign-in` | 0 px | 0 | `requests-390.png` |
| `/billing` | 390 | 1 · `main-content` | yes | DIV · `billing` | 0 px | 0 | `billing-390.png` |
| `/landed` | 390 | 1 · `main-content` | yes | DIV · `landed-sign-in` | 0 px | 0 | `landed-390.png` |
| `/radar` | 390 | 1 · `main-content` | yes | DIV · `radar` | 0 px | 0 | `radar-390.png` |
| `/suggest-company` | 390 | 1 · `main-content` | yes | DIV · `suggest-company-sign-in` | 0 px | 0 | `suggest-company-390.png` |
| `/referral-proof` | 390 | 1 · `main-content` | yes | DIV · `referral-proof` | 0 px | 0 | `referral-proof-390.png` |
| `/approve` | 390 | 1 · `main-content` | yes | DIV · `approve` | 0 px | 0 | `approve-390.png` |
| `/assistants` | 390 | 1 · `main-content` | yes | DIV · `assistants` | 0 px | 0 | `assistants-390.png` |
| `/warm-paths` | 390 | 1 · `main-content` | yes | DIV · `warm-paths` | 0 px | 0 | `warm-paths-390.png` |

The local server has no signed-in session, so each route captures its signed-out branch; the
signed-in branches' single `<main>` are covered by `appShellOneMain.test.tsx` (which renders the
components inside `GoalShell`). No price, money, login, identity, privacy or legal-text change.
