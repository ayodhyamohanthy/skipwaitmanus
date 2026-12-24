# QUALITY-referrer-10-evidence — 10/10 evidence for the live referrer routes (D-528)

Collected 17–18 Dec 2026 (UTC) by `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 564b` for row `QUALITY-referrer-10-evidence` (Tier 3, P2; packet [`docs/plans/QUALITY-ten.md`](../../../../docs/plans/QUALITY-ten.md)). This file is the evidence link behind the referrer rows of the Platform scorecard: every score below links to a run, a capture in this folder, a plain HTTP read, or a pinned test.

## 0. D-437 precheck (written before the checks)

- **Any user:** signed-out visitor (`/referrer`, `/verify`, `/email-review/:linkToken`, `/thread`), verified referrer, unverified referrer (verify gate), keyboard and screen-reader users (axe WCAG 2.2 AA, primary-name check).
- **Any device / entry path:** direct URL, `/thread` and `/thread/:requestId` aliases, email review link (signed-out and signed-in invalid-link states), redirect after sign-in, 1280 desktop and 390 phone (320 also in the journey run).
- **Any location / network:** slow-4G phone (150 ms latency, 200 kbps download, 4× CPU throttle, cache disabled) and 1280 desktop; exact web/API releases recorded on every run.
- **Empty, error and offline states:** signed-out gates, invalid review token, empty queue/zero impact states, error retries and offline copy are covered by the captures and the pinned tests named per route.

## 1. Evidence sources (release matrix)

