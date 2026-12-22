# WALL-refer-from-careers — local D-393-style sandbox journey

Dec 18 2026, `ZCode · 7a9f`, branch `agent/queue/wall-refer-from-careers` (D-568).

## What this proves

A verified referrer can list the open jobs SkipWait holds for their own verified employer, answer the `/refer` employer-policy step before the first tick, filter by role and location, and tick or untick roles. Each tick is a 30-day D-022 wall post carrying the catalog job's posting link and, by default, the poster "a verified employee" (a first name only when chosen).

The seed is fictional (`Wallpicks Demo`, domain `wallpicks-<run>.example`) in the local e2e MySQL database; no production data or production email was used.

- Environment: local real server (`dist/index.js` from `scripts/e2e-server.mjs`, Node 22, `PORT=3101`, `NODE_ENV=test`), local MySQL `skipwait`, seeded QA referrer `test_referrer_qa` with a signed `work_email_otp` session (matching `profiles.workEmailDomain` to the seeded listed company).
- Browser: Chromium via Playwright, viewports **1280 × 900** and **390 × 844**, signed in through the session cookie. UI actions are real clicks and typing; no API responses were mocked.
- Commands: `E2E_PORT=3101 TZ=UTC node scripts/e2e-server.mjs start`; one-off seed/journey scripts under `e2e/.results/` (not committed, local-only). `pnpm build` ran first with `VITE_APP_ID=skipwait`.

## Desktop 1280 journey

1. `/referrer-setup` after work-email verification shows **Roles you refer for** with the policy step and **0 of 25 open posts**, and zero tick checkboxes until an answer is chosen.
2. Choosing **No** shows "Pass. Nothing to sign up for, and nothing you owe anyone." and hides every tick.
3. Choosing **Yes** shows the three open jobs from the company's verified catalog source (newest first).
4. Search `designer` narrows to **Product Designer**; Location `London` narrows to **Product Designer**; clearing restores all three.
5. Ticking **Senior Platform Engineer** checks it and updates the count to **1 of 25 open posts**. `GET /api/opportunities` then returns one post: `roleTitle: "Senior Platform Engineer"`, `targetRoleUrl: "https://boards.greenhouse.io/wallpicks-…/jobs/101"`, `poster: { kind: "anonymous" }`.
6. `/referrer-home` shows the same panel with the tick persisted from the server.
7. Ticking **Product Designer** reaches **2 of 25**. Unticking **Senior Platform Engineer** drops to **1 of 25** and closes only that post. Re-ticking restores **2 of 25** with two wall posts and no duplicate.
8. No uncaught page errors.

## Phone 390 journey

1. `/referrer-home` shows both saved ticks; the panel and page have **0 px horizontal overflow** at 390.
2. Tick **Data Analyst** → **3 of 25**; untick → **2 of 25**.
3. `/referrer-setup` shows the panel after verification with the saved state; **0 px horizontal overflow**; no uncaught errors.

## Accessibility

`@axe-core/playwright` over `[data-testid="wall-careers-picks"]` on `/referrer-setup` and `/referrer-home` at 1280 and 390 returned **zero violations** in all four views (the tick checkbox is named "Refer for <role>"; the policy chips are a labelled group; the search and location controls have accessible names).

## Captures

- [setup-policy-1280.png](setup-policy-1280.png) — full setup page at 1280 before the policy answer
- [setup-policy-1280-viewport.png](setup-policy-1280-viewport.png) — panel at 1280
- [setup-picked-1280.png](setup-picked-1280.png) — full setup page after ticking one role
- [setup-picked-1280-viewport.png](setup-picked-1280-viewport.png) — panel with tick, count and filters at 1280
- [home-picked-1280.png](home-picked-1280.png) — full referrer home with two saved ticks
- [home-picked-1280-viewport.png](home-picked-1280-viewport.png) — panel on home at 1280
- [home-picked-390.png](home-picked-390.png) — full home at 390
- [home-picked-390-viewport.png](home-picked-390-viewport.png) — panel on home at 390
- [setup-picked-390.png](setup-picked-390.png) — full setup at 390
- [setup-picked-390-viewport.png](setup-picked-390-viewport.png) — panel on setup at 390

## What remains separate

Required CI on the exact head, landing and the live post-deploy/real-sandbox readback remain unverified in this local run (D-482/D-547); the same checks run on the deployed sandbox site after release.
