# OUTCOME-tracking local capture proof

Fictional people, companies and reports only. The preview is a loopback static server of the built bundle
(`REFERRAL_OUTCOMES_ENABLED = true` in the built bundle); every `/api` request is answered by `capture.mjs`, no
external request leaves the machine, and no production host, account or provider is contacted.

- Command: `pnpm build && node design/goal-ui/captures/referral-outcomes/capture.mjs`
- Viewports: 1280×900, 390×844, 320×700 (Chromium, reduced motion, light, en-US, Asia/Kolkata)
- Scenarios per viewport (21 captures):
  - `company-counts`: returned `Hired 4 · Offer 3 · as of 2026-12-17` with the self-reported qualification and floor line beside intact jobs and request actions.
  - `company-below-threshold`: empty counts render no company outcome line; the company page, jobs and `Ask for a referral` remain.
  - `seeker-panel`: accepted seeker sees their own `Interview` update (shared and included) and the partner's shared `Offer`, with `Correct update` and `Remove update` as secondary controls.
  - `seeker-sheet`: `Correct update` opens the one-sheet form with value choices, partner sharing and the seeker-only company-count consent; `Save update` is never the page's primary black commit.
  - `seeker-error`: a 503 outcome read leaves the conversation usable and shows `We couldn't load outcome updates right now.` with `Try again`.
  - `referrer-panel`: accepted referrer sees their own private `Hired` update beside the accepted next step.
  - `referrer-sheet`: the referrer form offers partner sharing only and states `Only the seeker can add an update to public company counts.`; no company-count consent control renders.
- Metrics recorded in `proof.json`: 0 px horizontal overflow in all 21 captures; 0 axe-core WCAG 2 A/AA/2.1 AA/2.2 AA findings in the scanned outcome component/dialog regions; 0 unexpected API calls; 0 console/page errors after the allowlisted local-build notice and intentional 503 resource line.
- Whole-page baseline outside this release: a page-wide axe scan of the company page reports one pre-existing serious `label-content-name-mismatch` on the jobs listing link `View posting for Senior Product Designer` (existing content does not include its accessible name). This release does not touch that link; the proof above gates the outcome module's own region and the full-page overflow/error checks.
- Known allowlisted local-build lines: the built bundle prints `[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth` (no WorkOS client id is baked into a local build), and the intentional 503 outcome state logs the handled resource failure.

This is a local product-state proof, not production acceptance. The canonical exact-SHA live check and the 24-hour
Sentry watch follow the deploy (D-497).