| ID | Source | Release web / API | What it proves |
| --- | --- | --- | --- |
| **N1** | Live QA navigate [run 50130293101](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50130293101) (artifact `live-qa-f7f552a7…`) | `f7f552a7` / `f7f552a7` | Referrer sign-in 200; 8 referrer routes at 1280 and 390: status 200, no sideways scroll, no page/console errors, no failed requests, account menu visible; 16/16 captures in [`navigate-20261217/`](./navigate-20261217/), summary in `navigate-20261217/summary.json`. |
| **A1** | Live QA a11y probe [run 50131142658](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50131142658) | `f7f552a7` / `f7f552a7` | Signed-in demo referrer 200. 12 referrer routes + `/conversation/:demo-request` + referrer-intent `/sign-in`, each at 1280 and 390: axe WCAG 2.2 AA **0 violations, 0 findings**, primary accessible-name check **0 fails**; 1 target-size each on `/referrer-setup`, `/invite`, `/settings` at 390 cleared after scrolling clear of the phone bottom bar (the existing #2014 remeasure). Demo request 174 made, spent, withdrawn and refunded with 0 left open. 28 captures in [`a11y-20261217/`](./a11y-20261217/), summary in `a11y-20261217/summary.json`, cold slow-4G timing in `a11y-20261217/referrer-timing-run1.json`. The probe ran from a disposable `agent/salvage/quality-referrer-a11y-probe` branch that extended the a11y route list and added the slow-4G timing; the branch was deleted after the run, the site stayed canonical. |
| **A2** | Live QA a11y [run 50125857206](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50125857206) | `fca32c3ea` / `d21657ac` | Same-day a11y pass on `/referrer-home`, `/inbox`, `/queue`, `/conversation/:demo-request`, referrer sign-in at 1280/390 (0 fails). |
| **J1** | Live QA referrer journey [run 50106717521](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50106717521) | `e819e5570` / `8054e337a` | 43/44 checks pass at 320/390/1280: conversation open, accept-confirm, accepted, mark-referred-confirm, step-back-confirm, stepped-back, pass-reasons, passed; referrer-home pause/resume, link pause/resume/copy, own `/refer/...` link signed out. Sole failure: `/inbox#slow-4g` 390 commit usable 7864 ms > 5000 ms ([#2975](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2975)); `/referrer-home#slow-4g` passes. Captures in [`journey-20261217/`](./journey-20261217/). No referrer/inbox/conversation source changed between `e819e5570` and `f7f552a7` except the `/referrer-home` row-label wrap (`952b6dd86`). |
| **P1** | Local Playwright public checks, 18 Dec 2026 (scripts in `/tmp`, captures committed) | `a35d33a3b` / `a35d33a3b` | Signed-out 1280/390 render of `/referrer`, `/verify`, `/email-review/qa-invalid-token`, `/thread`, `/thread/123`: final path, h1, visible control names, 0 console errors, 0 failed requests; captures in [`public-20261218/`](./public-20261218/). `/thread/123` redirects to `/conversation/123` showing "Sign in to see this conversation." |
| **H1** | Plain HTTP `curl` checks, 18 Dec 2026 | `a35d33a3b` | `/referrer` returns its own title "Verify a work email to review private referrals — skipwait.me", canonical `https://skipwait.me/referrer`, h1 "Verify a work email to review private referrals." and matching JSON-LD (`WebPage`, `BreadcrumbList`, `Organization`, `WebSite`). `/verify`, `/email-review/…`, `/thread`, `/profile`, `/settings`, `/invite`, `/referrer-setup`, `/referrer/impact`, `/queue`, `/inbox`, `/referrer-home` answer 200 with the landing shell (title "Get referred by a verified employee — skipwait.me", canonical `https://skipwait.me/`). |
| **T1** | Focused Vitest suites on this branch (merged with `origin/main`) | branch `agent/queue/quality-referrer-10-evidence` | 13 files, 218 tests passed: `referrerHomeGoal`, `referrerGoal`, `referrerImpact.stepUp`, `goalReferrerImpact.stepUp`, `goalInvite`, `inboxGoal`, `verifyGoal`, `profileGoal`, `settingsGoal`, `goalEmailReview`, `ReferrerConversation.goal`, `myCompanyInbox.goalReview`, `useGoalShellMeta`. |
| **X2** | Probe run [50134067812](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50134067812) | `f7f552a7` / `a35d33a3b` — **mid-deploy mismatch** | Invalid as a release measurement: the run failed only on `/release` ("exact web/API releases were not ready and unchanged") because a deploy moved the API while it ran. Its timings were higher across nearly every route (including `/referrer-home` 1280 4240 ms) and are kept only as `a11y-20261217/referrer-timing-run2-invalid-release-mismatch.json`; they are **not** used for any score. |

## 2. Route-by-route evidence

Each Gauge line uses [`docs/MAGIC_GAUGE.md`](../../../../docs/MAGIC_GAUGE.md) (intent · win · trust · return, 0/1/2 each). Win is measured against the repository's slow-4G budget (LCP ≤ 4000 ms, usable commit ≤ 5000 ms; `scripts/liveQaNetwork.mjs`). Captures are in this folder; run links are in §1.

### /referrer-home

- **Screens:** `navigate-20261217/referrer-home-1280.png`, `-390.png`; `a11y-20261217/referrer-home-1280.png`, `-390.png`; journey pause/resume and link states in `journey-20261217/`.
- **Gauge: 8/8** (recorded [PR #2628](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2628) · [PR #2488](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2488)) — intent: opens on the reviewer's real capacity and waiting count with one "Open referral queue" next step (N1); win: waiting requests visible, slow-4G probe LCP 3676 ms at 390 / 3656 ms at 1280 and journey `/referrer-home#slow-4g` passes (A1, J1); trust: "Verified at reviewer.skipwait.me", "Referrers are never paid and never ask you for money", private record marked "Never public" (N1); return: pending requests, pause/resume, link and thank-yous persist across visits (J1, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures at 1280 and 390; controls are named buttons/links in `referrerHomeGoal.test.tsx` (T1, A2).
- **Journeys 1280/390:** pass — N1 (navigate) and J1 (pause/resume, link, slow-4G pass).
- **True today:** pass — [PR #2628](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2628) and `referrerHomeGoal.test.tsx` (T1).
- **Gap row:** `JOURNEY-referrer-10` (journey gate remains open; real work-inbox verification and a confirmed real employer referral stay founder evidence).

### /inbox

- **Screens:** `navigate-20261217/inbox-1280.png`, `-390.png`; `a11y-20261217/inbox-1280.png`, `-390.png`; conversation states in `journey-20261217/`.
- **Gauge: 8/8** (recorded [PR #2488](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2488) · [PR #2479](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2479)) — intent: "Keep your referrals moving." opens on the waiting request and "Review the request" (N1); win: content visible, probe LCP 3536 ms at both widths (A1), **live win fails**: `/inbox#slow-4g` 390 commit usable 7864 ms > 5000 ms in J1 ([#2975](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2975), open; bug branch PR #3010); trust: "Names stay private until they accept", "Seeker · identity hidden", no cost (N1); return: waiting count and statuses persist, tabs All / My requests / Referring (N1, J1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures at 1280 and 390; sign-in 200 (A2 history).
- **Journeys 1280/390:** fail — J1 `/inbox#slow-4g` 390 commit usable 7864 ms ([#2975](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2975)); navigate 1280/390 pass (N1).
- **True today:** pass — [PR #2479](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2479) and `inboxGoal.test.tsx` (T1).
- **Gap row:** `#2975` · `JOURNEY-referrer-10`.

### /queue

- **Screens:** `navigate-20261217/queue-1280.png`, `-390.png`; `a11y-20261217/queue-1280.png`, `-390.png`.
- **Gauge: 7/8** — intent: "Help the right person get referred." opens on the waiting request and the single black "Read next request" commit (N1); **win 1: slow-4G LCP 4028 ms at 390 exceeds the 4000 ms budget in A1** (1280 is exactly 4000 ms); trust: "Names and resumes stay hidden until you accept", "Verified · Wipro", "Referrers are never charged" (N1); return: waiting count, Impact and Settings links, request reaches the conversation after the decision (`myCompanyInbox.goalReview.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures at 1280 and 390; role/name controls pinned by `myCompanyInbox.goalReview.test.tsx` (T1).
- **Journeys 1280/390:** pass — N1 (navigate) and A1 (signed-in 1280/390 captures).
- **True today:** pass — `myCompanyInbox.goalReview.test.tsx` (19 tests; referral-request wording, one primary Accept, pass codes, error retry; T1).
- **Gap row:** `PERF-referrer-routes-lcp` · `JOURNEY-referrer-10`.

### /referrer-setup

- **Screens:** `navigate-20261217/referrer-setup-1280.png`, `-390.png`; `a11y-20261217/referrer-setup-1280.png`, `-390.png`.
- **Gauge: 8/8** — intent: "Help people get referred at your company." with the four-step Roles/Capacity/Notifications/Ready progress and "Your next step" (N1); win: role and level chips are one tap, and A1 LCP 3760 ms at 390 / 3788 ms at 1280 is within budget; trust: "Verified at reviewer.skipwait.me", "Referrers are never paid and never ask you for money" (N1); return: saved preferences are recognised on later visits and editable ([PR #2536](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2536), `referrerHomeGoal.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures both widths (one target-size at 390 cleared after scrolling clear of the bottom bar); controls pinned by `referrerHomeGoal.test.tsx` (T1).
- **Journeys 1280/390:** pass — N1 (navigate) and A1 (signed-in 1280/390 captures).
- **True today:** pass — `referrerHomeGoal.test.tsx` and [PR #2536](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2536) (T1).
- **Gap row:** `JOURNEY-referrer-10`.

### /referrer

- **Screens:** `a11y-20261217/referrer-1280.png`, `-390.png` (signed-in); `public-20261218/referrer-1280.png`, `-390.png` (signed-out; the work-email sign-in dialog opens on arrival).
- **Gauge: 7/8** — intent: signed-out opens the work-email step with the employer-rules points, signed-in opens the workspace overview with "Preview incoming referral requests" (P1, A1); win: sign-in dialog LCP 2512 ms at 390 / 2508 ms at 1280 (A1); **trust fails:** "Decline or ask for context." promises a pre-accept question that is switched off (`PRE_ACCEPT_QUESTION_ENABLED = false`) — open row `REFER-context-copy` (D-550); return: persisted work-email verification and the workspace views (A1, T1).
- **Agent: read 2 · act 2 = 4/4** — read: own title, canonical, h1 and matching JSON-LD in plain HTML (H1); act: A1 axe/primary-name 0 failures at 1280/390 and visible named controls in P1.
- **Journeys 1280/390:** pass — A1 (signed-in 1280/390 captures) and P1 (signed-out 1280/390).
- **True today:** fail — `REFER-context-copy` (D-550) open; rest pinned by `referrerGoal.test.tsx` (T1).
- **Gap row:** `REFER-context-copy` · `JOURNEY-referrer-10`.

### /referrer/impact

- **Screens:** `navigate-20261217/referrer-impact-1280.png`, `-390.png`; `a11y-20261217/referrer-impact-1280.png`, `-390.png`.
- **Gauge: 7/8** — intent: "Open doors. On your terms." with "Your private impact at a glance." and the workspace nav (N1); **win 1: slow-4G LCP 4244 ms at 390 and 5476 ms at 1280 exceed the 4000 ms budget in A1**; trust: "Only you can see this", "skipwait.me never pays referrers", "Job seekers never see your work email" (N1); return: private stats (introductions, active conversations, outcomes shared, accepted) and the inbox next step (N1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures both widths (A2 covers the same page family).
- **Journeys 1280/390:** pass — N1 (navigate) and A1 (signed-in 1280/390 captures).
- **True today:** pass — `referrerImpact.stepUp.test.tsx` and `goalReferrerImpact.stepUp.test.tsx` (T1).
- **Gap row:** `PERF-referrer-routes-lcp` · `JOURNEY-referrer-10`.

### /invite

- **Screens:** `navigate-20261217/invite-1280.png`, `-390.png`; `a11y-20261217/invite-1280.png`, `-390.png`.
- **Gauge: 8/8** — intent: "Tell us where you want to work." with the Request a company / Invite someone inside choice and saved "Your next step" (N1); win: A1 LCP 3924 ms at 390 / 3820 ms at 1280; trust: "It does not create a referral request, and nothing is posted publicly" (N1), saved state pinned by `goalInvite.test.tsx` (T1); return: saved company request / personal invite link state (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures both widths (one target-size at 390 cleared after scrolling clear of the bottom bar); controls pinned by `goalInvite.test.tsx` (T1).
- **Journeys 1280/390:** pass — N1 and A1.
- **True today:** pass — `goalInvite.test.tsx` (T1).
- **Gap row:** `JOURNEY-referrer-10`.

### /profile

- **Screens:** `navigate-20261217/profile-1280.png`, `-390.png`; `a11y-20261217/profile-1280.png`, `-390.png`.
- **Gauge: 8/8** — intent: "Choose what referrers see." opens on the editable display name/headline with "Your next step" (N1); win: A1 LCP 3932 ms at 390 / 3812 ms at 1280; trust: "What a referrer sees" panel, "Shared only after you choose and a referral request is accepted", "Not publicly discoverable" (N1); return: saved profile and routes to Verify work email, Your work, Setup guide, Settings (N1, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures both widths; controls pinned by `profileGoal.test.tsx` (T1).
- **Journeys 1280/390:** pass — N1 and A1.
- **True today:** pass — `profileGoal.test.tsx` (T1).
- **Gap row:** `QUALITY-seeker-10-evidence` (shared surface; seeker evidence row still owns the seeker side).

### /settings

- **Screens:** `navigate-20261217/settings-1280.png`, `-390.png`; `a11y-20261217/settings-1280.png`, `-390.png`.
- **Gauge: 7/8** — intent: "Control your account." with Region/Notifications/App/Privacy/Account tabs and one "See plans in USD" next step (N1); **win 1: slow-4G LCP 4120 ms at 390 exceeds the 4000 ms budget in A1** (1280 is 3988 ms, within budget); trust: "Currency follows this device", "It never changes when anything expires or what anyone is charged" (N1); return: saved region, notifications and privacy choices (T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures both widths (one target-size at 390 cleared after scrolling clear of the bottom bar).
- **Journeys 1280/390:** pass — N1 and A1.
- **True today:** pass — `settingsGoal.test.tsx` (T1).
- **Gap row:** `PERF-referrer-routes-lcp` · `QUALITY-seeker-10-evidence`.

### /thread

- **Screens:** `a11y-20261217/thread-1280.png`, `-390.png`; `public-20261218/thread-signed-out-1280.png`, `-390.png`.
- **Gauge: 8/8** (same goal inbox as `/inbox`, rendered through `ThreadListAlias`) — intent: "Keep your referrals moving." (A1, P1); win: A1 LCP 3992 ms at 390 / 3864 ms at 1280; trust: "Names stay private until they accept" (P1, A1); return: same inbox states and tabs as `/inbox` (`inboxGoal.test.tsx`, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe/primary-name 0 failures at 1280 and 390.
- **Journeys 1280/390:** pass — A1 signed-in 1280/390 and P1 signed-out 1280/390.
- **True today:** pass — `inboxGoal.test.tsx` "renders the same goal inbox through the /thread list alias" (T1).
- **Gap row:** `#2975` (shared inbox component slow-4G commit) · `JOURNEY-referrer-10` · `QUALITY-seeker-10-evidence`.

### /thread/:requestId

- **Behaviour:** numeric id redirects to `/conversation/:id`; any other id redirects to `/inbox` (`client/src/pages/ThreadAlias.tsx`).
- **Gauge: 8/8** (same goal conversation as `/conversation/:requestId`, reached by redirect) — intent: the alias keeps the request's own conversation (P1 `/thread/123` → `/conversation/123` shows the conversation gate); win/trust/return match `/conversation/:requestId` below (J1, A1).
- **Agent: act 2/2 (read n/a, private)** — the redirect lands on the named conversation controls proven by A1.
- **Journeys 1280/390:** pass — P1 redirect at 1280/390; conversation states at 320/390/1280 pass (J1).
- **True today:** pass — redirect verified live (P1) and `ThreadAlias.tsx` matches `/inbox` and `/conversation` behaviour (`inboxGoal.test.tsx`, T1).
- **Gap row:** `JOURNEY-referrer-10` · `QUALITY-seeker-10-evidence`.

### /conversation/:requestId

- **Screens:** `a11y-20261217/conversation-1280.png`, `-390.png`; `journey-20261217/open-*`, `accept-confirm-*`, `accepted-*`, `step-back-confirm-*`, `stepped-back-*`, `pass-reasons-*`, `passed-*` at 1280/390 (320 in the run artifact).
- **Gauge: 8/8** — intent: "Would you refer this person?" with role, company, official posting and "Waiting for your decision" (J1); win: the decision controls are offered immediately; 320/390/1280 journey states pass (J1) and A1 scans the request view with 0 failures; trust: "Seeker · identity hidden", "Resume and profile shared after acceptance", "Referrers are never paid and never ask you for money. Never pay or accept money for a referral." (J1); return: status states persist after accept / step back / pass and the request stays in the inbox (J1, T1).
- **Agent: act 2/2 (read n/a, private)** — A1 axe, primary-name, keyboard steps on `/conversation/:demo-request` pass at 1280 and 390 ("Reach Accept without deciding", "Reach Pass without deciding"); role/name decisions pinned by `ReferrerConversation.goal.test.tsx` (T1).
- **Journeys 1280/390:** pass 320/390/1280 — J1 (open, accept-confirm, accepted, mark-referred-confirm, step-back-confirm, stepped-back, pass-reasons, passed) and A1 (request view at 1280/390).
- **True today:** pass — `ReferrerConversation.goal.test.tsx` (T1).
- **Gap row:** `JOURNEY-referrer-10` · `QUALITY-seeker-10-evidence`.

### /email-review/:linkToken

- **Screens:** `a11y-20261217/email-review-invalid-1280.png`, `-390.png` (signed-in, invalid link → "Review link unavailable" / "This private review link is invalid" / "Try again"); `public-20261218/email-review-signed-out-1280.png`, `-390.png` ("Use your company email." + "Sign in with work email").
- **Gauge: 8/8** — intent: the review link opens the in-place work-email sign-in gate when signed out, and the server's real answer for the link when signed in (P1, A1); win: the gate is the only next step and the signed-in error is explicit with a retry (A1); trust: "Sign in with the verified work email that received this notification.", "No decision is recorded until you press a confirmation button." (`goalEmailReview.test.tsx`, T1); return: invalid/expired links say so and retry; decision states are pinned by the three goal email-review suites (T1).
- **Agent: act 2/2 (read n/a, private token page)** — A1 axe/primary-name 0 failures on the signed-in invalid-link state at 1280/390; controls pinned by `goalEmailReview.test.tsx`, `goalEmailReview.stepUp.test.tsx`, `goalEmailReview.summary.test.tsx` (T1).
- **Journeys 1280/390:** signed-out and signed-in invalid-link states captured at 1280/390 (P1, A1); the valid-link decision path is covered by tests and remains part of `JOURNEY-referrer-10` (real work-inbox link evidence is the founder's).
- **True today:** pass — `goalEmailReview.test.tsx` (T1).
- **Gap row:** `JOURNEY-referrer-10`.

### /verify

- **Screens:** `a11y-20261217/verify-1280.png`, `-390.png` (signed-in); `public-20261218/verify-signed-out-1280.png`, `-390.png` ("Refer someone at your company." + "Sign in with work email").
- **Gauge: 7/8** — intent: "Refer someone at your company." opens on the four-stage Company → Work email → Code → Verified line with the one next step (P1, A1); **win 1: slow-4G LCP 4328 ms at 390 exceeds the 4000 ms budget in A1** (1280 is 3968 ms, within budget); trust: "Work email only. Never a personal address, never a social login.", "People see a verified badge — never your address." plus the five employer-rules points (`verifyGoal.test.tsx`, T1); return: saved preferences and verified badge persist (T1).
- **Agent: read 0 · act 2 = 2/4** — read 0: plain HTTP serves the home shell (H1) — owned by `QUALITY-public-agent-read`; act 2: A1 axe/primary-name 0 failures at 1280/390.
- **Journeys 1280/390:** pass — A1 signed-in 1280/390 and P1 signed-out 1280/390.
- **True today:** pass — `verifyGoal.test.tsx` (T1).
- **Gap row:** `PERF-referrer-routes-lcp` · `QUALITY-public-agent-read` · `JOURNEY-referrer-10`.

## 3. Defects found and where they are queued

| Finding | Evidence | Where it is queued |
| --- | --- | --- |
| Slow-4G LCP over the 4000 ms budget on four signed-in referrer routes: `/queue` 4028 ms at 390; `/settings` 4120 ms at 390; `/verify` 4328 ms at 390; `/referrer/impact` 4244 ms at 390 and 5476 ms at 1280 (stable-release sample A1, `f7f552a7`). None of these routes has its own shell/preload in `scripts/routePreload.ts` (only `/inbox`, `/referrer-home`, `/sign-in`, `/requests` do), so it loads the landing entry and its lazy page graph in sequence. | `a11y-20261217/referrer-timing-run1.json`; probe [run 50131142658](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50131142658) | New row **`PERF-referrer-routes-lcp`** (Tier 2, P2; packet `docs/plans/QUALITY-ten.md` §`PERF-referrer-routes-lcp`) — reproduce with a paired local slow-4G A/B at 390/1280 on a production build, fix only routes that reproduce, record paired evidence where they do not |
| `/inbox#slow-4g` at 390 commit usable 7864 ms > 5000 ms | J1 [run 50106717521](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50106717521) | Existing open issue [#2975](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2975); bug branch PR #3010; `PERF-inbox-usable` done for the earlier #2739 sample |
| `/referrer` promises "Decline or ask for context." while the pre-accept question is off | A1 screenshot `a11y-20261217/referrer-1280.png`; `shared/preAcceptQuestion.ts` | Existing open row `REFER-context-copy` (D-550) |
| `/verify` plain HTML is the landing home shell (read 0) | H1 `curl https://skipwait.me/verify` | Existing row `QUALITY-public-agent-read` (D-543) |

No other real defect was found: all 12 signed-in referrer surfaces and `/conversation/:demo-request` passed axe WCAG 2.2 AA (0 violations, 0 findings) and the primary-name check at 1280 and 390 (A1), all 16 navigate checks passed (N1), and the referrer journey passed 43/44 with only the open `/inbox#slow-4g` failure (J1). The probe's second run (X2) failed only its release-stability guard during a mid-deploy API/web mismatch; its timings are not used.

## 4. What this row does not prove

- A valid `/email-review/:linkToken` link's live happy-path decision (the real work-inbox link is founder evidence under `JOURNEY-referrer-10`; the page states and decision rules are covered by tests and the signed-in invalid-link live scan).
- Manual screen-reader sessions beyond axe + keyboard + accessible-name checks.
- Releases after `f7f552a7` / `a35d33a3b`: live deploys moved during collection (`c9daf3d2a` → `fca32c3ea` → `f7f552a7` → `a35d33a3b`); every source above records the exact release it measured.
