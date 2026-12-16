# Agent availability check — Refs #1832

The source is `client/src/pages/goal/assistants/GoalSeekerAgents.tsx` and the authenticated availability route in `server/seekerAgentRoutes.ts`.

The two existing signed-in Live QA artifacts were inspected before editing:

- Run 46542357368, API `c9f9b74e`, web `3963363b`: `/agents` at 1280 and 390 requested the intentionally disabled `/api/seeker/agents` and recorded HTTP 404 plus a browser console error.
- Run 46543676327, API `c9f9b74e`, web `ba77c939`: the same request and console finding at both widths.

Those account captures remain in their original protected Actions artifacts. They are not copied into this public repository.

`after-1280.png` and `after-390.png` are local Chromium captures of the actual page and GoalShell with a synthetic signed-in seeker, three fictional referrals, and no credential or live account data. Authentication and the boolean availability response are fixtures; the page, styles and request/retry logic are real. These captures prove local rendering, not production acceptance.

`verification.json` records both page loads and Check access again: each makes only `GET /api/seeker/agents/access`, with no protected grant-list request, no HTTP errors, no console/page error, no horizontal overflow and no create-key control. The unavailable-state text and referral navigation remain present. A first harness attempt failed module resolution; another generated unstyled images and was rejected on inspection. The published captures were regenerated with the repository Tailwind sources and visually inspected.

Server and component regression tests cover flag-off, empty/disallowed/allowed account lists, unsigned access, strict availability parsing, enabled listing, failure/retry and preserved protected endpoint denials. The feature flag and allowlist are unchanged. Post-merge matching Live QA is required before issue #1832 can close.
