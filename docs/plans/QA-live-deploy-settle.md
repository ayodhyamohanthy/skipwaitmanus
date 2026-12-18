# QA-live-deploy-settle (D-240, D-409, issue #3278)

## What happened

Signed-in live QA run [50299764584](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50299764584) (scheduled trigger, 12:56:12Z) reported `seeker /thread — account menu: button Account menu is not visible` at 1280 and 390, with 404s on `/assets/GoalNextStep-HVq2DJJE.js`, `/assets/GoalInbox-DRqqb_Jo.js`, `/assets/useSlowLoad-D6Zz84Dv.js` and `/assets/index-BMhzVzMS.js`. The same 404s hit `/explore`, `/inbox`, `/messages` and `/share` in the same run.

**Root cause:** the run overlapped the Deploy Web rollout for `d544c6438` (run [50299656517](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50299656517), 12:55:31–13:02:20Z). A Cloudflare Pages rollout replaces the HTML and its hashed assets; during the window the CDN served a mix of old HTML (old chunk names) and new HTML (new chunk names), so lazy chunks answered 404, the app shell never mounted and the Account menu button was absent. The release verifier already refuses to smoke a moving site (D-240); live QA had no such wait. The issue closed itself at 13:15:27Z when a later live QA run passed (D-409).

Reproduced twice before editing: a page whose HTML references a hashed chunk that answers 404 leaves the app shell unmounted and `getByRole("button", { name: "Account menu" })` not visible.

## Fix

- `scripts/liveQaWaitForDeploys.mjs`: reads the `deploy-api.yml` and `deploy-pages.yml` runs on main and waits while any is queued/in_progress/waiting/requested/pending, polling every 10 s up to a 5-minute bound; a read failure or the bound logs and proceeds (never blocks the QA run). Pure `activeDeployRuns` / `settleDecision` helpers. The bound was 15 minutes until BUG-3322: inside the 20-minute `live-qa` job (and the 25-minute `a11y` job) that bound left less time than the ~5-6 minute capture needs, so three runs were cancelled at the job timeout before writing their summary; 5 minutes leaves at least 12 minutes for setup and capture.
- `.github/workflows/live-qa.yml`: a "Wait for deploys to settle" step before "Sign in and capture" (live-qa job) and before the accessibility scan (a11y job), with `actions: read` on both jobs so the job token can read the deploy runs.
- `scripts/liveQaWaitForDeploys.test.ts`: pins the active-run filter (main deploy runs only), wait-then-proceed, the bounded timeout, the unreadable-API fallback and the workflow step order/permissions.

No product, route, copy, money, login, identity, privacy or legal change; the `/thread` page itself is unchanged.

## Acceptance

Focused tests green, exact-head required CI, and a later live QA run on main passes without deploy-window 404s. The issue #3278 already closed itself on a passing run; this row keeps the guard so the race does not file false bugs again.

## Status

- QA-live-deploy-settle: todo — fix prepared on `agent/bug/3278-live-qa-seeker-thread-account-menu-button-account-menu-is-not-visible` (commit `1032d81dd`); re-registered here because the bug issue closed itself (D-409) and the D-418 bug-issue queue gate refuses closed-issue branches.
- BUG3322 follow-up (2026-12-18): runs 50307988622, 50313529921 and 50331627626 each spent the full 15-minute bound here and were cancelled at the 20-minute job timeout before `live-qa/summary.json` was written, which filed "Live QA: the run wrote no summary" (#3304, #3322). The bound is now 5 minutes and `scripts/live-qa-signed-in.mjs` writes a redacted partial summary with `complete: false` after every route so a cancellation still reports observed failures and closes nothing for an unchecked role. See the BUG3322 status line in `QA-automated-testers.md`.
