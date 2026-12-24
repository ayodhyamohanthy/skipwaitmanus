# QUALITY-seeker-10-evidence live proof (D-528)

**Verdict: evidence recorded; three defects/gaps queued; not every check is 10/10.** This is an evidence pass for the 24 live seeker routes outside `JOURNEY-seeker-10` (D-528). No product code, switch, price, login, money or legal text changed.

## What was checked

- **Live release:** the signed-out live scan ran on web and API `a35d33a3b6b3ba457d515e4ef4f88c66bb10c715` (18 Dec 2026, 01:06 IST); the signed-in navigate run's live release was web `fca32c3ea353c5e04bb9266f6e8f9c76ae320396`, API `d21657ac6b76e042aa8a001dbaf30b6eb682cbdf` (17 Dec 2026).
- **Signed in, 1280/390, 11 routes:** Live QA navigate, demo seeker, [run 50121679781](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50121679781) (16 seeker routes, 0 fails, 0 findings, web `fca32c3e`). The artifacts' seeker captures for `/plans`, `/billing`, `/alerts`, `/messages`, `/profile`, `/settings`, `/invite`, `/assistants`, `/approve`, `/connect-assistant` and `/agents` are copied here as `live-<route>-<width>.png`. `/landed` is from [LQ-journeys 49872845815](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49872845815) (`live-landed-1280.png`, `live-landed-390.png`).
- **Signed out, 1280/390, all 24 routes:** `capture.mjs` loaded each route in a clean signed-out context on `https://skipwait.me` (no sign-in, no form submission, no click) and recorded document status, final path, title, h1, visible interactive controls and any without an accessible name, axe WCAG 2.2 AA (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a`, `wcag22aa`) with the same bottom-bar remeasure as `scripts/live-qa-a11y.mjs`, console/page errors, sideways scroll and a full-page capture. Data: `evidence.json` and `evidence.md`. All 48 views answered 200, had 0 unnamed controls, 0 page errors, 0 failed requests and no sideways scroll at 390. The only console lines are the third-party Google Identity (GSI/FedCM/CORS) messages every signed-out page logs.
- **Plain HTTP:** recorded per route in `evidence.json` (`plain`): `/plans` and `/premium` serve their own title, canonical, h1 and WebPage JSON-LD; the app routes serve the home shell, as expected for signed-in pages (and the open `QUALITY-public-agent-read` defect for `/forgot-password`, `/reset-password` and `/suggest-company`).

## Signed-out live scan (48 views)

| Route | Status 1280/390 | Title | h1 | Controls / unnamed 1280 · 390 | Axe serious/critical | Captures |
|---|---|---|---|---|---|---|
| `/alerts` | 200/200 | Alerts · skipwait.me | See what needs you. | 11/0 · 9/0 | nested-interactive (serious) | `signed-out-alerts-1280.png` · `signed-out-alerts-390.png` |
| `/profile` | 200/200 | Profile · skipwait.me | Choose what referrers see. | 11/0 · 9/0 | nested-interactive (serious) | `signed-out-profile-1280.png` · `signed-out-profile-390.png` |
| `/work` | 200/200 | Your work · skipwait.me | Choose what referrers see. | 11/0 · 9/0 | nested-interactive (serious) | `signed-out-work-1280.png` · `signed-out-work-390.png` |
| `/messages` | 200/200 | Messages · skipwait.me | Your chats. | 1/0 · 1/0 | none | `signed-out-messages-1280.png` · `signed-out-messages-390.png` |
| `/settings` | 200/200 | Settings · skipwait.me | Control your account. | 18/0 · 16/0 | none | `signed-out-settings-1280.png` · `signed-out-settings-390.png` |
| `/plans` | 200/200 | Plans · skipwait.me | Choose your referrers. | 15/0 · 15/0 | none | `signed-out-plans-1280.png` · `signed-out-plans-390.png` |
| `/billing` | 200/200 | Billing · skipwait.me | Manage your plan and referral requests. | 10/0 · 8/0 | none | `signed-out-billing-1280.png` · `signed-out-billing-390.png` |
| `/invite` | 200/200 | Invite · skipwait.me | Tell us where you want to work. | 13/0 · 11/0 | none | `signed-out-invite-1280.png` · `signed-out-invite-390.png` |
| `/assistants` | 200/200 | Assistants · skipwait.me | Let your assistant prepare your next referral | 13/0 · 11/0 | none | `signed-out-assistants-1280.png` · `signed-out-assistants-390.png` |
| `/agents` | 200/200 | Agent keys · skipwait.me | Let your agent prepare a better referral | 13/0 · 11/0 | none | `signed-out-agents-1280.png` · `signed-out-agents-390.png` |
| `/approve` | 200/200 | Approvals · skipwait.me | Decide what your assistant can do | 13/0 · 11/0 | none | `signed-out-approve-1280.png` · `signed-out-approve-390.png` |
| `/connect-assistant` | 200/200 | Connect assistant · skipwait.me | Choose what your assistant may do | 12/0 · 10/0 | none | `signed-out-connect-assistant-1280.png` · `signed-out-connect-assistant-390.png` |
| `/onboarding` | 200/200 | Set up your referral · skipwait.me | Get ready to ask for a referral. | 32/0 · 30/0 | label-content-name-mismatch (serious); target-size (serious) | `signed-out-onboarding-1280.png` · `signed-out-onboarding-390.png` |
| `/landed` | 200/200 | Your new role · skipwait.me | Close the loop on your new role. | 11/0 · 9/0 | nested-interactive (serious) | `signed-out-landed-1280.png` · `signed-out-landed-390.png` |
| `/suggest-company` | 200/200 | Suggest a company · skipwait.me | Bring a company onto skipwait. | 11/0 · 9/0 | nested-interactive (serious) | `signed-out-suggest-company-1280.png` · `signed-out-suggest-company-390.png` |
| `/share` | 200/200 | Share SkipWait · skipwait.me | Help a friend find their next role. | 1/0 · 1/0 | none | `signed-out-share-1280.png` · `signed-out-share-390.png` |
| `/warm-paths` | 200/200 | Warm paths · skipwait.me | See who you already know at companies on SkipWait. | 12/0 · 10/0 | none | `signed-out-warm-paths-1280.png` · `signed-out-warm-paths-390.png` |
| `/thread` | 200/200 | Inbox · skipwait.me | Keep your referrals moving. | 10/0 · 4/0 | none | `signed-out-thread-1280.png` · `signed-out-thread-390.png` |
| `/thread/:requestId` | 200/200 | Conversation · skipwait.me | Sign in to see this conversation. | 10/0 · 8/0 | none | `signed-out-thread-request-1280.png` · `signed-out-thread-request-390.png` |
| `/premium` | 200/200 | Get more referral requests · skipwait.me | Get more referral requests. | 5/0 · 5/0 | none | `signed-out-premium-1280.png` · `signed-out-premium-390.png` |
| `/forgot-password` | 200/200 | Forgot password · skipwait.me | Get back into your account. | 4/0 · 4/0 | none | `signed-out-forgot-password-1280.png` · `signed-out-forgot-password-390.png` |
| `/reset-password` | 200/200 | Reset password · skipwait.me | Set a new password and get back in. | 3/0 · 3/0 | none | `signed-out-reset-password-1280.png` · `signed-out-reset-password-390.png` |
| `/developer-console` | 200/200 | Developer console · skipwait.me | Register your app. | 3/0 · 3/0 | nested-interactive (serious) | `signed-out-developer-console-1280.png` · `signed-out-developer-console-390.png` |
| `/start` | 200/200 | Start a referral request · skipwait.me | Paste the job link. | 3/0 · 3/0 | none | `signed-out-start-1280.png` · `signed-out-start-390.png` |

## Gauge and Agent

- **Recorded Gauge lines found:** `/alerts` 8/8 [PR #2463](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2463); `/assistants`, `/approve`, `/connect-assistant`, `/agents` 8/8 [PR #2836](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2836) (agent access live; the paid spend-grant slice on `/agents` stays off until `AGENT-PAY-release`, recorded 6/8 by [PR #2689](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2689)); `/warm-paths` 7/8 [PR #2682](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2682) (return 1, below bar). The other routes predate D-442 or their merged PR recorded no Gauge line, so no score is invented here; each scorecard row names its live 1280/390 capture.
- **Agent act:** signed-in pages are read `n/a`; the signed-out live scan proves 0 unnamed controls and 0 serious/critical axe violations at 1280/390 for 17 routes (`act 1/2` partial: the signed-in state, keyboard steps and primary-name check are not run yet — `QA-seeker-routes-live-coverage`). Six routes fail axe `nested-interactive` (serious) on their signed-out sign-in gate and `/onboarding` fails `label-content-name-mismatch` (serious) and 390 `target-size` (serious). Public pages keep their plain-HTTP read score (`/plans` and `/premium` read 2; `/forgot-password`, `/reset-password`, `/suggest-company` read 0 — `QUALITY-public-agent-read`).

## Defects found and queued (D-200)

1. **`QA-onboarding-a11y`** — `/onboarding` at 1280 and 390: axe `label-content-name-mismatch` (serious) on the five setup-checklist buttons (`aria-label="Edit Search goal"`, `"Add Target roles"`, `"Add Resume"`, `"Add Work links"`, `"Add Location & authorization"` against the visible `<item>` + `Done`/`Add`; `GoalOnboarding.tsx:237`); at 390: axe `target-size` (serious) on `Skip for now` (20 px high, `GoalOnboarding.tsx:230`). The two chip `target-size` findings axe reported at 390 cleared on the same bottom-bar remeasure `scripts/live-qa-a11y.mjs` uses, and are not counted.
2. **`QA-seeker-routes-live-coverage`** — no live signed-in 1280/390 journey or keyboard/primary-name check exists for `/work`, `/onboarding`, `/share`, `/warm-paths`, `/thread`, `/thread/:requestId`, `/premium`, `/developer-console`, `/start`, `/suggest-company`, `/forgot-password`, `/reset-password`; the Live QA navigate list covers 16 seeker routes and the a11y signed-in list only `/requests` and `/ask`.

## Fixed on main, pending deploy

The signed-out sign-in gate on `/alerts`, `/profile`, `/work`, `/landed`, `/suggest-company` and `/developer-console` failed axe `nested-interactive` (serious) at 1280 and 390 on live `a35d33a3`: `SignInButton` wrapped a `GoalButton`, so a `<button>` sat inside `SignInButton`'s `<button>` (e.g. `GoalAlerts.tsx:131`). FIRSTVISIT-speed-a11y ([PR #3024](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3024)) makes `SignInButton` adopt a `GoalButton` child (`__skipwaitSignInTarget`), with `goalSignInButton.test.tsx` and its own 94-view axe scan at 0 violations. No row is queued for it; the next live scan should show it clear.

## What this does not prove

- Signed-in 1280/390 journeys for the 12 routes above, and keyboard/primary-name checks for every route.
- Any Gauge line for routes whose merged PR recorded none.
- Rover/manual screen-reader, 320 px, slow-4G and real-device runs.
- The two queued rows above (QA-onboarding-a11y, QA-seeker-routes-live-coverage) and the open truth rows named in the scorecard (`FIRSTVISIT-pricing-consistency`, `FIRSTVISIT-money-truth`, `QUALITY-public-agent-read`, `AGENT-PAY-release`).

## Reproduce

```bash
node design/goal-ui/captures/quality-seeker/capture.mjs
```

Requires the pinned `playwright` and `@axe-core/playwright` dependencies and `scripts/liveQaA11y.mjs`. It is read-only and signs in to nothing.
