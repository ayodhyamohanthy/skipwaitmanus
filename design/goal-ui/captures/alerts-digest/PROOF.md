# ALERTS-referrer-joins local capture proof

Fictional people and companies only. The preview is a loopback static server of the built bundle
(`ALERTS_DIGEST_ENABLED = true`); every `/api` request is answered by `capture.mjs`, no external request leaves the
machine, and no provider is contacted.

- Command: `pnpm build && node design/goal-ui/captures/alerts-digest/capture.mjs`
- Viewports: 1280×900, 390×844, 320×700 (Chromium, reduced motion, light, en-US, Asia/Kolkata)
- States per viewport: `saved` (three saved searches + watched companies), `empty` (no saved searches), `error`
  (`GET /api/seeker-job-alerts` answers 500 while watched companies still render)
- Captures: `alerts-saved-{1280,390,320}.png`, `alerts-empty-{1280,390,320}.png`, `alerts-error-{1280,390,320}.png`
- Metrics recorded in `proof.json`: 0 px horizontal overflow on all 9 captures; 0 axe-core WCAG 2 A/AA/2.2 AA
  violations; all six pause/resume/delete controls on the saved-search rows are 44×44 px at 390 and 320; no
  unexpected API calls or console errors.
- Known allowlisted local-build lines: the built bundle prints `[auth] VITE_WORKOS_CLIENT_ID is not set; falling back
  to server-session-only auth` (no WorkOS client id is baked into a local build), and the intentional 500 error state
  logs the handled query error `We could not load your saved job searches`.

This is a local product-state proof, not production acceptance. The canonical exact-SHA live check and the 24-hour
Sentry watch follow the deploy (D-497).
